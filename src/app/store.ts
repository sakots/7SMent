import { useSyncExternalStore } from 'react';
import { extractImages, isImagePath, renameInContent } from '../core/parser';
import { dirOf, sanitizeTitle, titleFromPath, titleKey } from '../core/title';
import { VaultIndex, type Page } from '../core/vault';
import { FsStorage } from '../storage/fs';
import { IdbStorage, kvGet, kvSet } from '../storage/idb';
import type { StoredFile, VaultMeta, VaultStorage } from '../storage/types';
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

class VaultStore {
  status: VaultStatus = 'loading';
  error = '';
  storage: VaultStorage | null = null;
  index = new VaultIndex();
  meta: VaultMeta = { pinned: [], created: {} };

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
  private pendingHandle: FileSystemDirectoryHandle | null = null;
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
    return typeof window.showDirectoryPicker === 'function';
  }

  get pendingFolderName(): string {
    return this.pendingHandle?.name ?? '';
  }

  /** 起動時に 1 度だけ保管庫を開く（複数回呼ばれても同じ Promise を返す） */
  init(): Promise<void> {
    this.initPromise ??= this.openInitial();
    return this.initPromise;
  }

  private async openInitial(): Promise<void> {
    try {
      if ((await kvGet<string>('mode')) === 'fs') {
        const handle = await kvGet<FileSystemDirectoryHandle>('fsHandle');
        if (handle) {
          if ((await handle.queryPermission?.({ mode: 'readwrite' })) === 'granted') {
            await this.load(new FsStorage(handle));
            return;
          }
          this.pendingHandle = handle;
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

  /** フォルダを保管庫として開く（ユーザー操作から呼ぶこと） */
  async openFolder(): Promise<void> {
    if (!window.showDirectoryPicker) {
      toast('このブラウザはフォルダへのアクセスに対応していません（Chrome / Edge を使ってください）', true);
      return;
    }
    let handle: FileSystemDirectoryHandle;
    try {
      handle = await window.showDirectoryPicker({ id: '7sment-vault', mode: 'readwrite' });
    } catch {
      return; // キャンセル
    }
    await kvSet('fsHandle', handle);
    await kvSet('mode', 'fs');
    await this.load(new FsStorage(handle));
  }

  async reconnectFolder(): Promise<void> {
    const handle = this.pendingHandle;
    if (!handle) return;
    if ((await handle.requestPermission?.({ mode: 'readwrite' })) !== 'granted') {
      toast('フォルダへのアクセスが許可されませんでした', true);
      return;
    }
    this.pendingHandle = null;
    await this.load(new FsStorage(handle));
  }

  async useBrowserVault(): Promise<void> {
    await kvSet('mode', 'idb');
    this.pendingHandle = null;
    await this.load(new IdbStorage());
  }

  private async load(storage: VaultStorage): Promise<void> {
    await this.flush();
    this.status = 'loading';
    this.emit();
    try {
      const { files, assets } = await storage.loadAll();
      const meta = (await storage.readMeta()) ?? { pinned: [], created: {} };
      this.storage = storage;
      this.meta = meta;
      this.index = new VaultIndex();
      for (const f of files) this.addFile(f);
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

  private addFile(f: StoredFile): void {
    let title = titleFromPath(f.path);
    // 別フォルダに同名ファイルがある場合はパス付きのタイトルにする
    if (this.index.has(title)) title = sanitizeTitle(f.path.replace(/\.md$/i, ''));
    const content = f.content.replace(/\r\n?/g, '\n');
    this.index.set({ title, path: f.path, content, created: this.meta.created[titleKey(title)] ?? f.updated, updated: f.updated });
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

  /** 本文の保存。未作成ページは最初に文字が入った時点で作られる（Scrapbox 方式） */
  savePage(title: string, content: string): void {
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
    this.putPage({ ...page, content, updated: Date.now() });
    this.emit();
  }

  uniqueTitle(base: string): string {
    const clean = sanitizeTitle(base) || 'Untitled';
    if (!this.exists(clean)) return clean;
    for (let n = 2; ; n++) if (!this.exists(`${clean} ${n}`)) return `${clean} ${n}`;
  }

  /** 新しいページを作る（同名があれば番号を付ける） */
  createPage(base = 'Untitled', content = ''): string {
    const title = this.uniqueTitle(base);
    const now = Date.now();
    this.putPage({ title, path: `${title}.md`, content, created: now, updated: now });
    this.saveMetaSoon();
    this.justCreated = title;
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
      if (content !== p.content) this.putPage({ ...p, content, updated: Date.now() });
    }

    const newPath = `${dirOf(page.path)}${newTitle}.md`;
    const moved: Page = { ...page, title: newTitle, path: newPath, content: renameInContent(page.content, page.title, newTitle) };
    this.index.delete(page.title);
    this.index.set(moved);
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
    if (newKey !== oldKey) delete this.meta.created[oldKey];
    this.meta.pinned = this.meta.pinned.map((k) => (k === oldKey ? newKey : k));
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
    this.index.delete(page.title);
    const key = titleKey(page.title);
    delete this.meta.created[key];
    this.meta.pinned = this.meta.pinned.filter((k) => k !== key);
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

  togglePin(title: string): void {
    const key = titleKey(title);
    this.meta.pinned = this.meta.pinned.includes(key) ? this.meta.pinned.filter((k) => k !== key) : [...this.meta.pinned, key];
    this.saveMetaSoon();
    this.emit();
  }

  private scheduleWrite(path: string, content: string): void {
    this.dirty.set(path, content);
    clearTimeout(this.timers.get(path));
    this.timers.set(path, window.setTimeout(() => void this.writeNow(path), WRITE_DELAY));
  }

  private async writeNow(path: string): Promise<void> {
    const content = this.dirty.get(path);
    this.timers.delete(path);
    if (content === undefined || !this.storage) return;
    this.dirty.delete(path);
    this.inflight.add(path);
    try {
      await this.storage.write(path, content);
    } catch (e) {
      toast(`保存に失敗しました: ${path} (${e})`, true);
    } finally {
      this.inflight.delete(path);
    }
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
      await this.storage?.writeMeta(this.meta);
    }
  }

  private saveMetaSoon(): void {
    clearTimeout(this.metaTimer);
    this.metaTimer = window.setTimeout(() => {
      this.metaTimer = undefined;
      this.storage?.writeMeta(this.meta).catch((e) => toast(`設定の保存に失敗しました: ${e}`, true));
    }, 1000);
  }

  /** 他のアプリ（Obsidian 等）でフォルダ内が変更された場合に取り込む */
  async refreshFromDisk(): Promise<void> {
    if (this.refreshing || this.status !== 'ready' || this.storage?.kind !== 'fs') return;
    this.refreshing = true;
    try {
      const { files } = await this.storage.loadAll();
      const byPath = new Map([...this.index.pages.values()].map((p) => [p.path, p]));
      const seen = new Set<string>();
      let changed = false;
      for (const f of files) {
        seen.add(f.path);
        if (this.dirty.has(f.path) || this.inflight.has(f.path)) continue;
        const content = f.content.replace(/\r\n?/g, '\n');
        const existing = byPath.get(f.path);
        if (!existing) {
          this.addFile(f);
          changed = true;
        } else if (existing.content !== content) {
          this.index.set({ ...existing, content, updated: f.updated });
          changed = true;
        }
      }
      for (const [path, page] of byPath) {
        if (!seen.has(path) && !this.dirty.has(path) && !this.inflight.has(path)) {
          this.index.delete(page.title);
          changed = true;
        }
      }
      if (changed) this.emit();
    } catch (e) {
      toast(`フォルダの再読み込みに失敗しました: ${e}`, true);
    } finally {
      this.refreshing = false;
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
