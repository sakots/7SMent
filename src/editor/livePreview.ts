// ライブプレビュー: カーソルのある行だけ記法をそのまま見せ、他の行は装飾して表示する。
// （Scrapbox の行単位編集と Obsidian の Live Preview の共通部分）

import { type EditorState, type Range, StateEffect, type Text } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view';
import { LIST_RE, analyzeLines, hasInline, tokenizeInline, type LineInfo } from '../core/parser';

export interface PreviewContext {
  exists(title: string): boolean;
  navigate(title: string, newTab: boolean): void;
  openUrl(url: string): void;
  assetUrl(ref: string): string | undefined;
  /** 画像を保管庫に保存し、埋め込みに使うファイル名を返す（imagePaste が使う） */
  saveImage(data: Blob, fileName?: string): string | null;
  titles(): string[];
}

/** ページの有無や画像の読み込み状態が変わったときに再描画させる */
export const refreshPreview = StateEffect.define<null>();

const lineCache = new WeakMap<Text, LineInfo[]>();

export function lineInfos(doc: Text): LineInfo[] {
  let infos = lineCache.get(doc);
  if (!infos) {
    infos = analyzeLines(doc.toJSON());
    lineCache.set(doc, infos);
  }
  return infos;
}

function activeLines(state: EditorState, focused: boolean): Set<number> {
  const set = new Set<number>();
  if (!focused) return set;
  for (const r of state.selection.ranges) {
    const a = state.doc.lineAt(r.from).number;
    const b = state.doc.lineAt(r.to).number;
    for (let n = a; n <= b; n++) set.add(n);
  }
  return set;
}

class BulletWidget extends WidgetType {
  constructor(
    readonly level: number,
    readonly ordered: string | undefined,
    readonly checked: boolean | undefined,
  ) {
    super();
  }

  eq(other: BulletWidget): boolean {
    return other.level === this.level && other.ordered === this.ordered && other.checked === this.checked;
  }

  toDOM(view: EditorView): HTMLElement {
    const span = document.createElement('span');
    span.className = 'cm-md-bullet';
    span.style.paddingLeft = `${this.level * 1.5}em`;
    if (this.checked !== undefined) {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'cm-md-checkbox';
      box.checked = this.checked;
      box.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const line = view.state.doc.lineAt(view.posAtDOM(span));
        const m = LIST_RE.exec(line.text);
        if (!m?.[3]) return;
        const pos = line.from + m[0].indexOf('[', m[1].length + m[2].length) + 1;
        view.dispatch({ changes: { from: pos, to: pos + 1, insert: this.checked ? ' ' : 'x' } });
      });
      span.append(box);
    } else if (this.ordered) {
      const mark = document.createElement('span');
      mark.className = 'cm-md-ordered';
      mark.textContent = this.ordered;
      span.append(mark);
    } else {
      const dot = document.createElement('span');
      dot.className = 'cm-md-dot';
      span.append(dot);
    }
    return span;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly url: string | undefined,
  ) {
    super();
  }

  eq(other: ImageWidget): boolean {
    return other.src === this.src && other.url === this.url;
  }

  toDOM(): HTMLElement {
    if (!this.url) {
      const span = document.createElement('span');
      span.className = 'cm-md-image-missing';
      span.textContent = `🖼 ${this.src}`;
      return span;
    }
    const img = document.createElement('img');
    img.className = 'cm-md-image';
    img.src = this.url;
    img.alt = this.src;
    img.loading = 'lazy';
    return img;
  }
}

class HrWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const hr = document.createElement('span');
    hr.className = 'cm-md-hr';
    return hr;
  }
}

const EMPHASIS_CLASS: Record<string, string> = {
  bold: 'cm-md-bold',
  italic: 'cm-md-italic',
  strike: 'cm-md-strike',
  highlight: 'cm-md-highlight',
  code: 'cm-md-code',
};

const hidden = Decoration.replace({});
const marker = Decoration.mark({ class: 'cm-md-marker' });

function build(view: EditorView, ctx: PreviewContext): DecorationSet {
  const { state } = view;
  const infos = lineInfos(state.doc);
  const active = activeLines(state, view.hasFocus);
  const ranges: Range<Decoration>[] = [];

  for (const { from: vFrom, to: vTo } of view.visibleRanges) {
    for (let pos = vFrom; pos <= vTo; ) {
      const line = state.doc.lineAt(pos);
      pos = line.to + 1;
      const info = infos[line.number - 1];
      const raw = active.has(line.number);
      const lineClass = (cls: string) => ranges.push(Decoration.line({ class: cls }).range(line.from));
      const prefix = (deco: Decoration | null) => {
        if (info.prefixLen === 0) return;
        if (raw) ranges.push(marker.range(line.from, line.from + info.prefixLen));
        else if (deco) ranges.push(deco.range(line.from, line.from + info.prefixLen));
      };

      switch (info.kind) {
        case 'frontmatter':
          lineClass('cm-md-frontmatter');
          continue;
        case 'fence':
          lineClass('cm-md-fence');
          continue;
        case 'code':
          lineClass('cm-md-codeblock');
          continue;
        case 'codeTitle':
          lineClass('cm-md-codetitle');
          continue;
        case 'blank':
          continue;
        case 'hr':
          if (!raw) ranges.push(Decoration.replace({ widget: new HrWidget() }).range(line.from, line.to));
          continue;
        case 'heading':
          lineClass(`cm-md-h${info.level}`);
          prefix(hidden);
          break;
        case 'quote':
          lineClass('cm-md-quote');
          prefix(hidden);
          break;
        case 'list':
          if (info.checked) lineClass('cm-md-done');
          prefix(Decoration.replace({ widget: new BulletWidget(info.level, info.ordered, info.checked) }));
          break;
        case 'indent':
          if (!raw) ranges.push(Decoration.replace({ widget: new BulletWidget(info.level - 1, undefined, undefined) }).range(line.from, line.from + info.prefixLen));
          break;
        case 'para':
          break;
      }
      if (!hasInline(info)) continue;

      for (const t of tokenizeInline(line.text.slice(info.prefixLen), info.prefixLen)) {
        const from = line.from + t.from;
        const to = line.from + t.to;
        if (from >= to) continue;

        if (t.type === 'image' && t.src) {
          if (raw) ranges.push(Decoration.mark({ class: 'cm-md-link' }).range(from, to));
          else ranges.push(Decoration.replace({ widget: new ImageWidget(t.src, ctx.assetUrl(t.src)) }).range(from, to));
          continue;
        }

        const emphasis = t.type === 'deco' ? t.className : EMPHASIS_CLASS[t.type];
        if (emphasis) {
          ranges.push(Decoration.mark({ class: emphasis }).range(from, to));
        } else {
          const attributes: Record<string, string> = {};
          let cls = t.type === 'tag' ? 'cm-md-tag' : 'cm-md-link';
          if (t.href) {
            attributes['data-href'] = t.href;
            cls = 'cm-md-url';
          } else if (t.target) {
            attributes['data-target'] = t.target;
            if (!ctx.exists(t.target)) cls += ' cm-md-empty';
          }
          if (t.type === 'embed') cls += ' cm-md-embed';
          if (t.className === 'icon') cls += ' cm-md-icon';
          ranges.push(Decoration.mark({ class: cls, attributes }).range(from, to));
        }
        for (const [a, b] of t.marks) {
          if (a < b) ranges.push((raw ? marker : hidden).range(line.from + a, line.from + b));
        }
      }
    }
  }
  return Decoration.set(ranges, true);
}

export function livePreview(ctx: PreviewContext) {
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = build(view, ctx);
      }

      update(u: ViewUpdate) {
        if (
          u.docChanged ||
          u.selectionSet ||
          u.viewportChanged ||
          u.focusChanged ||
          u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshPreview)))
        ) {
          this.decorations = build(u.view, ctx);
        }
      }
    },
    { decorations: (v) => v.decorations },
  );

  const clicks = EditorView.domEventHandlers({
    mousedown(e, view) {
      if (e.button !== 0 && e.button !== 1) return false;
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-target],[data-href]');
      if (!el) return false;
      const lineNo = view.state.doc.lineAt(view.posAtDOM(el)).number;
      const newTab = e.ctrlKey || e.metaKey || e.button === 1;
      // カーソル行のリンクは編集を優先（Ctrl/Cmd+クリックで移動）
      if (activeLines(view.state, view.hasFocus).has(lineNo) && !newTab) return false;
      e.preventDefault();
      if (el.dataset.href) ctx.openUrl(el.dataset.href);
      else ctx.navigate(el.dataset.target!, newTab);
      return true;
    },
  });

  return [plugin, clicks];
}
