import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { LIST_RE } from '../core/parser';
import { lineInfos } from './livePreview';

/**
 * Enter: 箇条書き・チェックボックス・字下げを次の行に引き継ぐ。
 * 中身が空の箇条書き行で Enter を押すと記号を消す（Obsidian と同じ）。
 */
export function continueList(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  if (!sel.empty || state.selection.ranges.length > 1) return false;
  const line = state.doc.lineAt(sel.head);
  const kind = lineInfos(state.doc)[line.number - 1]?.kind;
  if (kind === 'code' || kind === 'fence' || kind === 'frontmatter') return false;

  const m = LIST_RE.exec(line.text);
  if (m) {
    if (sel.head < line.from + m[0].length) return false;
    if (line.text.slice(m[0].length).trim() === '' && sel.head === line.to) {
      view.dispatch({ changes: { from: line.from, to: line.to, insert: m[1] }, selection: { anchor: line.from + m[1].length } });
      return true;
    }
    const num = /^(\d+)([.)])$/.exec(m[2]);
    const bullet = num ? `${Number(num[1]) + 1}${num[2]}` : m[2];
    const insert = `\n${m[1]}${bullet} ${m[3] ? '[ ] ' : ''}`;
    view.dispatch(state.update({ changes: { from: sel.head, to: sel.head, insert }, selection: EditorSelection.cursor(sel.head + insert.length), scrollIntoView: true, userEvent: 'input' }));
    return true;
  }

  const ws = /^[ \t]+/.exec(line.text)?.[0];
  if (ws && sel.head >= line.from + ws.length) {
    const insert = `\n${ws}`;
    view.dispatch(state.update({ changes: { from: sel.head, to: sel.head, insert }, selection: EditorSelection.cursor(sel.head + insert.length), scrollIntoView: true, userEvent: 'input' }));
    return true;
  }
  return false;
}

/**
 * F1: 選択範囲を [ ] で囲んでリンクにする。囲んだ後も中身を選択したままにする。
 * ブラウザのヘルプは App 側で F1 ごと止めている。
 */
export function wrapWithBrackets(view: EditorView): boolean {
  const { state } = view;
  if (state.selection.ranges.every((r) => r.empty)) return false;
  view.dispatch(
    state.update(
      state.changeByRange((range) => {
        if (range.empty) return { range };
        return {
          changes: [
            { from: range.from, insert: '[' },
            { from: range.to, insert: ']' },
          ],
          range: EditorSelection.range(range.anchor + 1, range.head + 1),
        };
      }),
      { scrollIntoView: true, userEvent: 'input' },
    ),
  );
  return true;
}
