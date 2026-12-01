import { isAndroid } from '../platform';
import { parseMeta } from './meta';
import type { FileStat, StoredFile, VaultListing, VaultMeta, VaultStorage } from './types';

const DB_NAME = '7sment';

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const req = indexedDB.open(DB_NAME, 2);
  req.onupgradeneeded = () => {
    const names = req.result.objectStoreNames;
    if (!names.contains('files')) req.result.createObjectStore('files', { keyPath: 'path' });
    if (!names.contains('kv')) req.result.createObjectStore('kv');
    // v2: 画像（パス → Blob）
    if (!names.contains('assets')) req.result.createObjectStore('assets');
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
  dbPromise = promise;
  return promise;
}

async function run<T>(store: 'files' | 'kv' | 'assets', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const req = fn(d.transaction(store, mode).objectStore(store));
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
  return promise;
}

export function kvGet<T>(key: string): Promise<T | undefined> {
  return run<T | undefined>('kv', 'readonly', (s) => s.get(key));
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await run('kv', 'readwrite', (s) => s.put(value, key));
}

/** 端末の中だけに保存する保管庫の呼び名 */
export const INTERNAL_VAULT_NAME = isAndroid ? 'アプリ内保管庫' : 'ブラウザ内保管庫';

/** アプリ内（IndexedDB）に保存する保管庫 */
export class IdbStorage implements VaultStorage {
  readonly kind = 'idb' as const;
  readonly name = INTERNAL_VAULT_NAME;

  async loadAll(): Promise<VaultListing<StoredFile>> {
    const files = await run<StoredFile[]>('files', 'readonly', (s) => s.getAll());
    const assets = await run('assets', 'readonly', (s) => s.getAllKeys());
    return { files, assets: assets.map(String) };
  }

  async list(): Promise<VaultListing<FileStat>> {
    const { files, assets } = await this.loadAll();
    return { files: files.map(({ path, updated }) => ({ path, updated })), assets };
  }

  read(paths: string[]): Promise<Array<string | null>> {
    return Promise.all(paths.map(async (path) => (await run<StoredFile | undefined>('files', 'readonly', (s) => s.get(path)))?.content ?? null));
  }

  async write(path: string, content: string): Promise<void> {
    await run('files', 'readwrite', (s) => s.put({ path, content, updated: Date.now() } satisfies StoredFile));
  }

  async writeAsset(path: string, data: Blob): Promise<void> {
    await run('assets', 'readwrite', (s) => s.put(data, path));
  }

  async removeAsset(path: string): Promise<void> {
    await run('assets', 'readwrite', (s) => s.delete(path));
  }

  async remove(path: string): Promise<void> {
    await run('files', 'readwrite', (s) => s.delete(path));
  }

  async readMeta(): Promise<VaultMeta | null> {
    // 古い版が保存した設定には folders などが無いので、フォルダ保管庫と同じ読み方でそろえる
    const meta = await kvGet<VaultMeta>('meta');
    return meta ? parseMeta(JSON.stringify(meta)) : null;
  }

  async writeMeta(meta: VaultMeta): Promise<void> {
    await kvSet('meta', meta);
  }

  async readAsset(path: string): Promise<Blob | null> {
    return (await run<Blob | undefined>('assets', 'readonly', (s) => s.get(path))) ?? null;
  }
}
