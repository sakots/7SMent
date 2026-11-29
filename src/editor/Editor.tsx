import { autocompletion, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, indentWithTab, redo, undo } from '@codemirror/commands';
import { indentUnit } from '@codemirror/language';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { EditorState, Transaction } from '@codemirror/state';
import { EditorView, drawSelection, dropCursor, keymap, placeholder } from '@codemirror/view';
import { type SyntheticEvent, useEffect, useMemo, useRef, useState } from 'react';
import { titleKey } from '../core/title';
import { linkCompletion } from './completion';
import { imagePaste, insertImages } from './imagePaste';
import { type PreviewContext, livePreview, refreshPreview } from './livePreview';
import { continueList, insertAround, toggleTask, wrapWithBrackets } from './outline';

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
  /** 他の端末・リネームによる変更の回数。増えたら入力中でも content に差し替える */
  external: number;
  ctx: PreviewContext;
  /** base: 内容が反映している external の値（古い内容への入力を見分けるため） */
  onChange(content: string, base: number): void;
}

/** タッチ操作の端末（スマホ・タブレット）。キーボードに無い操作をツールバーに出す */
const coarsePointer = window.matchMedia('(pointer: coarse)');

export function Editor({ title, content, version, external, ctx, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const titleRef = useRef(title);
  const externalRef = useRef(external);
  const [focused, setFocused] = useState(false);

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
          if (u.docChanged) onChangeRef.current(u.state.doc.toString(), externalRef.current);
          if (u.focusChanged) setFocused(u.view.hasFocus);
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

  // 外部（他の端末・他アプリ・リネームによるリンク書き換え）での変更を反映。
  // 差分だけを置き換えてカーソル位置を保つ。日本語の変換中は崩さないよう次の機会に回す
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const forced = external !== externalRef.current;
    const doc = view.state.doc.toString();
    if (doc === content) {
      externalRef.current = external;
    } else if (forced ? !view.composing : !view.hasFocus) {
      externalRef.current = external;
      let from = 0;
      while (from < doc.length && from < content.length && doc[from] === content[from]) from++;
      let end = 0;
      while (end < doc.length - from && end < content.length - from && doc[doc.length - 1 - end] === content[content.length - 1 - end]) end++;
      view.dispatch({
        changes: { from, to: doc.length - end, insert: content.slice(from, content.length - end) },
        annotations: Transaction.addToHistory.of(false),
      });
    }
    view.dispatch({ effects: refreshPreview.of(null) });
  }, [content, version, external]);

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

  // ボタンを押してもエディタのフォーカス（ソフトキーボード）を外さない
  const keepFocus = (e: SyntheticEvent) => e.preventDefault();
  const run = (command: (view: EditorView) => boolean) => () => {
    const view = viewRef.current;
    if (view) command(view);
  };
  const pickImages = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.onchange = () => {
      const view = viewRef.current;
      if (view && input.files) insertImages(view, stableCtx, input.files);
    };
    input.click();
  };
  const tools: Array<[label: string, tip: string, action: () => void]> = [
    ['⇤', 'インデントを浅く', run(indentLess)],
    ['⇥', 'インデントを深く', run(indentMore)],
    ['[ ]', 'リンク（選択範囲を [ ] で囲む）', run((v) => wrapWithBrackets(v) || insertAround(v, '[', ']'))],
    ['[[ ]]', 'リンク（Obsidian 形式）', run((v) => insertAround(v, '[[', ']]'))],
    ['#', 'タグ', run((v) => insertAround(v, '#', ''))],
    ['☑', 'チェックボックス', run(toggleTask)],
    ['🖼', '画像を挿入', pickImages],
    ['↶', '元に戻す', run(undo)],
    ['↷', 'やり直す', run(redo)],
    ['⌄', 'キーボードを閉じる', () => viewRef.current?.contentDOM.blur()],
  ];

  return (
    <>
      <div className="editor" ref={host} />
      {focused && coarsePointer.matches && (
        <div className="editor-toolbar" onPointerDown={keepFocus} onMouseDown={keepFocus}>
          {tools.map(([label, tip, action]) => (
            <button key={tip} title={tip} aria-label={tip} onClick={action}>
              {label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
