import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { PreviewContext } from './livePreview';

const embeds = (ctx: PreviewContext, files: FileList | undefined, keepNames: boolean): string | null => {
  const names = [...(files ?? [])]
    .filter((f) => f.type.startsWith('image/'))
    .map((f) => ctx.saveImage(f, keepNames ? f.name : undefined))
    .filter((n) => n !== null);
  return names.length ? names.map((n) => `![[${n}]]`).join('\n') : null;
};

/** ファイル選択（スマホのツールバー）で選んだ画像をカーソル位置に埋め込む */
export function insertImages(view: EditorView, ctx: PreviewContext, files: FileList): void {
  const text = embeds(ctx, files, true);
  if (text) view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: 'input' });
}

/** 画像の貼り付け（Ctrl+V）とドロップ: 保管庫に保存して `![[ファイル名]]` を挿入する */
export function imagePaste(ctx: PreviewContext): Extension {
  return EditorView.domEventHandlers({
    paste(event, view) {
      // Word・Excel などは文字と一緒に画像も載せるので、文字があるときは文字の貼り付けを優先する
      if (event.clipboardData?.getData('text/plain')) return false;
      const text = embeds(ctx, event.clipboardData?.files, false);
      if (!text) return false;
      view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: 'input.paste' });
      return true;
    },
    drop(event, view) {
      const text = embeds(ctx, event.dataTransfer?.files, true);
      if (!text) return false;
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? view.state.selection.main.head;
      view.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length }, scrollIntoView: true, userEvent: 'input.drop' });
      view.focus();
      return true;
    },
  });
}
