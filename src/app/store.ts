import { useSyncExternalStore } from 'react';
import { type ConflictName, conflictPathFor, parseConflictPath } from '../core/conflict';
import { extractImages, isImagePath, renameInContent } from '../core/parser';
import { ancestors, folderName, isInside, parentFolder } from '../core/folders';
import { dirOf, sanitizeTitle, titleFromPath, titleKey } from '../core/title';
import { VaultIndex, type Page } from '../core/vault';
import { isAndroid } from '../platform';
import { AndroidStorage, SafVault } from '../storage/android';
import { FsStorage } from '../storage/fs';
import { INTERNAL_VAULT_NAME, IdbStorage, kvGet, kvSet } from '../storage/idb';
import type { FileStat, StoredFile, VaultMeta, VaultStorage } from '../storage/types';
import { toast } from './toast';
import { WELCOME_PAGES } from './welcome';

export type VaultStatus = 'loading' | 'ready' | 'needs-permission' | 'error';

const WRITE_DELAY = 400;

const IMAGE_MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
};

interface ScrapboxPage {
  title: string;
  created?: number;
  updated?: number;
  lines?: Array<string | { text?: string }>;
}

/** Syncthing などで同時に変更されたときに残る、もう 1 つの版 */
export interface Conflict extends ConflictName {
  path: string;
  content: string;
}

/** 前回開いたフォルダ。アクセス権を取り直すまで開けない */
interface PendingFolder {
  name: string;
  reconnect(): Promise<VaultStorage | null>;
}

/** 前回 .7sment.json を書いてからの、この端末での変更（他の端末の変更とまとめるため） */
interface MetaChanges {
  pinAdd: Set<string>;
  pinRemove: Set<string>;
  createdRemove: Set<string>;
  folderAdd: Set<string>;
  folderRemove: Set<string>;
  folderOrder: Set<string>;
}

const noMetaChanges = (): MetaChanges => ({ pinAdd: new Set(), pinRemove: new Set(), createdRemove: new Set(), folderAdd: new Set(), folderRemove: new Set(), folderOrder: new Set() });

const emptyMeta = (): VaultMeta => ({ pinned: [], created: {}, folders: [], folderOrder: {} });

const normalizeNewlines = (s: string): string => s.replace(/\r\n?/g, '\n');

class VaultStore {
  status: VaultStatus = 'loading';
  error = '';
  storage: VaultStorage | null = null;
  index = new VaultIndex();
  meta: VaultMeta = emptyMeta();

  private version = 0;
  private listeners = new Set<() => void>();
  private renameListeners = new Set<(from: string, to: string) => void>();
  private timers = new Map<string, number>();
  private dirty = new Map<string, string>();
  private inflight = new Set<string>();
  private metaTimer: number | undefined;
  private assets = new Map<string, string>();
  private assetUrls = new Map<string, string | null>();
  private assetWrites = new Set<Promise<void>>();
  private pending: PendingFolder | null = null;
  /**
   * フォルダ上の内容として最後に確認したもの（パス → 本文・更新日時）。
   * 他の端末（Syncthing）による変更の検出に使う。自分で書いた直後は更新日時が分からないので NaN。
   */
  private disk = new Map<string, { content: string; updated: number }>();
  private metaUpdated: number | undefined;
  private metaChanges = noMetaChanges();
  /** ページごとの「外からの変更」の回数。エディタは編集中でも内容を差し替える */
  private external = new Map<string, number>();
  /** 古い内容への入力を残した競合ファイル（`パス\n外からの変更の回数` → 競合ファイルのパス） */
  private staleEdits = new Map<string, string>();
  /** Syncthing の競合ファイル（パス → 内容） */
  conflicts = new Map<string, Conflict>();
  private refreshing = false;
  private initPromise: Promise<void> | null = null;
  private justCreated: string | null = null;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getVersion = (): number => this.version;

  onRename(fn: (from: string, to: string) => void): () => void {
    this.renameListeners.add(fn);
    return () => this.renameListeners.delete(fn);
  }

  private emit(): void {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  get folderSupported(): boolean {
    return isAndroid || typeof window.showDirectoryPicker === 'function';
  }

  get pendingFolderName(): string {
    return this.pending?.name ?? '';
  }

  /** 起動時に 1 度だけ保管庫を開く（複数回呼ばれても同じ Promise を返す） */
  init(): Promise<void> {
    this.initPromise ??= this.openInitial();
    return this.initPromise;
  }

  private async openInitial(): Promise<void> {
    try {
      const mode = await kvGet<string>('mode');
      if (mode === 'fs') {
        const handle = await kvGet<FileSystemDirectoryHandle>('fsHandle');
        if (handle) {
          if ((await handle.queryPermission?.({ mode: 'readwrite' })) === 'granted') {
            await this.load(new FsStorage(handle));
            return;
          }
          this.pending = {
            name: handle.name,
            reconnect: async () => ((await handle.requestPermission?.({ mode: 'readwrite' })) === 'granted' ? new FsStorage(handle) : null),
          };
          this.status = 'needs-permission';
          this.emit();
          return;
        }
      } else if (mode === 'saf' && isAndroid) {
        const uri = await kvGet<string>('safUri');
        if (uri) {
          const { granted, name } = await SafVault.checkAccess({ uri });
          if (granted) {
            await this.load(new AndroidStorage(uri, name));
            return;
          }
          // アクセス権が外れた（フォルダの削除・アプリのデータ消去など）: 選び直してもらう
          this.pending = { name: (await kvGet<string>('safName')) ?? name, reconnect: () => this.pickAndroidFolder() };
          this.status = 'needs-permission';
          this.emit();
          return;
        }
      }
      await this.load(new IdbStorage());
    } catch (e) {
      this.status = 'error';
      this.error = String(e);
      this.emit();
    }
  }

  private async pickAndroidFolder(): Promise<VaultStorage | null> {
    const { uri, name } = await SafVault.pickFolder();
    if (!uri) return null; // キャンセル
    await kvSet('safUri', uri);
    await kvSet('safName', name);
    await kvSet('mode', 'saf');
    return new AndroidStorage(uri, name);
  }

  /** フォルダを選ばせ、次回の起動でも開くよう覚える。キャンセルなら null */
  private async pickFolder(): Promise<VaultStorage | null> {
    if (isAndroid) return this.pickAndroidFolder();
    if (!window.showDirectoryPicker) {
      toast('このブラウザはフォルダへのアクセスに対応していません（Chrome / Edge を使ってください）', true);
      return null;
    }
    let handle: FileSystemDirectoryHandle;
    try {
      handle = await window.showDirectoryPicker({ id: '7sment-vault', mode: 'readwrite' });
    } catch {
      return null; // キャンセル
    }
    await kvSet('fsHandle', handle);
    await kvSet('mode', 'fs');
    return new FsStorage(handle);
  }

  /** フォルダを保管庫として開く（ユーザー操作から呼ぶこと） */
  async openFolder(): Promise<void> {
    try {
      const storage = await this.pickFolder();
      if (storage) await this.load(storage);
    } catch (e) {
      toast(`フォルダを開けませんでした: ${e}`, true);
    }
  }

  /**
   * 保存先をフォルダに変える: アプリ内保管庫のページ・画像・設定を選んだフォルダへ書き出し、以後はそのフォルダを開く。
   * フォルダに同じ名前のファイルがあれば上書きしない。アプリ内保管庫の中身は消さずに残す（ユーザー操作から呼ぶこと）。
   * proceed: 選ばれたフォルダ名を見て続けるかを決める（false ならフォルダを開かずに終わる）
   */
  async moveVaultToFolder(proceed: (folderName: string) => boolean): Promise<void> {
    const from = this.storage;
    if (from?.kind !== 'idb') return;
    let target: VaultStorage | null;
    try {
      target = await this.pickFolder();
    } catch (e) {
      toast(`フォルダを開けませんでした: ${e}`, true);
      return;
    }
    if (!target) return;
    if (!proceed(target.name)) {
      // pickFolder が次回に開くフォルダとして覚えたものを戻す
      await kvSet('mode', 'idb');
      return;
    }
    await this.flush();
    try {
      const listing = await target.list();
      const taken = new Set([...listing.files.map((f) => f.path), ...listing.assets].map((p) => p.toLowerCase()));
      let copied = 0;
      let skipped = 0;
      for (const page of this.index.pages.values()) {
        if (taken.has(page.path.toLowerCase())) skipped++;
        else {
          await target.write(page.path, page.content);
          copied++;
        }
      }
      for (const path of new Set(this.assets.values())) {
        const blob = taken.has(path.toLowerCase()) ? null : await from.readAsset(path);
        if (blob) await target.writeAsset(path, blob);
      }
      const disk = (await target.readMeta()) ?? emptyMeta();
      await target.writeMeta({
        pinned: [...new Set([...disk.pinned, ...this.meta.pinned])],
        created: { ...this.meta.created, ...disk.created },
        folders: [...new Set([...disk.folders, ...this.meta.folders])],
        folderOrder: { ...this.meta.folderOrder, ...disk.folderOrder },
      });
      await this.load(target);
      const note = skipped ? `（${skipped} ページは同じ名前のファイルがフォルダにあったので移していません。${INTERNAL_VAULT_NAME}に残っています）` : '';
      toast(`保存先を「${target.name}」に変えました。${copied} ページを移しました${note}`, skipped > 0);
    } catch (e) {
      toast(`フォルダへの書き出しに失敗しました: ${e}。${INTERNAL_VAULT_NAME}の中身はそのまま残っています`, true);
      await this.useBrowserVault();
    }
  }

  async reconnectFolder(): Promise<void> {
    const pending = this.pending;
    if (!pending) return;
    let storage: VaultStorage | null;
    try {
      storage = await pending.reconnect();
    } catch (e) {
      toast(`フォルダを開けませんでした: ${e}`, true);
      return;
    }
    if (!storage) {
      // Android はフォルダ選択のキャンセルなので何も言わない
      if (!isAndroid) toast('フォルダへのアクセスが許可されませんでした', true);
      return;
    }
    this.pending = null;
    await this.load(storage);
  }

  async useBrowserVault(): Promise<void> {
    await kvSet('mode', 'idb');
    this.pending = null;
    await this.load(new IdbStorage());
  }

  private async load(storage: VaultStorage): Promise<void> {
    await this.flush();
    this.status = 'loading';
    this.emit();
    try {
      const { files, assets, metaUpdated } = await storage.loadAll();
      const meta = (await storage.readMeta()) ?? emptyMeta();
      this.storage = storage;
      this.meta = meta;
      this.metaUpdated = metaUpdated;
      this.metaChanges = noMetaChanges();
      this.index = new VaultIndex();
      this.disk.clear();
      this.conflicts.clear();
      this.external.clear();
      for (const f of files) {
        const content = normalizeNewlines(f.content);
        const conflict = parseConflictPath(f.path);
        if (conflict) {
          this.conflicts.set(f.path, { ...conflict, path: f.path, content });
        } else {
          this.addFile({ ...f, content });
          this.disk.set(f.path, { content, updated: f.updated });
        }
      }
      for (const url of this.assetUrls.values()) if (url) URL.revokeObjectURL(url);
      this.assetUrls.clear();
      this.assets.clear();
      for (const p of assets) this.registerAsset(p);
      if (storage.kind === 'idb' && files.length === 0 && !(await kvGet<boolean>('seeded'))) {
        await kvSet('seeded', true);
        const now = Date.now();
        WELCOME_PAGES.forEach((p, i) => this.putPage({ title: p.title, path: `${p.title}.md`, content: p.content, created: now - i, updated: now - i }));
        this.meta.pinned = [titleKey(WELCOME_PAGES[0].title)];
        this.saveMetaSoon();
      }
      this.status = 'ready';
    } catch (e) {
      this.status = 'error';
      this.error = String(e);
    }
    this.emit();
  }

  /** content は改行を LF にそろえたもの */
  private addFile(f: StoredFile): void {
    let title = titleFromPath(f.path);
    // 別フォルダに同名ファイルがある場合はパス付きのタイトルにする
    if (this.index.has(title)) title = sanitizeTitle(f.path.replace(/\.md$/i, ''));
    this.index.set({ title, path: f.path, content: f.content, created: this.meta.created[titleKey(title)] ?? f.updated, updated: f.updated });
  }

  pageAt(path: string): Page | undefined {
    for (const p of this.index.pages.values()) if (p.path === path) return p;
    return undefined;
  }

  /** 開いているエディタに、入力中でも内容を差し替えさせる */
  private markExternal(path: string): void {
    this.external.set(path, (this.external.get(path) ?? 0) + 1);
  }

  externalRevision(path: string): number {
    return this.external.get(path) ?? 0;
  }

  /** 索引に入れて保存を予約する */
  private putPage(page: Page): void {
    this.index.set(page);
    this.meta.created[titleKey(page.title)] ??= page.created;
    this.scheduleWrite(page.path, page.content);
  }

  page(title: string): Page | undefined {
    return this.index.get(title);
  }

  exists(title: string): boolean {
    return this.index.has(title);
  }

  titles(): string[] {
    return [...this.index.pages.values()].map((p) => p.title);
  }

  isPinned(title: string): boolean {
    return this.meta.pinned.includes(titleKey(title));
  }

  isDirty(title: string): boolean {
    const p = this.index.get(title);
    return !!p && this.dirty.has(p.path);
  }

  /**
   * 本文の保存。未作成ページは最初に文字が入った時点で作られる（Scrapbox 方式）。
   * base: エディタの内容がどの「外からの変更」（externalRevision）までを反映しているか
   */
  savePage(title: string, content: string, base?: number): void {
    const page = this.index.get(title);
    if (!page) {
      if (!content.trim()) return;
      const t = sanitizeTitle(title) || 'Untitled';
      const now = Date.now();
      this.putPage({ title: t, path: `${t}.md`, content, created: now, updated: now });
      this.saveMetaSoon();
      this.emit();
      return;
    }
    if (page.content === content) return;
    if (base !== undefined && base !== this.externalRevision(page.path)) {
      // 他の端末の変更を反映する前の内容への入力（日本語の変換中に届いたときなど）: 上書きせず競合として残す
      void this.keepStaleEdit(page, content, base);
      return;
    }
    this.putPage({ ...page, content, updated: Date.now() });
    this.emit();
  }

  private async keepStaleEdit(page: Page, content: string, base: number): Promise<void> {
    const storage = this.storage;
    if (!storage) return;
    // 同じ入力が続いたら同じ競合ファイルを書き直す
    const key = `${page.path}\n${base}`;
    let conflictPath = this.staleEdits.get(key);
    if (!conflictPath) {
      conflictPath = conflictPathFor(page.path);
      this.staleEdits.set(key, conflictPath);
      toast(`「${page.title}」の入力中に他の端末での変更が届きました。入力した内容は競合として残しています`, true);
    }
    try {
      await this.writeConflict(storage, conflictPath, content);
    } catch (e) {
      toast(`競合の保存に失敗しました: ${e}`, true);
    }
  }

  private async writeConflict(storage: VaultStorage, conflictPath: string, content: string): Promise<void> {
    this.conflicts.set(conflictPath, { ...parseConflictPath(conflictPath)!, path: conflictPath, content });
    this.emit();
    await storage.write(conflictPath, content);
  }

  uniqueTitle(base: string): string {
    const clean = sanitizeTitle(base) || 'Untitled';
    if (!this.exists(clean)) return clean;
    for (let n = 2; ; n++) if (!this.exists(`${clean} ${n}`)) return `${clean} ${n}`;
  }

  /** 新しいページを作る（同名があれば番号を付ける）。開いたときにタイトルを選択状態にする */
  createPage(base = 'Untitled', content = '', folder = ''): string {
    const title = this.addPage(base, content, folder);
    this.justCreated = title;
    return title;
  }

  /** 内容の決まったページを追加する（同名があれば番号を付ける）。folder は `a/b/` の形 */
  addPage(base: string, content: string, folder = ''): string {
    const title = this.uniqueTitle(base);
    const now = Date.now();
    this.putPage({ title, path: `${folder}${title}.md`, content, created: now, updated: now });
    this.saveMetaSoon();
    this.emit();
    return title;
  }

  /** 指定名のページがなければ空で作る（デイリーノート用） */
  ensurePage(title: string): string {
    const existing = this.index.get(title);
    if (existing) return existing.title;
    const t = sanitizeTitle(title);
    const now = Date.now();
    this.putPage({ title: t, path: `${t}.md`, content: '', created: now, updated: now });
    this.saveMetaSoon();
    this.emit();
    return t;
  }

  consumeJustCreated(title: string): boolean {
    if (this.justCreated !== null && titleKey(this.justCreated) === titleKey(title)) {
      this.justCreated = null;
      return true;
    }
    return false;
  }

  /** タイトル変更。全ページのリンク表記も書き換える。失敗時はエラーメッセージを返す */
  async renamePage(oldTitle: string, rawNew: string): Promise<string | null> {
    const page = this.index.get(oldTitle);
    if (!page || !this.storage) return 'ページが見つかりません';
    const newTitle = sanitizeTitle(rawNew);
    if (!newTitle) return 'タイトルが空です';
    if (newTitle === page.title) return null;
    const oldKey = titleKey(page.title);
    const newKey = titleKey(newTitle);
    if (newKey !== oldKey && this.index.pages.has(newKey)) return `「${newTitle}」は既に存在します`;

    await this.flushPath(page.path);
    for (const src of this.index.backlinkKeys(page.title)) {
      const p = this.index.pages.get(src);
      if (!p) continue;
      const content = renameInContent(p.content, page.title, newTitle);
      if (content !== p.content) {
        this.putPage({ ...p, content, updated: Date.now() });
        this.markExternal(p.path);
      }
    }

    const newPath = `${dirOf(page.path)}${newTitle}.md`;
    const moved: Page = { ...page, title: newTitle, path: newPath, content: renameInContent(page.content, page.title, newTitle) };
    this.index.delete(page.title);
    this.index.set(moved);
    this.disk.delete(page.path);
    this.disk.set(newPath, { content: moved.content, updated: NaN });
    this.external.set(newPath, this.externalRevision(page.path));
    try {
      if (newPath.toLowerCase() === page.path.toLowerCase()) {
        // 大文字小文字だけの変更: 同じファイルを指すため先に消す
        await this.storage.remove(page.path);
        await this.storage.write(newPath, moved.content);
      } else {
        await this.storage.write(newPath, moved.content);
        await this.storage.remove(page.path);
      }
    } catch (e) {
      toast(`ファイルの移動に失敗しました: ${e}`, true);
    }

    this.meta.created[newKey] = this.meta.created[oldKey] ?? page.created;
    if (newKey !== oldKey) {
      delete this.meta.created[oldKey];
      this.metaChanges.createdRemove.add(oldKey);
      this.metaChanges.createdRemove.delete(newKey);
    }
    if (this.meta.pinned.includes(oldKey)) {
      this.meta.pinned = this.meta.pinned.map((k) => (k === oldKey ? newKey : k));
      this.setPinChange(oldKey, false);
      this.setPinChange(newKey, true);
    }
    this.saveMetaSoon();
    for (const fn of this.renameListeners) fn(page.title, newTitle);
    this.emit();
    return null;
  }

  /** このページだけが使っている保管庫内の画像（ページを削除すると一緒に消える） */
  imagesOnlyIn(title: string): string[] {
    const page = this.index.get(title);
    if (!page) return [];
    const mine = this.imagesOf(page.content);
    for (const other of this.index.pages.values()) {
      if (other.path === page.path) continue;
      for (const p of this.imagesOf(other.content)) mine.delete(p);
      if (mine.size === 0) break;
    }
    return [...mine];
  }

  async deletePage(title: string): Promise<void> {
    const page = this.index.get(title);
    const storage = this.storage;
    if (!page || !storage) return;
    const images = this.imagesOnlyIn(page.title);
    clearTimeout(this.timers.get(page.path));
    this.timers.delete(page.path);
    this.dirty.delete(page.path);
    this.disk.delete(page.path);
    this.index.delete(page.title);
    const key = titleKey(page.title);
    delete this.meta.created[key];
    this.metaChanges.createdRemove.add(key);
    this.meta.pinned = this.meta.pinned.filter((k) => k !== key);
    this.setPinChange(key, false);
    this.saveMetaSoon();
    for (const p of images) this.forgetAsset(p);
    this.emit();
    try {
      await storage.remove(page.path);
      // 貼り付けた直後の画像は書き込み完了を待ってから消す
      await Promise.all(this.assetWrites);
      await Promise.all(images.map((p) => storage.removeAsset(p)));
    } catch (e) {
      toast(`削除に失敗しました: ${e}`, true);
    }
  }

  /** フォルダの一覧（`a/` `a/b/` …）。アプリで作ったフォルダと、ページが入っているフォルダ */
  folders(): string[] {
    const set = new Set(this.meta.folders);
    for (const p of this.index.pages.values()) for (const d of ancestors(dirOf(p.path))) set.add(d);
    return [...set].sort((a, b) => a.localeCompare(b, 'ja'));
  }

  /** ツリーの表示順。明示的な並びに含まれないフォルダはその後ろに名前順で並ぶ */
  folderChildren(): Map<string, string[]> {
    const children = new Map<string, string[]>();
    for (const folder of this.folders()) {
      const parent = parentFolder(folder);
      const siblings = children.get(parent);
      if (siblings) siblings.push(folder);
      else children.set(parent, [folder]);
    }
    for (const [parent, order] of Object.entries(this.meta.folderOrder)) {
      const siblings = children.get(parent);
      if (!siblings) continue;
      const rank = new Map(order.map((folder, i) => [folder, i]));
      siblings.sort((a, b) => (rank.get(a) ?? order.length) - (rank.get(b) ?? order.length));
    }
    return children;
  }

  private setFolderOrder(parent: string, order: string[]): void {
    if (order.length) this.meta.folderOrder[parent] = order;
    else delete this.meta.folderOrder[parent];
    this.metaChanges.folderOrder.add(parent);
  }

  /** 改名・移動・削除に合わせて、元のパスを参照していた並び順も更新する */
  private remapFolderOrder(from: string, to?: string): void {
    const parent = parentFolder(from);
    const siblings = this.meta.folderOrder[parent];
    if (siblings?.includes(from)) {
      this.setFolderOrder(parent, siblings.flatMap((f) => f !== from ? [f] : to && parentFolder(to) === parent ? [to] : []));
    }
    for (const [key, order] of Object.entries(this.meta.folderOrder)) {
      if (!isInside(key, from)) continue;
      this.setFolderOrder(key, []);
      if (to) this.setFolderOrder(to + key.slice(from.length), order.map((f) => to + f.slice(from.length)));
    }
  }

  /** フォルダを親の中の指定位置へ移す。before が null なら末尾 */
  async moveFolder(from: string, parent: string, before: string | null = null): Promise<string | null> {
    if (!this.storage) return '保管庫が開いていません';
    if (!from || isInside(parent, from)) return 'フォルダを自分の中には移せません';
    const children = this.folderChildren();
    if (!children.get(parentFolder(from))?.includes(from)) return '移動するフォルダが見つかりません';
    if (parent && !children.get(parentFolder(parent))?.includes(parent)) return '移動先のフォルダが見つかりません';
    const to = `${parent}${folderName(from)}/`;
    const siblings = children.get(parent) ?? [];
    const order = siblings.filter((f) => f !== from);
    const at = before === null ? order.length : order.indexOf(before);
    if (at === -1) return '並べ替え先のフォルダが見つかりません';
    order.splice(at, 0, to);
    if (to === from && order.every((f, i) => f === siblings[i])) return null;
    if (to !== from) {
      const err = await this.relocateFolder(from, to);
      if (err) return err;
    }
    this.setFolderOrder(parent, order);
    this.saveMetaSoon();
    this.emit();
    return null;
  }

  private folderExists(dir: string): boolean {
    return this.folders().some((f) => f.toLowerCase() === dir.toLowerCase());
  }

  /** フォルダを作る（親のフォルダもまとめて）。dir は normalizeFolder で作ったもの */
  createFolder(dir: string): string | null {
    if (this.folderExists(dir)) return `フォルダ「${dir.slice(0, -1)}」は既にあります`;
    for (const d of ancestors(dir)) {
      if (this.meta.folders.includes(d)) continue;
      this.meta.folders = [...this.meta.folders, d];
      this.metaChanges.folderRemove.delete(d);
      this.metaChanges.folderAdd.add(d);
    }
    this.saveMetaSoon();
    this.emit();
    return null;
  }

  /** ページのファイルを newPath に移す（タイトルは変えない） */
  private async relocate(page: Page, newPath: string): Promise<void> {
    const storage = this.storage;
    if (!storage) return;
    await this.flushPath(page.path);
    const current = this.index.get(page.title) ?? page;
    this.index.set({ ...current, path: newPath });
    this.disk.delete(page.path);
    this.disk.set(newPath, { content: current.content, updated: NaN });
    this.external.set(newPath, this.externalRevision(page.path));
    await storage.write(newPath, current.content);
    await storage.remove(page.path);
  }

  private pathTaken(path: string, except?: string): boolean {
    const lower = path.toLowerCase();
    for (const p of this.index.pages.values()) if (p.path !== except && p.path.toLowerCase() === lower) return true;
    return false;
  }

  /** ページをフォルダ（'' は保管庫の直下）へ移す。失敗時はエラーメッセージを返す */
  async movePage(title: string, folder: string): Promise<string | null> {
    const page = this.index.get(title);
    if (!page || !this.storage) return 'ページが見つかりません';
    const newPath = `${folder}${page.path.slice(dirOf(page.path).length)}`;
    if (newPath === page.path) return null;
    if (this.pathTaken(newPath, page.path)) return `移動先に同じ名前のページ「${titleFromPath(newPath)}」があります`;
    try {
      await this.relocate(page, newPath);
    } catch (e) {
      return `ファイルの移動に失敗しました: ${e}`;
    }
    this.emit();
    return null;
  }

  /** フォルダの名前を変える（中のページ・画像・下のフォルダも移す）。to は新しいパス */
  async renameFolder(from: string, to: string): Promise<string | null> {
    if (from === to) return null;
    const err = await this.relocateFolder(from, to);
    if (err) return err;
    this.saveMetaSoon();
    this.emit();
    return null;
  }

  private async relocateFolder(from: string, to: string): Promise<string | null> {
    const storage = this.storage;
    if (!storage) return '保管庫が開いていません';
    if (isInside(to, from)) return 'フォルダを自分の中には移せません';
    const assets = new Set(this.assets.values());
    if (this.folderExists(to) || [...assets].some((path) => isInside(path, to))) {
      return `フォルダ「${to.slice(0, -1)}」は既にあります`;
    }
    const swap = (path: string) => to + path.slice(from.length);
    const pages = [...this.index.pages.values()].filter((p) => isInside(p.path, from));
    const oldDirs = new Set([from]);
    const rememberDirs = (path: string) => {
      for (const dir of ancestors(dirOf(path))) if (isInside(dir, from)) oldDirs.add(dir);
    };
    try {
      for (const p of pages) {
        await this.relocate(p, swap(p.path));
        rememberDirs(p.path);
      }
      for (const path of assets) {
        if (!isInside(path, from)) continue;
        const blob = await storage.readAsset(path);
        if (!blob) continue;
        await storage.writeAsset(swap(path), blob);
        await storage.removeAsset(path);
        this.forgetAsset(path);
        this.registerAsset(swap(path));
        rememberDirs(path);
      }
    } catch (e) {
      this.emit();
      return `フォルダの移動に失敗しました: ${e}`;
    }
    const moved = this.meta.folders.filter((f) => isInside(f, from));
    this.meta.folders = this.meta.folders.filter((f) => !isInside(f, from));
    for (const f of moved) {
      this.metaChanges.folderAdd.delete(f);
      this.metaChanges.folderRemove.add(f);
    }
    for (const f of [...ancestors(to), ...moved.map(swap)]) {
      if (!this.meta.folders.includes(f)) this.meta.folders.push(f);
      this.metaChanges.folderRemove.delete(f);
      this.metaChanges.folderAdd.add(f);
    }
    this.remapFolderOrder(from, to);
    // フォルダ保管庫では、空になった元のフォルダも消す
    await this.removeEmptyDirs(storage, [...oldDirs, ...moved]);
    return null;
  }

  /** 空のフォルダを消す。ページや画像が入っていれば消さずにエラーメッセージを返す */
  async deleteFolder(dir: string): Promise<string | null> {
    const storage = this.storage;
    if (!storage) return '保管庫が開いていません';
    const pages = [...this.index.pages.values()].filter((p) => isInside(p.path, dir)).length;
    const images = [...new Set(this.assets.values())].filter((p) => isInside(p, dir)).length;
    if (pages + images > 0) return `フォルダ「${dir.slice(0, -1)}」にはページ・画像が ${pages + images} 個入っているので削除できません`;
    const removed = this.meta.folders.filter((f) => isInside(f, dir));
    this.meta.folders = this.meta.folders.filter((f) => !isInside(f, dir));
    for (const f of removed) {
      this.metaChanges.folderAdd.delete(f);
      this.metaChanges.folderRemove.add(f);
    }
    this.remapFolderOrder(dir);
    this.saveMetaSoon();
    await this.removeEmptyDirs(storage, [dir, ...removed]);
    this.emit();
    return null;
  }

  /** 空になったフォルダを深い順に消す（別のファイルが残っていて消せなくても構わない） */
  private async removeEmptyDirs(storage: VaultStorage, dirs: string[]): Promise<void> {
    for (const d of [...new Set(dirs)].sort((a, b) => b.length - a.length)) {
      try {
        await storage.removeEmptyFolder?.(d.slice(0, -1));
      } catch {
        // 中に .obsidian などのファイルが残っている
      }
    }
  }

  togglePin(title: string): void {
    const key = titleKey(title);
    const pin = !this.meta.pinned.includes(key);
    this.meta.pinned = pin ? [...this.meta.pinned, key] : this.meta.pinned.filter((k) => k !== key);
    this.setPinChange(key, pin);
    this.saveMetaSoon();
    this.emit();
  }

  private setPinChange(key: string, pin: boolean): void {
    (pin ? this.metaChanges.pinRemove : this.metaChanges.pinAdd).delete(key);
    (pin ? this.metaChanges.pinAdd : this.metaChanges.pinRemove).add(key);
  }

  private scheduleWrite(path: string, content: string): void {
    this.dirty.set(path, content);
    clearTimeout(this.timers.get(path));
    this.timers.set(path, window.setTimeout(() => void this.writeNow(path), WRITE_DELAY));
  }

  private async writeNow(path: string): Promise<void> {
    const content = this.dirty.get(path);
    this.timers.delete(path);
    const storage = this.storage;
    if (content === undefined || !storage) return;
    this.dirty.delete(path);
    this.inflight.add(path);
    try {
      if (storage.kind === 'fs' && (await this.takeExternalChange(storage, path, content))) return;
      await storage.write(path, content);
      this.disk.set(path, { content, updated: NaN });
    } catch (e) {
      toast(`保存に失敗しました: ${path} (${e})`, true);
    } finally {
      this.inflight.delete(path);
    }
  }

  /**
   * 書き込む前に、まだ取り込んでいない他の端末での変更がないか確かめる。
   * あればフォルダ上の版を採用し、こちらの編集は競合ファイル（Syncthing と同じ形式）に残して true を返す。
   */
  private async takeExternalChange(storage: VaultStorage, path: string, content: string): Promise<boolean> {
    const [raw] = await storage.read([path]);
    if (raw === null) return false; // 新しいページ、または他の端末で削除された: そのまま書く
    const current = normalizeNewlines(raw);
    const base = this.disk.get(path)?.content;
    if (current === content || current === base) return false;

    // 確かめている間に入力された分も競合ファイルに入れる
    const mine = this.dirty.get(path) ?? content;
    clearTimeout(this.timers.get(path));
    this.timers.delete(path);
    this.dirty.delete(path);
    const page = this.pageAt(path);
    // 中身の無い新規ページ（両方の端末で作った今日のノートなど）は、フォルダ上の版を採用するだけ
    if (mine.trim() && mine !== base) {
      await this.writeConflict(storage, conflictPathFor(path), mine);
      toast(`「${page?.title ?? path}」は他の端末でも変更されていました。こちらの編集は競合として残しています`, true);
    }
    this.disk.set(path, { content: current, updated: NaN });
    if (page) {
      this.index.set({ ...page, content: current, updated: Date.now() });
      this.markExternal(path);
    }
    this.emit();
    return true;
  }

  private async flushPath(path: string): Promise<void> {
    clearTimeout(this.timers.get(path));
    await this.writeNow(path);
  }

  async flush(): Promise<void> {
    await Promise.all([...this.dirty.keys()].map((p) => this.flushPath(p)));
    await Promise.all(this.assetWrites);
    if (this.metaTimer) {
      clearTimeout(this.metaTimer);
      this.metaTimer = undefined;
      await this.writeMeta();
    }
  }

  private saveMetaSoon(): void {
    clearTimeout(this.metaTimer);
    this.metaTimer = window.setTimeout(() => {
      this.metaTimer = undefined;
      this.writeMeta().catch((e) => toast(`設定の保存に失敗しました: ${e}`, true));
    }, 1000);
  }

  /** 他の端末が書いた .7sment.json と、この端末での変更をまとめてから書く */
  private async writeMeta(): Promise<void> {
    const storage = this.storage;
    if (!storage) return;
    if (storage.kind === 'fs') this.mergeMeta(await storage.readMeta());
    this.metaChanges = noMetaChanges();
    await storage.writeMeta(this.meta);
    this.metaUpdated = NaN;
  }

  /** フォルダ上の設定に、この端末でのまだ書いていない変更を重ねる */
  private mergeMeta(disk: VaultMeta | null): void {
    if (!disk) return;
    const { pinAdd, pinRemove, createdRemove, folderAdd, folderRemove, folderOrder: orderChanges } = this.metaChanges;
    const pinned = disk.pinned.filter((k) => !pinRemove.has(k));
    for (const k of pinAdd) if (!pinned.includes(k)) pinned.push(k);
    const created = { ...disk.created, ...this.meta.created };
    for (const k of createdRemove) delete created[k];
    const folders = disk.folders.filter((f) => !folderRemove.has(f));
    for (const f of folderAdd) if (!folders.includes(f)) folders.push(f);
    const folderOrder = { ...disk.folderOrder };
    for (const parent of orderChanges) {
      if (this.meta.folderOrder[parent]) folderOrder[parent] = this.meta.folderOrder[parent];
      else delete folderOrder[parent];
    }
    this.meta = { pinned, created, folders, folderOrder };
    for (const [key, p] of this.index.pages) {
      const c = created[key];
      if (c !== undefined && c !== p.created) this.index.pages.set(key, { ...p, created: c });
    }
  }

  /**
   * 他の端末（Syncthing）や他のアプリ（Obsidian 等）によるフォルダ内の変更を取り込む。
   * 更新日時が変わったファイルだけを読む。
   */
  async refreshFromDisk(): Promise<void> {
    const storage = this.storage;
    if (this.refreshing || this.status !== 'ready' || storage?.kind !== 'fs') return;
    this.refreshing = true;
    try {
      const listing = await storage.list();
      const busy = (path: string) => this.dirty.has(path) || this.inflight.has(path);
      const changed: FileStat[] = listing.files.filter((f) =>
        parseConflictPath(f.path) ? !this.conflicts.has(f.path) : !busy(f.path) && this.disk.get(f.path)?.updated !== f.updated,
      );
      const contents = await storage.read(changed.map((f) => f.path));
      const diskMeta = listing.metaUpdated !== undefined && listing.metaUpdated !== this.metaUpdated ? await storage.readMeta() : null;
      if (this.storage !== storage) return;
      let updated = false;

      if (diskMeta) {
        this.mergeMeta(diskMeta);
        updated = true;
      }
      this.metaUpdated = listing.metaUpdated;

      changed.forEach((f, i) => {
        const raw = contents[i];
        if (raw === null || busy(f.path)) return;
        const content = normalizeNewlines(raw);
        const conflict = parseConflictPath(f.path);
        if (conflict) {
          this.conflicts.set(f.path, { ...conflict, path: f.path, content });
          updated = true;
          return;
        }
        this.disk.set(f.path, { content, updated: f.updated });
        const existing = this.pageAt(f.path);
        if (!existing) {
          this.addFile({ path: f.path, content, updated: f.updated });
          updated = true;
        } else if (existing.content !== content) {
          this.index.set({ ...existing, content, updated: f.updated });
          this.markExternal(f.path);
          updated = true;
        }
      });

      // 消えたファイル。一度フォルダ上で確認したものだけ（書いた直後でまだ一覧に出ていないものは残す）
      const seen = new Set(listing.files.map((f) => f.path));
      for (const page of [...this.index.pages.values()]) {
        const known = this.disk.get(page.path);
        if (seen.has(page.path) || busy(page.path) || !known || Number.isNaN(known.updated)) continue;
        this.index.delete(page.title);
        this.disk.delete(page.path);
        updated = true;
      }
      for (const path of this.conflicts.keys()) {
        if (seen.has(path)) continue;
        this.conflicts.delete(path);
        updated = true;
      }

      // 他の端末で貼り付けた画像
      for (const path of listing.assets) {
        if (this.assets.get(path.toLowerCase()) === path) continue;
        this.registerAsset(path);
        updated = true;
      }
      if (updated) this.emit();
    } catch (e) {
      toast(`フォルダの再読み込みに失敗しました: ${e}`, true);
    } finally {
      this.refreshing = false;
    }
  }

  /** このページ（パス）に対する競合。新しい順 */
  conflictsOf(path: string): Conflict[] {
    return [...this.conflicts.values()].filter((c) => c.original === path).sort((a, b) => b.time - a.time);
  }

  /** 元のページが無くなった競合 */
  orphanConflicts(): Conflict[] {
    return [...this.conflicts.values()].filter((c) => !this.pageAt(c.original)).sort((a, b) => b.time - a.time);
  }

  /**
   * 競合を解決する。adopt: 競合した版の内容でページを置き換える（元のページが無ければ作り直す）。
   * どちらの場合も競合ファイルは削除する。
   */
  async resolveConflict(path: string, adopt: boolean): Promise<void> {
    const conflict = this.conflicts.get(path);
    const storage = this.storage;
    if (!conflict || !storage) return;
    if (adopt) {
      const page = this.pageAt(conflict.original);
      if (page) {
        this.putPage({ ...page, content: conflict.content, updated: Date.now() });
        this.markExternal(page.path);
      } else {
        const title = this.uniqueTitle(titleFromPath(conflict.original));
        const now = Date.now();
        this.putPage({ title, path: `${dirOf(conflict.original)}${title}.md`, content: conflict.content, created: now, updated: now });
        this.saveMetaSoon();
      }
    }
    this.conflicts.delete(path);
    this.emit();
    try {
      await storage.remove(path);
    } catch (e) {
      toast(`競合ファイルの削除に失敗しました: ${e}`, true);
    }
  }

  private registerAsset(path: string): void {
    this.assets.set(path.toLowerCase(), path);
    const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
    if (!this.assets.has(base)) this.assets.set(base, path);
  }

  /**
   * 貼り付け・ドロップされた画像を保管庫の直下に保存し、`![[...]]` に使うファイル名を返す。
   * 名前は Obsidian と同じく貼り付けなら「Pasted image YYYYMMDDHHmmss.png」、ドロップなら元のファイル名。
   * 表示はすぐに Blob URL で行い、書き込みは裏で進める（flush で待つ）。
   */
  addImage(data: Blob, fileName?: string): string | null {
    const storage = this.storage;
    if (!storage) return null;
    let stem: string;
    let ext: string | undefined;
    if (fileName && isImagePath(fileName)) {
      const dot = fileName.lastIndexOf('.');
      stem = fileName.slice(0, dot);
      ext = fileName.slice(dot + 1).toLowerCase();
    } else {
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      stem = `Pasted image ${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
      ext = IMAGE_MIME_EXT[data.type];
    }
    if (!ext) return null;
    // ファイル名に使えない文字と、リンク記法を壊す文字を置き換える
    stem = stem.replace(/[\\/:*?"<>|[\]#^]/g, '-').trim() || 'image';
    let path = `${stem}.${ext}`;
    for (let n = 1; this.assets.has(path.toLowerCase()); n++) path = `${stem} ${n}.${ext}`;

    this.registerAsset(path);
    this.assetUrls.set(path, URL.createObjectURL(data));
    const write = storage
      .writeAsset(path, data)
      .catch((e) => toast(`画像の保存に失敗しました: ${path} (${e})`, true))
      .finally(() => this.assetWrites.delete(write));
    this.assetWrites.add(write);
    return path;
  }

  /** 画像の参照（`画像.png`・`sub/画像.png`・URL エンコード）を保管庫内のパスにする */
  private resolveAsset(ref: string): string | undefined {
    let clean = ref;
    try {
      clean = decodeURIComponent(ref);
    } catch {
      // そのまま使う
    }
    clean = clean.replace(/^\.?\//, '').toLowerCase();
    return this.assets.get(clean) ?? this.assets.get(clean.slice(clean.lastIndexOf('/') + 1));
  }

  private imagesOf(content: string): Set<string> {
    const out = new Set<string>();
    for (const ref of extractImages(content)) {
      const path = /^(https?:|data:|blob:)/i.test(ref) ? undefined : this.resolveAsset(ref);
      if (path) out.add(path);
    }
    return out;
  }

  private forgetAsset(path: string): void {
    for (const [k, v] of this.assets) if (v === path) this.assets.delete(k);
    // ファイル名だけの参照先を、同名の別フォルダの画像に付け替える
    const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
    const other = [...this.assets.values()].find((v) => v.toLowerCase().endsWith(`/${base}`));
    if (other) this.assets.set(base, other);
    const url = this.assetUrls.get(path);
    if (url) URL.revokeObjectURL(url);
    this.assetUrls.delete(path);
  }

  /** 画像の URL（保管庫内の画像は Blob URL を遅延生成） */
  assetUrl(ref: string): string | undefined {
    if (/^(https?:|data:|blob:)/i.test(ref)) return ref;
    const path = this.resolveAsset(ref);
    const storage = this.storage;
    if (!path || !storage) return undefined;
    if (this.assetUrls.has(path)) return this.assetUrls.get(path) ?? undefined;
    this.assetUrls.set(path, null);
    void storage.readAsset(path).then((blob) => {
      if (!blob || this.storage !== storage) return;
      this.assetUrls.set(path, URL.createObjectURL(blob));
      this.emit();
    });
    return undefined;
  }

  /** Scrapbox のエクスポート JSON を取り込む。既存と同名のページは上書きしない */
  importScrapbox(json: unknown): { imported: number; skipped: number } {
    const pages = (json as { pages?: ScrapboxPage[] } | null)?.pages;
    if (!Array.isArray(pages)) throw new Error('Scrapbox のエクスポート JSON ではありません');
    let imported = 0;
    let skipped = 0;
    for (const sp of pages) {
      const title = sanitizeTitle(String(sp.title ?? ''));
      if (!title || this.exists(title)) {
        skipped++;
        continue;
      }
      const lines = (sp.lines ?? []).map((l) => (typeof l === 'string' ? l : (l.text ?? '')));
      if (lines[0]?.trim() === String(sp.title).trim()) lines.shift();
      // Scrapbox の字下げ（半角/全角スペース・タブ 1 つ = 1 段）をタブに統一
      const body = lines.map((l) => l.replace(/^[ \t　]+/, (ws) => '\t'.repeat(ws.length))).join('\n');
      const created = sp.created ? sp.created * 1000 : Date.now();
      const updated = sp.updated ? sp.updated * 1000 : created;
      this.putPage({ title, path: `${title}.md`, content: body, created, updated });
      this.meta.created[titleKey(title)] = created;
      imported++;
    }
    this.saveMetaSoon();
    this.emit();
    return { imported, skipped };
  }

  /** Scrapbox にインポートできる JSON を作る */
  exportScrapbox(): string {
    const pages = [...this.index.pages.values()].map((p) => ({
      title: p.title,
      created: Math.floor(p.created / 1000),
      updated: Math.floor(p.updated / 1000),
      lines: [p.title, ...p.content.split('\n').map((l) => l.replace(/^\t+/, (tabs) => ' '.repeat(tabs.length)))],
    }));
    return JSON.stringify({ pages }, null, 2);
  }
}

export const store = new VaultStore();

export function useStore(): VaultStore {
  useSyncExternalStore(store.subscribe, store.getVersion);
  return store;
}
