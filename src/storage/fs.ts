import { isImagePath } from '../core/parser';
import { META_FILE, parseMeta } from './meta';
import type { FileStat, StoredFile, VaultListing, VaultMeta, VaultStorage } from './types';

/**
 * ローカルフォルダ（Obsidian の保管庫と同じ構成: 1 ページ = 1 つの .md ファイル）。
 * "." で始まるフォルダ（.obsidian, .trash, .stversions など）は読み込まない。
 */
export class FsStorage implements VaultStorage {
  readonly kind = 'fs' as const;

  constructor(private readonly root: FileSystemDirectoryHandle) {}

  get name(): string {
    return this.root.name;
  }

  private async walk<F>(toFile: (path: string, file: File) => Promise<F>): Promise<VaultListing<F>> {
    const files: F[] = [];
    const assets: string[] = [];
    let metaUpdated: number | undefined;
    const visit = async (dir: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
      for await (const [name, handle] of dir.entries()) {
        if (!prefix && name === META_FILE && handle.kind === 'file') metaUpdated = (await handle.getFile()).lastModified;
        if (name.startsWith('.') || name === 'node_modules') continue;
        const path = prefix + name;
        if (handle.kind === 'directory') {
          await visit(handle, path + '/');
        } else if (/\.md$/i.test(name)) {
          files.push(await toFile(path, await handle.getFile()));
        } else if (isImagePath(name)) {
          assets.push(path);
        }
      }
    };
    await visit(this.root, '');
    return { files, assets, metaUpdated };
  }

  loadAll(): Promise<VaultListing<StoredFile>> {
    return this.walk(async (path, file) => ({ path, content: await file.text(), updated: file.lastModified }));
  }

  list(): Promise<VaultListing<FileStat>> {
    return this.walk(async (path, file) => ({ path, updated: file.lastModified }));
  }

  read(paths: string[]): Promise<Array<string | null>> {
    return Promise.all(paths.map(async (path) => (await this.readFile(path))?.text() ?? null));
  }

  private async locate(path: string, create: boolean): Promise<[FileSystemDirectoryHandle, string]> {
    const parts = path.split('/');
    let dir = this.root;
    for (const seg of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(seg, { create });
    return [dir, parts[parts.length - 1]];
  }

  private async readFile(path: string): Promise<File | null> {
    try {
      const [dir, name] = await this.locate(path, false);
      return await (await dir.getFileHandle(name)).getFile();
    } catch (e) {
      if ((e as DOMException).name === 'NotFoundError') return null;
      throw e;
    }
  }

  async write(path: string, content: string | Blob): Promise<void> {
    const [dir, name] = await this.locate(path, true);
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(content);
    await writable.close();
  }

  async writeAsset(path: string, data: Blob): Promise<void> {
    await this.write(path, data);
  }

  async removeAsset(path: string): Promise<void> {
    await this.remove(path);
  }

  async remove(path: string): Promise<void> {
    try {
      const [dir, name] = await this.locate(path, false);
      await dir.removeEntry(name);
    } catch (e) {
      if ((e as DOMException).name !== 'NotFoundError') throw e;
    }
  }

  async removeEmptyFolder(path: string): Promise<void> {
    // removeEntry は recursive を付けなければ、空でないフォルダでは失敗する
    await this.remove(path);
  }

  async readMeta(): Promise<VaultMeta | null> {
    try {
      return parseMeta(await (await this.readFile(META_FILE))?.text());
    } catch {
      return null;
    }
  }

  async writeMeta(meta: VaultMeta): Promise<void> {
    await this.write(META_FILE, JSON.stringify(meta, null, 2));
  }

  async readAsset(path: string): Promise<Blob | null> {
    try {
      return await this.readFile(path);
    } catch {
      return null;
    }
  }
}
