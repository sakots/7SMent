import { useEffect, useRef } from 'react';

const SHORTCUTS: Array<[keys: string, action: string]> = [
  ['Shift+F1', 'このヘルプを表示 / 閉じる'],
  ['F2', '開いているページの名前を変える'],
  ['Ctrl+O', 'ページを開く / 作成'],
  ['Ctrl+P', 'コマンドパレット'],
  ['Ctrl+G', 'グラフビュー'],
  ['Ctrl+Shift+F', '全文検索'],
  ['Alt+N', '新規ページ'],
  ['Alt+D', '今日のノート'],
  ['Alt+T / Alt+W', '新しいタブ / タブを閉じる'],
  ['Alt+← / Alt+→', '戻る / 進む'],
  ['Ctrl+クリック / 中クリック', 'リンクを新しいタブで開く'],
  ['Ctrl+ドラッグ / Ctrl+クリック', '選択範囲・カーソルを追加（Esc で 1 つに戻す）'],
  ['Ctrl+D', '同じ文字列を次も選択に追加'],
  ['F1', '選択範囲を [ ] で囲んでリンクにする'],
  ['Tab / Shift+Tab', 'インデントを深く / 浅く'],
  ['Alt+↑ / Alt+↓', '行の入れ替え'],
  ['Enter', '箇条書き・チェックボックス・字下げを次の行に引き継ぐ'],
  ['Ctrl+F', 'ページ内検索'],
  ['Ctrl+V / ドラッグ＆ドロップ', '画像を保管庫に保存して埋め込む'],
];

const NOTATION: Array<[syntax: string, meaning: string]> = [
  ['[[ページ]] / [ページ]', 'ページへのリンク'],
  ['[[ページ|別名]]', '別名で表示するリンク'],
  ['#タグ', 'タグ（タグ名のページへのリンク）'],
  ['[https://... ラベル]', 'ラベル付き外部リンク'],
  ['**太字** / [* 太字]', '太字'],
  ['- [ ] タスク', 'チェックボックス'],
];

/** Shift+F1 で開くショートカット・記法の一覧 */
export function HelpModal({ onClose }: { onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="picker help"
        ref={ref}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
      >
        <h2>キーボードショートカット</h2>
        <table>
          <tbody>
            {SHORTCUTS.map(([keys, action]) => (
              <tr key={keys}>
                <td>
                  <kbd>{keys}</kbd>
                </td>
                <td>{action}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h2>主な記法</h2>
        <table>
          <tbody>
            {NOTATION.map(([syntax, meaning]) => (
              <tr key={syntax}>
                <td>
                  <code>{syntax}</code>
                </td>
                <td>{meaning}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="picker-hint muted">macOS では Ctrl の代わりに Cmd も使えます ・ Esc / Shift+F1: 閉じる</div>
      </div>
    </div>
  );
}
