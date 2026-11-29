// Syncthing の競合ファイル（同じファイルを複数の端末で同時に変更したときに作られる）。
// 形式: `<名前>.sync-conflict-<YYYYMMDD>-<HHMMSS>-<端末 ID>.<拡張子>`

const CONFLICT_RE = /^(.*)\.sync-conflict-(\d{8})-(\d{6})-([A-Za-z0-9]+)(\.[^./]*)?$/;

export interface ConflictName {
  /** 競合の元になったファイルのパス */
  original: string;
  /** 競合が起きた日時（epoch ms、端末のローカル時刻） */
  time: number;
  /** 競合した変更をした端末（Syncthing の短い端末 ID。7SMent が作ったものは `7SMENT`） */
  device: string;
}

export function parseConflictPath(path: string): ConflictName | null {
  const slash = path.lastIndexOf('/') + 1;
  const m = CONFLICT_RE.exec(path.slice(slash));
  if (!m) return null;
  const [, stem, ymd, hms, device, ext = ''] = m;
  const time = new Date(
    Number(ymd.slice(0, 4)),
    Number(ymd.slice(4, 6)) - 1,
    Number(ymd.slice(6, 8)),
    Number(hms.slice(0, 2)),
    Number(hms.slice(2, 4)),
    Number(hms.slice(4, 6)),
  ).getTime();
  return { original: path.slice(0, slash) + stem + ext, time, device };
}

export const LOCAL_CONFLICT_DEVICE = '7SMENT';

/** 7SMent 自身が競合を見つけたときに、こちらの版を保存するファイル名（Syncthing と同じ形式） */
export function conflictPathFor(path: string, date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  const slash = path.lastIndexOf('/') + 1;
  const dot = path.lastIndexOf('.');
  const [stem, ext] = dot > slash ? [path.slice(0, dot), path.slice(dot)] : [path, ''];
  return `${stem}.sync-conflict-${stamp}-${LOCAL_CONFLICT_DEVICE}${ext}`;
}
