import type { StoredFile, VaultMeta, VaultStorage } from './types';

const DB_NAME = '7sment';

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const { promise, resolve, reject } = Promise.withResolvers<IDBDatabase>();
  const req = indexedDB.open(DB_NAME, 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore('files', { keyPath: 'path' });
    req.result.createObjectStore('kv');
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
  dbPromise = promise;
  return promise;
}

async function run<T>(store: 'files' | 'kv', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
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

/** ブラウザ内（IndexedDB）に保存する保管庫 */
export class IdbStorage implements VaultStorage {
  readonly kind = 'idb' as const;
  readonly name = 'ブラウザ内保管庫';

  async loadAll(): Promise<{ files: StoredFile[]; assets: string[] }> {
    const files = await run<StoredFile[]>('files', 'readonly', (s) => s.getAll());
    return { files, assets: [] };
  }

  async write(path: string, content: string): Promise<void> {
    await run('files', 'readwrite', (s) => s.put({ path, content, updated: Date.now() } satisfies StoredFile));
  }

  async remove(path: string): Promise<void> {
    await run('files', 'readwrite', (s) => s.delete(path));
  }

  async readMeta(): Promise<VaultMeta | null> {
    return (await kvGet<VaultMeta>('meta')) ?? null;
  }

  async writeMeta(meta: VaultMeta): Promise<void> {
    await kvSet('meta', meta);
  }

  async readAsset(): Promise<Blob | null> {
    return null;
  }
}
