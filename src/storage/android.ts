import { registerPlugin } from '@capacitor/core';
import { toast } from '../app/toast';
import { isImagePath } from '../core/parser';
import { META_FILE, parseMeta } from './meta';
import type { FileStat, StoredFile, VaultListing, VaultMeta, VaultStorage } from './types';

/** android/app/src/main/java/.../SafVaultPlugin.java（Storage Access Framework でフォルダを読み書きする） */
interface SafVaultPlugin {
  /** フォルダを選んでもらい、再起動後も使えるアクセス権を取る。キャンセル時は uri が空 */
  pickFolder(): Promise<{ uri: string; name: string }>;
  /** 前回選んだフォルダのアクセス権が残っているか */
  checkAccess(options: { uri: string }): Promise<{ granted: boolean; name: string }>;
  /** フォルダ内の全ファイル（"." で始まるフォルダ・ファイルは除く。直下の .7sment.json だけは含む） */
  list(options: { uri: string }): Promise<{ entries: FileStat[] }>;
  /** 読めなかったファイルは contents が null になり、failed に理由が入る */
  readText(options: { uri: string; paths: string[] }): Promise<{ contents: Array<string | null>; failed: Array<{ path: string; error: string }> }>;
  readBase64(options: { uri: string; path: string }): Promise<{ data: string | null }>;
  /** text か base64 のどちらかを書く。途中のフォルダは作る */
  write(options: { uri: string; path: string; text?: string; base64?: string }): Promise<void>;
  remove(options: { uri: string; path: string }): Promise<void>;
  /** 「名前を付けて保存」の画面でファイルを書き出す */
  saveDocument(options: { name: string; mime: string; text: string }): Promise<{ saved: boolean }>;
  /** ステータスバー・ナビゲーションバーの裏の色（アプリのテーマに合わせる） */
  setBackgroundColor(options: { color: string }): Promise<void>;
}

export const SafVault = registerPlugin<SafVaultPlugin>('SafVault');

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  avif: 'image/avif',
};

/** Android のフォルダ（Syncthing で同期しているフォルダなど）。構成は PC のフォルダ保管庫と同じ */
export class AndroidStorage implements VaultStorage {
  readonly kind = 'fs' as const;

  constructor(
    readonly uri: string,
    readonly name: string,
  ) {}

  async list(): Promise<VaultListing<FileStat>> {
    const { entries } = await SafVault.list({ uri: this.uri });
    const files: FileStat[] = [];
    const assets: string[] = [];
    let metaUpdated: number | undefined;
    for (const e of entries) {
      if (e.path === META_FILE) metaUpdated = e.updated;
      else if (/\.md$/i.test(e.path)) files.push(e);
      else if (isImagePath(e.path)) assets.push(e.path);
    }
    return { files, assets, metaUpdated };
  }

  async loadAll(): Promise<VaultListing<StoredFile>> {
    const listing = await this.list();
    const contents = await this.read(listing.files.map((f) => f.path));
    const files = listing.files.flatMap((f, i) => {
      const content = contents[i];
      return content === null ? [] : [{ ...f, content }];
    });
    return { ...listing, files };
  }

  async read(paths: string[]): Promise<Array<string | null>> {
    if (paths.length === 0) return [];
    const { contents, failed } = await SafVault.readText({ uri: this.uri, paths });
    if (failed.length > 0) toast(`${failed.length} 件のファイルを読めませんでした: ${failed[0].path}（${failed[0].error}）`, true);
    return contents;
  }

  async write(path: string, content: string): Promise<void> {
    await SafVault.write({ uri: this.uri, path, text: content });
  }

  async writeAsset(path: string, data: Blob): Promise<void> {
    // data:...;base64, の後ろだけを渡す
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(data);
    const url = await promise;
    await SafVault.write({ uri: this.uri, path, base64: url.slice(url.indexOf(',') + 1) });
  }

  async removeAsset(path: string): Promise<void> {
    await this.remove(path);
  }

  async remove(path: string): Promise<void> {
    await SafVault.remove({ uri: this.uri, path });
  }

  async readMeta(): Promise<VaultMeta | null> {
    try {
      return parseMeta((await this.read([META_FILE]))[0]);
    } catch {
      return null;
    }
  }

  async writeMeta(meta: VaultMeta): Promise<void> {
    await this.write(META_FILE, JSON.stringify(meta, null, 2));
  }

  async readAsset(path: string): Promise<Blob | null> {
    const { data } = await SafVault.readBase64({ uri: this.uri, path });
    if (data === null) return null;
    const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
    return (await fetch(`data:${MIME[ext] ?? 'application/octet-stream'};base64,${data}`)).blob();
  }
}
