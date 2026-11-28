import { autocompletion, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { indentUnit } from '@codemirror/language';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { EditorState } from '@codemirror/state';
import { EditorView, drawSelection, dropCursor, keymap, placeholder } from '@codemirror/view';
import { useEffect, useMemo, useRef } from 'react';
import { titleKey } from '../core/title';
import { linkCompletion } from './completion';
import { imagePaste } from './imagePaste';
import { type PreviewContext, livePreview, refreshPreview } from './livePreview';
import { continueList, wrapWithBrackets } from './outline';

/** 他のコンポーネントから編集位置を指定するためのイベント */
export const REVEAL_EVENT = '7sment:reveal';
export const FOCUS_EVENT = '7sment:focus-editor';

export interface RevealDetail {
  title: string;
  line?: number;
}

interface Props {
  title: string;
  content: string;
  /** ページ有無・画像読み込みの変化を伝えるためのバージョン */
  version: number;
  ctx: PreviewContext;
  onChange(content: string): void;
}

export function Editor({ title, content, version, ctx, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const titleRef = useRef(title);

  const stableCtx = useMemo<PreviewContext>(
    () => ({
      exists: (t) => ctxRef.current.exists(t),
      navigate: (t, n) => ctxRef.current.navigate(t, n),
      openUrl: (u) => ctxRef.current.openUrl(u),
      assetUrl: (r) => ctxRef.current.assetUrl(r),
      saveImage: (d, n) => ctxRef.current.saveImage(d, n),
      titles: () => ctxRef.current.titles(),
    }),
    [],
  );

  const createState = (doc: string) =>
    EditorState.create({
      doc,
      extensions: [
        history(),
        drawSelection(),
        dropCursor(),
        EditorView.lineWrapping,
        indentUnit.of('\t'),
        EditorState.tabSize.of(4),
        // Ctrl（macOS は Cmd）+ クリック / ドラッグで選択範囲を追加できるようにする
        EditorState.allowMultipleSelections.of(true),
        EditorState.languageData.of(() => [{ closeBrackets: { brackets: ['(', '[', '{', '`'] } }]),
        closeBrackets(),
        autocompletion({ override: [linkCompletion(stableCtx.titles)], icons: false }),
        search({ top: true }),
        highlightSelectionMatches(),
        keymap.of([{ key: 'Enter', run: continueList }, { key: 'F1', run: wrapWithBrackets }, indentWithTab, ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        livePreview(stableCtx),
        imagePaste(stableCtx),
        placeholder('ここに書く…  [[リンク]]・[リンク]・#タグ'),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) onChangeRef.current(u.state.doc.toString());
        }),
      ],
    });

  useEffect(() => {
    const view = new EditorView({ parent: host.current!, state: createState(content) });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // エディタはマウント時に 1 度だけ作る
  }, []);

  // 別ページに切り替えたら状態（Undo 履歴含む）を作り直す
  useEffect(() => {
    const view = viewRef.current;
    if (!view || titleKey(titleRef.current) === titleKey(title)) return;
    titleRef.current = title;
    view.setState(createState(content));
  }, [title]);

  // 外部（他アプリ・リネームによるリンク書き換え）での変更を反映
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const doc = view.state.doc.toString();
    if (doc !== content && !view.hasFocus) {
      view.dispatch({ changes: { from: 0, to: doc.length, insert: content } });
    }
    view.dispatch({ effects: refreshPreview.of(null) });
  }, [content, version]);

  useEffect(() => {
    const onReveal = (e: Event) => {
      const view = viewRef.current;
      const detail = (e as CustomEvent<RevealDetail>).detail;
      if (!view || titleKey(detail.title) !== titleKey(titleRef.current)) return;
      const lineNo = Math.min(Math.max(1, (detail.line ?? 0) + 1), view.state.doc.lines);
      const line = view.state.doc.line(lineNo);
      view.focus();
      view.dispatch({ selection: { anchor: detail.line === undefined ? view.state.doc.length : line.to }, scrollIntoView: true });
    };
    const onFocus = () => viewRef.current?.focus();
    window.addEventListener(REVEAL_EVENT, onReveal);
    window.addEventListener(FOCUS_EVENT, onFocus);
    return () => {
      window.removeEventListener(REVEAL_EVENT, onReveal);
      window.removeEventListener(FOCUS_EVENT, onFocus);
    };
  }, []);

  return <div className="editor" ref={host} />;
}
