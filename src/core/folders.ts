// フォルダのパスは保管庫の直下からの `a/b/` の形（末尾に /）。保管庫の直下は ''
import { sanitizeTitle } from './title';

/** 入力された名前（`a/b` のように / で区切ってもよい）をフォルダのパスにする。空なら null */
export function normalizeFolder(raw: string): string | null {
  const parts = raw
    .split(/[\\/]/)
    .map((s) => sanitizeTitle(s))
    .filter(Boolean);
  return parts.length ? `${parts.join('/')}/` : null;
}

/** `a/b/` → `['a/', 'a/b/']` */
export function ancestors(dir: string): string[] {
  const out: string[] = [];
  for (let i = dir.indexOf('/'); i >= 0; i = dir.indexOf('/', i + 1)) out.push(dir.slice(0, i + 1));
  return out;
}

/** `a/b/` → `a/`、`a/` → '' */
export function parentFolder(dir: string): string {
  const i = dir.lastIndexOf('/', dir.length - 2);
  return i < 0 ? '' : dir.slice(0, i + 1);
}

/** `a/b/` → `b` */
export function folderName(dir: string): string {
  return dir.slice(parentFolder(dir).length, -1);
}

/** path が dir の中（さらに下のフォルダも含む）にあるか */
export function isInside(path: string, dir: string): boolean {
  return dir === '' || path.toLowerCase().startsWith(dir.toLowerCase());
}
