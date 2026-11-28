// Obsidian（Markdown + [[wikilink]]）と Scrapbox（[link]・#tag・インデント箇条書き・[* 装飾]）
// 両方の記法を 1 つのパーサで扱う。エディタの表示とリンク索引の両方がこれを使う。

import { titleKey, tagText } from './title';

export type InlineType =
  | 'wikilink'
  | 'bracketlink'
  | 'tag'
  | 'mdlink'
  | 'url'
  | 'image'
  | 'embed'
  | 'bold'
  | 'italic'
  | 'strike'
  | 'highlight'
  | 'code'
  | 'deco';

export interface InlineToken {
  type: InlineType;
  /** 行頭からのオフセット */
  from: number;
  to: number;
  /** プレビュー時に隠す記号の範囲 */
  marks: Array<[number, number]>;
  /** 内部リンク先ページ */
  target?: string;
  /** target の文字列が書かれている範囲（リネーム時の置換用） */
  targetFrom?: number;
  targetTo?: number;
  /** 外部 URL */
  href?: string;
  /** 画像ソース */
  src?: string;
  className?: string;
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|avif)(\?.*)?$/i;
export const isImagePath = (s: string): boolean => IMAGE_EXT.test(s);
const URL_HEAD = /^https?:\/\/[^\s<>[\]"'`]+/;
const isUrl = (s: string): boolean => /^https?:\/\/\S+$/.test(s);
const TAG_HEAD = /^#([^\s#[\](){}<>"'`,.!?;:、。！？「」『』]+)/u;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function trimmedRange(s: string, start: number): { text: string; from: number; to: number } {
  const lead = s.length - s.trimStart().length;
  const text = s.trim();
  return { text, from: start + lead, to: start + lead + text.length };
}

/** 1 行分（ブロック記号を除いた部分）のインライン要素を抽出する */
export function tokenizeInline(text: string, offset = 0, depth = 0): InlineToken[] {
  const out: InlineToken[] = [];
  const n = text.length;
  let i = 0;

  const emphasis = (delim: string, type: InlineType, className?: string): boolean => {
    const start = i + delim.length;
    if (start >= n || text[start] === ' ') return false;
    let end = text.indexOf(delim, start + 1);
    while (end > 0 && text[end - 1] === ' ') end = text.indexOf(delim, end + 1);
    if (end < 0) return false;
    if (delim === '_' && /\w/.test(text[end + 1] ?? '')) return false;
    const from = offset + i;
    const to = offset + end + delim.length;
    out.push({ type, from, to, marks: [[from, from + delim.length], [to - delim.length, to]], className });
    if (depth < 3) out.push(...tokenizeInline(text.slice(start, end), offset + start, depth + 1));
    i = end + delim.length;
    return true;
  };

  while (i < n) {
    const c = text[i];
    const prev = i > 0 ? text[i - 1] : '';

    if (c === '\\' && i + 1 < n) {
      i += 2;
      continue;
    }

    if (c === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        const from = offset + i;
        const to = offset + end + 1;
        out.push({ type: 'code', from, to, marks: [[from, from + 1], [to - 1, to]] });
        i = end + 1;
        continue;
      }
    }

    // ![[embed]] / ![[image.png]]
    if (c === '!' && text.startsWith('![[', i)) {
      const end = text.indexOf(']]', i + 3);
      const inner = end > i + 3 ? text.slice(i + 3, end) : '';
      if (inner && !/[[\]]/.test(inner)) {
        const from = offset + i;
        const to = offset + end + 2;
        const page = inner.split('|')[0].split(/[#^]/)[0];
        const r = trimmedRange(page, from + 3);
        if (isImagePath(r.text)) {
          out.push({ type: 'image', from, to, marks: [[from, from + 3], [to - 2, to]], src: r.text });
        } else {
          out.push({ type: 'embed', from, to, marks: [[from, from + 3], [to - 2, to]], target: r.text || undefined, targetFrom: r.from, targetTo: r.to });
        }
        i = end + 2;
        continue;
      }
    }

    // ![alt](src)
    if (c === '!' && text[i + 1] === '[') {
      const close = text.indexOf(']', i + 2);
      if (close > 0 && text[close + 1] === '(') {
        const pe = text.indexOf(')', close + 2);
        if (pe > 0) {
          const src = text.slice(close + 2, pe).trim().split(/\s+/)[0] ?? '';
          const from = offset + i;
          const to = offset + pe + 1;
          out.push({ type: 'image', from, to, marks: [[from, to]], src: decodeSafe(src) });
          i = pe + 1;
          continue;
        }
      }
    }

    // [[wikilink]] / [[target|alias]] / [[target#heading]]
    if (text.startsWith('[[', i)) {
      const end = text.indexOf(']]', i + 2);
      const inner = end > i + 2 ? text.slice(i + 2, end) : '';
      if (inner && !/[[\]]/.test(inner)) {
        const from = offset + i;
        const to = offset + end + 2;
        const pipe = inner.indexOf('|');
        const targetPart = pipe >= 0 ? inner.slice(0, pipe) : inner;
        const page = targetPart.split(/[#^]/)[0];
        const r = trimmedRange(page, from + 2);
        const marks: Array<[number, number]> = [[from, from + 2]];
        if (pipe >= 0) marks.push([from + 2, from + 3 + pipe]);
        marks.push([to - 2, to]);
        out.push({ type: 'wikilink', from, to, marks, target: r.text || undefined, targetFrom: r.from, targetTo: r.to });
        i = end + 2;
        continue;
      }
    }

    if (c === '[') {
      let close = -1;
      for (let j = i + 1; j < n; j++) {
        if (text[j] === '[') break;
        if (text[j] === ']') {
          close = j;
          break;
        }
      }
      if (close > i + 1) {
        const inner = text.slice(i + 1, close);
        const from = offset + i;

        // [text](url)
        if (text[close + 1] === '(') {
          const pe = text.indexOf(')', close + 2);
          if (pe > 0) {
            const to = offset + pe + 1;
            const urlStart = close + 2;
            const rawUrl = text.slice(urlStart, pe);
            const r = trimmedRange(rawUrl, offset + urlStart);
            const marks: Array<[number, number]> = [[from, from + 1], [offset + close, to]];
            if (SCHEME.test(r.text)) {
              out.push({ type: 'mdlink', from, to, marks, href: r.text });
            } else {
              const pathPart = r.text.split('#')[0];
              const decoded = decodeSafe(pathPart);
              const base = decoded.slice(decoded.lastIndexOf('/') + 1).replace(/\.md$/i, '');
              out.push({
                type: 'mdlink',
                from,
                to,
                marks,
                target: base || undefined,
                targetFrom: r.from,
                targetTo: r.from + pathPart.length,
              });
            }
            if (depth < 3) out.push(...tokenizeInline(inner, offset + i + 1, depth + 1));
            i = pe + 1;
            continue;
          }
        }

        const to = offset + close + 1;

        // チェックボックス風の [ ] [x] はリンクにしない
        if (/^[ xX]$/.test(inner)) {
          i = close + 1;
          continue;
        }

        // Scrapbox 装飾 [* 太字] [** 大見出し] [/ 斜体] [- 打消し] [_ 下線]
        const deco = /^([*/\-_]+)\s+/.exec(inner);
        if (deco) {
          const chars = deco[1];
          const stars = (chars.match(/\*/g) ?? []).length;
          const cls: string[] = [];
          if (stars > 0) cls.push('sb-bold', `sb-size${Math.min(stars, 5)}`);
          if (chars.includes('/')) cls.push('sb-italic');
          if (chars.includes('-')) cls.push('sb-strike');
          if (chars.includes('_')) cls.push('sb-underline');
          const bodyStart = i + 1 + deco[0].length;
          out.push({ type: 'deco', from, to, marks: [[from, offset + bodyStart], [to - 1, to]], className: cls.join(' ') });
          if (depth < 3) out.push(...tokenizeInline(text.slice(bodyStart, close), offset + bodyStart, depth + 1));
          i = close + 1;
          continue;
        }

        const trimmed = inner.trim();
        const words = trimmed.split(/\s+/);

        // [https://...] / [https://... ラベル] / [ラベル https://...]
        if (isUrl(trimmed)) {
          if (isImagePath(trimmed)) {
            out.push({ type: 'image', from, to, marks: [[from, from + 1], [to - 1, to]], src: trimmed });
          } else {
            out.push({ type: 'url', from, to, marks: [[from, from + 1], [to - 1, to]], href: trimmed });
          }
          i = close + 1;
          continue;
        }
        if (words.length > 1 && isUrl(words[0])) {
          const urlEnd = inner.indexOf(words[0]) + words[0].length;
          const labelStart = urlEnd + (inner.slice(urlEnd).length - inner.slice(urlEnd).trimStart().length);
          out.push({ type: 'url', from, to, marks: [[from, from + 1 + labelStart], [to - 1, to]], href: words[0] });
          i = close + 1;
          continue;
        }
        const last = words[words.length - 1];
        if (words.length > 1 && isUrl(last)) {
          const urlStart = inner.lastIndexOf(last);
          const labelEnd = inner.slice(0, urlStart).trimEnd().length;
          out.push({ type: 'url', from, to, marks: [[from, from + 1], [from + 1 + labelEnd, to]], href: last });
          i = close + 1;
          continue;
        }

        // [ページ] / [アイコン.icon]
        const icon = /\.icon(\*\d+)?$/.exec(inner);
        const pageText = icon ? inner.slice(0, icon.index) : inner;
        const r = trimmedRange(pageText, from + 1);
        if (r.text) {
          const marks: Array<[number, number]> = icon
            ? [[from, from + 1], [r.to, to]]
            : [[from, from + 1], [to - 1, to]];
          out.push({
            type: 'bracketlink',
            from,
            to,
            marks,
            target: r.text,
            targetFrom: r.from,
            targetTo: r.to,
            className: icon ? 'icon' : undefined,
          });
        }
        i = close + 1;
        continue;
      }
    }

    // #tag（行頭または空白の直後、数字のみは除外）
    if (c === '#' && (i === 0 || /\s/.test(prev))) {
      const m = TAG_HEAD.exec(text.slice(i));
      if (m && /\D/.test(m[1])) {
        const from = offset + i;
        const to = from + m[0].length;
        out.push({ type: 'tag', from, to, marks: [], target: m[1], targetFrom: from + 1, targetTo: to });
        i += m[0].length;
        continue;
      }
    }

    // 裸の URL
    if (c === 'h' && (i === 0 || /[\s(（]/.test(prev))) {
      const m = URL_HEAD.exec(text.slice(i));
      if (m) {
        const url = m[0].replace(/[.,;:!?)）]+$/, '');
        const from = offset + i;
        out.push({ type: 'url', from, to: from + url.length, marks: [], href: url });
        i += url.length;
        continue;
      }
    }

    if (text.startsWith('**', i) && emphasis('**', 'bold')) continue;
    if (text.startsWith('__', i) && !/\w/.test(prev) && emphasis('__', 'bold')) continue;
    if (text.startsWith('~~', i) && emphasis('~~', 'strike')) continue;
    if (text.startsWith('==', i) && emphasis('==', 'highlight')) continue;
    if (c === '*' && text[i + 1] !== '*' && emphasis('*', 'italic')) continue;
    if (c === '_' && text[i + 1] !== '_' && !/\w/.test(prev) && emphasis('_', 'italic')) continue;

    i++;
  }
  return out;
}

export type LineKind =
  | 'blank'
  | 'para'
  | 'heading'
  | 'list'
  | 'indent'
  | 'quote'
  | 'hr'
  | 'fence'
  | 'code'
  | 'codeTitle'
  | 'frontmatter';

export interface LineInfo {
  kind: LineKind;
  /** 見出しレベル、または箇条書きの深さ */
  level: number;
  /** ブロック記号の文字数（インライン要素はここから始まる） */
  prefixLen: number;
  /** 番号付きリストの記号 */
  ordered?: string;
  /** チェックボックスの状態 */
  checked?: boolean;
}

export const LIST_RE = /^([ \t]*)([-*+]|\d+[.)])[ \t]+(\[([ xX])\][ \t]+)?/;
const HEADING_RE = /^(#{1,6})[ \t]+/;
const HR_RE = /^ {0,3}([-*_])([ \t]*\1){2,}[ \t]*$/;
const FENCE_RE = /^\s*(```+|~~~+)/;
const CODE_TITLE_RE = /^([ \t]*)code:(\S+)\s*$/;

export function indentDepth(ws: string): number {
  let tabs = 0;
  let spaces = 0;
  for (const ch of ws) {
    if (ch === '\t') tabs++;
    else spaces++;
  }
  return tabs + Math.ceil(spaces / 2);
}

export function hasInline(info: LineInfo): boolean {
  return info.kind === 'para' || info.kind === 'heading' || info.kind === 'list' || info.kind === 'indent' || info.kind === 'quote';
}

/** 行ごとのブロック構造（コードブロック・フロントマター・箇条書き等）を判定する */
export function analyzeLines(lines: readonly string[]): LineInfo[] {
  const out: LineInfo[] = [];
  let frontEnd = -1;
  if (lines.length > 1 && lines[0].trim() === '---') {
    for (let k = 1; k < lines.length; k++) {
      if (/^(---|\.\.\.)\s*$/.test(lines[k])) {
        frontEnd = k;
        break;
      }
    }
  }
  let fence: string | null = null;
  let codeIndent = -1;

  for (let idx = 0; idx < lines.length; idx++) {
    const text = lines[idx];
    if (idx <= frontEnd) {
      out.push({ kind: 'frontmatter', level: 0, prefixLen: 0 });
      continue;
    }
    if (fence) {
      if (text.trimStart().startsWith(fence)) fence = null;
      out.push({ kind: fence ? 'code' : 'fence', level: 0, prefixLen: 0 });
      continue;
    }
    const fm = FENCE_RE.exec(text);
    if (fm) {
      fence = fm[1];
      out.push({ kind: 'fence', level: 0, prefixLen: 0 });
      continue;
    }
    const ws = /^[ \t]*/.exec(text)![0];
    if (codeIndent >= 0) {
      if (ws.length > codeIndent && text.trim() !== '') {
        out.push({ kind: 'code', level: 0, prefixLen: 0 });
        continue;
      }
      codeIndent = -1;
    }
    const ct = CODE_TITLE_RE.exec(text);
    if (ct) {
      codeIndent = ct[1].length;
      out.push({ kind: 'codeTitle', level: indentDepth(ct[1]), prefixLen: ct[1].length });
      continue;
    }
    if (text.trim() === '') {
      out.push({ kind: 'blank', level: 0, prefixLen: 0 });
      continue;
    }
    const h = HEADING_RE.exec(text);
    if (h) {
      out.push({ kind: 'heading', level: h[1].length, prefixLen: h[0].length });
      continue;
    }
    if (HR_RE.test(text)) {
      out.push({ kind: 'hr', level: 0, prefixLen: 0 });
      continue;
    }
    const q = /^>[ \t]?/.exec(text);
    if (q) {
      out.push({ kind: 'quote', level: 0, prefixLen: q[0].length });
      continue;
    }
    const l = LIST_RE.exec(text);
    if (l) {
      const ordered = /^\d/.test(l[2]) ? l[2] : undefined;
      out.push({
        kind: 'list',
        level: indentDepth(l[1]),
        prefixLen: l[0].length,
        ordered,
        checked: l[3] ? l[4] !== ' ' : undefined,
      });
      continue;
    }
    if (ws.length > 0) {
      out.push({ kind: 'indent', level: indentDepth(ws), prefixLen: ws.length });
      continue;
    }
    out.push({ kind: 'para', level: 0, prefixLen: 0 });
  }
  return out;
}

const LINK_TYPES: Partial<Record<InlineType, true>> = { wikilink: true, bracketlink: true, tag: true, mdlink: true, embed: true };

export interface LinkOccurrence {
  target: string;
  tag: boolean;
  line: number;
}

/** 行の種類を見て、インライン記法を解釈する行のトークンを順に返す */
function* contentTokens(content: string): Generator<[InlineToken, number]> {
  const lines = content.split('\n');
  const infos = analyzeLines(lines);
  for (let idx = 0; idx < lines.length; idx++) {
    if (!hasInline(infos[idx])) continue;
    for (const t of tokenizeInline(lines[idx].slice(infos[idx].prefixLen), infos[idx].prefixLen)) yield [t, idx];
  }
}

export function extractLinks(content: string): LinkOccurrence[] {
  const out: LinkOccurrence[] = [];
  for (const [t, line] of contentTokens(content)) {
    if (t.target && LINK_TYPES[t.type]) out.push({ target: t.target, tag: t.type === 'tag', line });
  }
  return out;
}

/** 画像の参照（`![[画像.png]]`・`![](画像.png)`・`[画像.png]` など。コードブロック内は除く） */
export function extractImages(content: string): string[] {
  const out: string[] = [];
  for (const [t] of contentTokens(content)) if (t.type === 'image' && t.src) out.push(t.src);
  return out;
}

/** 装飾記号を取り除いた表示用テキスト */
export function plainLine(text: string, info: LineInfo): string {
  if (!hasInline(info)) return info.kind === 'code' || info.kind === 'para' ? text : '';
  const body = text.slice(info.prefixLen);
  const hidden: Array<[number, number]> = [];
  for (const t of tokenizeInline(body)) {
    if (t.type === 'image') hidden.push([t.from, t.to]);
    else hidden.push(...t.marks);
  }
  hidden.sort((a, b) => a[0] - b[0]);
  let out = '';
  let pos = 0;
  for (const [a, b] of hidden) {
    if (a > pos) out += body.slice(pos, a);
    pos = Math.max(pos, b);
  }
  out += body.slice(pos);
  return out.trim();
}

export interface PageSummary {
  lines: string[];
  image?: string;
}

/** カード表示用の要約（先頭の本文行と最初の画像） */
export function summarize(content: string, maxLines = 6): PageSummary {
  const lines = content.split('\n');
  const infos = analyzeLines(lines);
  const out: string[] = [];
  let image: string | undefined;
  for (let idx = 0; idx < lines.length && (out.length < maxLines || !image); idx++) {
    const info = infos[idx];
    if (!hasInline(info)) continue;
    if (!image) {
      for (const t of tokenizeInline(lines[idx].slice(info.prefixLen))) {
        if (t.type === 'image' && t.src) {
          image = t.src;
          break;
        }
      }
    }
    if (out.length < maxLines) {
      const p = plainLine(lines[idx], info);
      if (p) out.push(p);
    }
  }
  return { lines: out, image };
}

/** oldTitle へのリンクをすべて newTitle に書き換える（記法は保つ） */
export function renameInContent(content: string, oldTitle: string, newTitle: string): string {
  const oldKey = titleKey(oldTitle);
  const lines = content.split('\n');
  const infos = analyzeLines(lines);
  let changed = false;
  const result = lines.map((line, idx) => {
    const info = infos[idx];
    if (!hasInline(info)) return line;
    const edits = tokenizeInline(line.slice(info.prefixLen), info.prefixLen)
      .filter((t) => t.target && LINK_TYPES[t.type] && t.targetFrom !== undefined && titleKey(t.target) === oldKey)
      .sort((a, b) => b.targetFrom! - a.targetFrom!);
    if (edits.length === 0) return line;
    changed = true;
    let s = line;
    for (const t of edits) {
      const original = s.slice(t.targetFrom!, t.targetTo!);
      let replacement = newTitle;
      if (t.type === 'tag') replacement = tagText(newTitle);
      if (t.type === 'mdlink') replacement = encodeURI(newTitle) + (/\.md$/i.test(original) ? '.md' : '');
      s = s.slice(0, t.targetFrom!) + replacement + s.slice(t.targetTo!);
    }
    return s;
  });
  return changed ? result.join('\n') : content;
}

export interface Heading {
  line: number;
  level: number;
  text: string;
}

export function headings(content: string): Heading[] {
  const lines = content.split('\n');
  const out: Heading[] = [];
  analyzeLines(lines).forEach((info, idx) => {
    if (info.kind === 'heading') out.push({ line: idx, level: info.level, text: plainLine(lines[idx], info) });
    if (info.kind === 'para' || info.kind === 'indent') {
      // Scrapbox の [** 見出し] 行もアウトラインに含める
      const t = tokenizeInline(lines[idx].slice(info.prefixLen), info.prefixLen);
      const d = t[0];
      if (d && d.type === 'deco' && d.from === info.prefixLen && d.to === lines[idx].length && /sb-size[2-5]/.test(d.className ?? '')) {
        const size = Number(/sb-size(\d)/.exec(d.className!)![1]);
        out.push({ line: idx, level: Math.max(1, 6 - size), text: plainLine(lines[idx], info) });
      }
    }
  });
  return out;
}
