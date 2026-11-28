import { isImagePath } from '../core/parser';
import type { StoredFile, VaultMeta, VaultStorage } from './types';

const META_FILE = '.7sment.json';

/**
 * ローカルフォルダ（Obsidian の保管庫と同じ構成: 1 ページ = 1 つの .md ファイル）。
 * "." で始まるフォルダ（.obsidian, .trash など）は読み込まない。
 */
export class FsStorage implements VaultStorage {
  readonly kind = 'fs' as const;

  constructor(private readonly root: FileSystemDirectoryHandle) {}

  get name(): string {
    return this.root.name;
  }

  async loadAll(): Promise<{ files: StoredFile[]; assets: string[] }> {
    const files: StoredFile[] = [];
    const assets: string[] = [];
    const walk = async (dir: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
      for await (const [name, handle] of dir.entries()) {
        if (name.startsWith('.') || name === 'node_modules') continue;
        const path = prefix + name;
        if (handle.kind === 'directory') {
          await walk(handle, path + '/');
        } else if (/\.md$/i.test(name)) {
          const file = await handle.getFile();
          files.push({ path, content: await file.text(), updated: file.lastModified });
        } else if (isImagePath(name)) {
          assets.push(path);
        }
      }
    };
    await walk(this.root, '');
    return { files, assets };
  }

  private async locate(path: string, create: boolean): Promise<[FileSystemDirectoryHandle, string]> {
    const parts = path.split('/');
    let dir = this.root;
    for (const seg of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(seg, { create });
    return [dir, parts[parts.length - 1]];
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

  async readMeta(): Promise<VaultMeta | null> {
    try {
      const handle = await this.root.getFileHandle(META_FILE);
      return JSON.parse(await (await handle.getFile()).text()) as VaultMeta;
    } catch {
      return null;
    }
  }

  async writeMeta(meta: VaultMeta): Promise<void> {
    await this.write(META_FILE, JSON.stringify(meta, null, 2));
  }

  async readAsset(path: string): Promise<Blob | null> {
    try {
      const [dir, name] = await this.locate(path, false);
      return await (await dir.getFileHandle(name)).getFile();
    } catch {
      return null;
    }
  }
}
