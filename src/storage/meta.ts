import type { VaultMeta } from './types';
import { parentFolder } from '../core/folders';

/** フォルダ保管庫の設定ファイル（ピン留め・作成日時・フォルダ） */
export const META_FILE = '.7sment.json';

/**
 * .7sment.json の中身を読む。他のアプリや古い版が書いたもの・壊れたものでも保管庫は開けるよう、
 * 形の合わない部分は捨てる。ファイルが無ければ null
 */
export function parseMeta(text: string | null | undefined): VaultMeta | null {
  if (text == null) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : []);
  const pinned = 'pinned' in raw ? strings(raw.pinned) : [];
  const created: Record<string, number> = {};
  if ('created' in raw && raw.created && typeof raw.created === 'object') {
    for (const [k, v] of Object.entries(raw.created)) if (typeof v === 'number' && Number.isFinite(v)) created[k] = v;
  }
  const folders = 'folders' in raw ? strings(raw.folders).filter((f) => f.endsWith('/')) : [];
  const folderOrder: VaultMeta['folderOrder'] = {};
  if ('folderOrder' in raw && raw.folderOrder && typeof raw.folderOrder === 'object' && !Array.isArray(raw.folderOrder)) {
    for (const [parent, value] of Object.entries(raw.folderOrder)) {
      if (parent !== '' && !parent.endsWith('/')) continue;
      const order = strings(value).filter((f) => f.endsWith('/') && parentFolder(f) === parent);
      if (order.length) folderOrder[parent] = [...new Set(order)];
    }
  }
  return { pinned, created, folders, folderOrder };
}
