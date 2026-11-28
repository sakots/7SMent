// ページタイトル = ファイル名（拡張子なし）。
// ファイル名に使えない文字は全角に置き換え、リンク解決も同じ規則で正規化する。

const FULL_WIDTH: Record<string, string> = {
  '/': '／',
  '\\': '＼',
  ':': '：',
  '*': '＊',
  '?': '？',
  '"': '＂',
  '<': '＜',
  '>': '＞',
  '|': '｜',
  '[': '［',
  ']': '］',
};

export function sanitizeTitle(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|[\]]/g, (c) => FULL_WIDTH[c])
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/\.+$/, (dots) => '．'.repeat(dots.length));
}

/** リンク解決用キー: 大文字小文字・空白/アンダースコアの違いを無視（Scrapbox/Obsidian 共通の挙動） */
export function titleKey(raw: string): string {
  return sanitizeTitle(raw.replace(/_/g, ' ')).toLowerCase();
}

export function titleFromPath(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1);
  return base.replace(/\.md$/i, '');
}

export function dirOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i + 1);
}

/** タグ表記用（空白を含むタイトルは _ でつなぐ） */
export function tagText(title: string): string {
  return title.replace(/\s+/g, '_');
}
