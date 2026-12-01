// 初回起動時にブラウザ内保管庫へ入れるガイドページ

export const WELCOME_PAGES: Array<{ title: string; content: string }> = [
  {
    title: '7SMentへようこそ',
    content: `7SMent は [[Obsidian記法]] と [Scrapbox記法] をそのまま混ぜて書けるノートアプリです。 #チュートリアル

## できること
- Markdown ファイルとして保存（ローカルフォルダを開けば Obsidian の保管庫をそのまま編集）
- [[リンク]] と [リンク] のどちらでもページがつながる
- 存在しないページへのリンクは色が変わり、クリックすると新しいページになります → [まだ無いページ]
- 右側のパネル: リンク元・リンク先・アウトライン・ローカルグラフ
- ページ下部: Scrapbox 風の関連ページ（2-hop リンク）カード

## 操作
- Shift+F1 … ヘルプ（ショートカット・記法の一覧）
- F2 … 開いているページの名前を変える
- Ctrl+O … ページを開く / 作成
- Ctrl+P … コマンドパレット
- Ctrl+G … グラフビュー
- Alt+N … 新規ページ
- Ctrl+クリック … 新しいタブで開く
- Tab / Shift+Tab … インデント（箇条書きの階層）
- 文字を選択して F1 … [ ] で囲んでリンクにする
- Alt+↑ / Alt+↓ … 行の入れ替え

- [ ] チェックボックスはクリックで切り替え
- [x] Obsidian 形式のタスク
`,
  },
  {
    title: 'Obsidian記法',
    content: `#チュートリアル

# 見出し
**太字** *斜体* ~~打消し~~ ==ハイライト== \`コード\`

- [[7SMentへようこそ]] のような wikilink
- [[Scrapbox記法|別名つきリンク]]
- [Markdown リンク](https://obsidian.md)
	- タブで字下げした入れ子リスト

> 引用ブロック

\`\`\`ts
const fusion = 'Obsidian + Scrapbox';
\`\`\`
`,
  },
  {
    title: 'Scrapbox記法',
    content: `#チュートリアル

[** 大きな見出し]
[* 太字] [/ 斜体] [- 打消し]
[7SMentへようこそ] へのリンク、#タグ もリンクの一種です

 行頭の空白（またはタブ）だけで箇条書きになります
  さらに深く
[https://scrapbox.io Scrapbox]

code:example.js
 console.log('Scrapbox のコードブロック');
`,
  },
];
