# 7SMent

Obsidian と Scrapbox（Cosense）を融合させたノートアプリです。
Obsidian の「Markdown ファイルとして手元に残る保管庫・バックリンク・グラフ」と、
Scrapbox の「`[リンク]` だけで気軽につながるページ・カード一覧・2-hop リンク」を 1 つのアプリで使えます。

TypeScript + React + CodeMirror 6 で作られたアプリで、サーバーは不要です。ブラウザでも、デスクトップアプリ（Electron）としても、Android アプリ（Capacitor）としても使えます。
[Syncthing](https://syncthing.net/) で同じフォルダを同期すれば、PC からでもスマホからでも同じ保管庫を編集できます（[Syncthing で PC とスマホを同期する](#syncthing-で-pc-とスマホを同期する)）。

## インストール（Windows）

[リリースページ](https://github.com/tempuraneco/7SMent/releases/latest) から `7SMent-Setup-<バージョン>.exe` をダウンロードして実行します。

- コード署名をしていないため、初回の実行時に Windows SmartScreen の警告が出ます（「詳細情報」→「実行」で起動できます）。
- 新しいバージョンは、新しいインストーラをそのまま実行すれば上書きで更新できます。データ（`%APPDATA%\7SMent`）はそのまま残ります。
- 自動アップデートには対応していません。

## インストール（Android）

[リリースページ](https://github.com/tempuraneco/7SMent/releases/latest) から `7SMent-<バージョン>.apk` をスマホでダウンロードして開き、インストールします。

- 初回は「提供元不明のアプリ」のインストールを許可する必要があります。
- Android 7.0 以降に対応しています。
- 新しいバージョンは、新しい APK を上から入れれば更新できます。
- APK はデバッグ用の鍵で署名しています。署名の違う APK（自分でビルドしたものなど）に入れ替えるときは、一度アンインストールが必要です（フォルダ保管庫のデータはフォルダに残ります。アプリ内保管庫のデータは消えます）。

## ソースから起動

Node.js（LTS）が必要です。このリポジトリでは [mise](https://mise.jdx.dev/) で Node のバージョンを固定しています（`mise.toml`）。

```sh
mise install          # Node をインストール（mise を使う場合）
npm install
npm run dev           # http://localhost:5173 を開く
```

mise を使う場合、`npm` は `mise exec -- npm ...` で実行するか、シェルで mise を有効にしてから実行してください。

| コマンド | 内容 |
|---|---|
| `npm run dev` | 開発サーバーを起動 |
| `npm run build` | 型チェック後に `dist/` へ本番ビルド |
| `npm run preview` | ビルド結果をローカルで確認 |
| `npm run app` | デスクトップアプリ（Electron）として起動 |
| `npm run installer` | Windows 用インストーラを `release/` に作成 |
| `npm run typecheck` | 型チェックのみ |
| `npm test` | パーサ・リンク索引のテスト |

### デスクトップアプリとして起動

```sh
npm run app           # dist/ にビルドしてから Electron のウィンドウで開く
```

- 初回の起動時に Electron 本体（約 100MB）を自動でダウンロードします。
- 画面は `app://7sment/` として読み込むため、ブラウザ版（`localhost`）とは保管庫が別になります。ブラウザ版のページを移すには、ブラウザ版で「Scrapbox 書出」した JSON をデスクトップアプリで「Scrapbox 取込」するか、両方で同じローカルフォルダを開いてください。
- ブラウザ内保管庫・設定・開いていたタブは `%APPDATA%\7SMent`（macOS: `~/Library/Application Support/7SMent`、Linux: `~/.config/7SMent`）に保存されます。`npm run app` とインストールしたアプリで同じ場所を使います。
- 一度開いたフォルダは、再起動後も「フォルダに再接続」を押さずにそのまま開きます。
- 外部リンクは既定のブラウザで開きます。
- ウィンドウを閉じるときは、書き込み待ちの内容を保存してから閉じます。
- 同時に起動できるのは 1 つだけです（2 つ目の起動は既存のウィンドウを前面に出します）。
- Windows / Linux ではメニューバーを表示しません（Alt+N などのショートカットと衝突するため）。そのため Ctrl+R（再読み込み）や開発者ツールは使えません。macOS ではコピー・貼り付け用に編集メニューだけ表示します。
- `npm run app` は型チェックをせずにビルドします。コードを変更したときは `npm run typecheck` で確認してください。

### Windows 用インストーラの作成

```sh
npm run installer     # 型チェック・ビルド後に release/7SMent-Setup-<version>.exe を作成
```

- インストール先を選べるインストーラ（NSIS）です。アンインストールは Windows の「アプリ」設定から行えます。
- コード署名をしていないため、初回の実行時に Windows SmartScreen の警告が出ます（「詳細情報」→「実行」で起動できます）。
- アイコンは `build/icon.ico`（インストーラ・exe 用、16〜256px）と `build/icon.png`（1024px、`npm run app` のウィンドウ用）です。ブラウザ版のタブには `public/favicon.png` を使います。
- 設定は `electron-builder.yml` にあります。

### リリースの手順

```sh
npm version 0.3.0 --no-git-tag-version   # package.json と package-lock.json のバージョンを上げる
git commit -am "0.3.0"
git tag -a v0.3.0 -m "7SMent 0.3.0"
git push origin main v0.3.0
npm run installer                          # release/7SMent-Setup-0.3.0.exe を作成
npm run apk                                # android/app/build/outputs/apk/debug/app-debug.apk を作成
```

GitHub の Releases でタグ `v0.3.0` のリリースを作り、`release/7SMent-Setup-0.3.0.exe` と、`app-debug.apk` を `7SMent-0.3.0.apk` に名前を変えたものをアップロードします。インストーラのファイル名と APK のバージョンは `package.json` から決まるので、ビルドの前にバージョンを上げてください。
APK は同じデバッグ用の鍵（`%USERPROFILE%\.android\debug.keystore`）でビルドしないと、上書きで更新できません。

### Android 版のビルド

JDK 21 と Android SDK（API 36）が必要です。JDK は `mise install` で入ります（`mise.toml`）。Android SDK は Android Studio、またはコマンドラインツールの `sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0"` で入れます。
SDK の場所は環境変数 `ANDROID_HOME` か `android/local.properties`（`sdk.dir=C:/Users/<ユーザー>/AppData/Local/Android/Sdk`）で指定します。

```sh
mise exec -- npm run apk   # 型チェック・ビルド後に android/app/build/outputs/apk/debug/app-debug.apk を作成
mise exec -- npm run android   # Web 部分だけを android/ に反映（Android Studio で開いて実行するとき）
```

- 画面は PC 版と同じ `src/` をそのまま使います。Android 専用の処理は `src/storage/android.ts`（フォルダの読み書き）と `android/app/src/main/java/.../SafVaultPlugin.java`（Storage Access Framework）です。
- アプリのバージョンは `package.json` の `version` から決まります（`0.3.0` → versionCode `300`）。
- APK はデバッグ用の鍵で署名されます。

## 保管庫（データの保存先）

| 種類 | 説明 |
|---|---|
| ブラウザ内保管庫（Android: アプリ内保管庫） | 初期状態。IndexedDB に保存されます（貼り付けた画像も含む）。初回起動時にガイドページが入ります。端末の外とは同期しません |
| フォルダ | サイドバーの「フォルダを開く」から選択。1 ページ = 1 つの `.md` ファイルとして保存します。**既存の Obsidian 保管庫や Syncthing の同期フォルダをそのまま開けます** |

- フォルダ機能は File System Access API を使うため **Chrome / Edge**（またはデスクトップアプリ・Android アプリ）が必要です。
- ブラウザ版では、次回起動時に「フォルダに再接続」を押すとアクセス許可を再取得します。Android 版は一度選んだフォルダをそのまま開きます。
- `.` で始まるフォルダ（`.obsidian`、`.trash`、`.stversions` など）は読み込みません。
- ピン留めと作成日時はフォルダ直下の `.7sment.json` に保存します。
- 貼り付けた画像はフォルダ直下に保存します（Obsidian の初期設定と同じ場所）。
- 他のアプリ（Obsidian・Syncthing など）でファイルを変更した場合は、開いている間は 5 秒ごとと、アプリに戻ったときに取り込みます。変わったファイルだけを読み直します。
- ファイル名に使えない文字（`/ \ : * ? " < > | [ ]`）をタイトルに含めると全角文字に置き換えます。

## Syncthing で PC とスマホを同期する

7SMent 自体は通信をしません。Syncthing で PC とスマホの同じフォルダを同期し、両方の 7SMent でそのフォルダを開きます。

1. PC に [Syncthing](https://syncthing.net/downloads/) を、Android に Syncthing のアプリ（公式の Android アプリは開発終了のため、[Syncthing-Fork](https://github.com/Catfriend1/syncthing-android) など）を入れ、2 台を接続します。
2. PC の保管庫にするフォルダ（例: `C:\Users\<ユーザー>\Notes`）を Syncthing で共有し、スマホ側の保存先（例: 内部ストレージの `Notes`）を決めます。既存の 7SMent のページを移すときは、ブラウザ / デスクトップ版で「Scrapbox 書出」した JSON を、フォルダを開いた後に「Scrapbox 取込」します。
3. PC の 7SMent で「フォルダを開く」→ そのフォルダを選びます。
4. Android の 7SMent で「フォルダを開く」→ Android のファイル選択画面で同期フォルダを選び、「このフォルダを使用」→「許可」を押します。

どちらで編集しても、Syncthing が相手に届けたファイルを 7SMent が数秒以内に取り込みます。表示中のページも、カーソル位置を保ったまま書き換わります。

### 同時に編集したとき（競合）

- 2 台で同じページを同期前に編集すると、Syncthing は片方を `ページ名.sync-conflict-<日付>-<時刻>-<端末ID>.md` という競合ファイルとして残します。
- 7SMent も、保存する直前にフォルダ上のファイルが他の端末で変わっていたら上書きせず、フォルダ上の版を表示し、こちらの編集を同じ形式の競合ファイル（端末 ID は `7SMENT`）に残します。日本語の変換中など、他の端末の変更を表示に反映する前に入力した内容も同じように競合として残します。
- 競合ファイルはページとしては表示せず、そのページの上に「⚠ 同期の競合」として表示します。「差分を見る」で今の版との違いを確かめ、「この版を採用」か「破棄」を選びます。両方の内容を残したいときは、差分から必要な部分を本文にコピーしてから「破棄」します。
- 元のページが削除・改名されている競合は、ページ一覧の上に表示され、「ページとして復元」できます。
- ピン留め・作成日時（`.7sment.json`）は、両方の端末での変更をまとめて保存します。
- 誤って消したときのために、Syncthing の「ファイルのバージョン管理」（例: ゴミ箱式）を有効にしておくと安心です（`.stversions` は 7SMent から見えません）。

## スマホでの操作

- 画面が狭いときは、サイドバー（☰）と右パネル（▤）を画面の端から重ねて表示します。🔍 で全文検索の欄を出します。
- 編集中はキーボードの上にツールバーを出します: インデントを浅く / 深く、`[ ]`・`[[ ]]` リンク（選択中なら囲む）、`#` タグ、チェックボックス、画像の挿入（端末の写真から選択）、元に戻す / やり直す、キーボードを閉じる。
- グラフは 2 本指で拡大縮小できます。
- Android の戻るボタンは、開いている画面（パレット・サイドバーなど）を閉じ、次にタブの履歴を戻ります。履歴の先頭ではアプリを閉じます。
- 「Scrapbox 書出」は保存先を選ぶ画面で保存します。

## 書き方

Obsidian と Scrapbox の記法は同じページに混ぜて書けます。
カーソルのある行だけ記号がそのまま表示され、ほかの行は装飾された状態で表示されます。

### リンク

| 記法 | 由来 | 意味 |
|---|---|---|
| `[[ページ]]` | Obsidian | ページへのリンク |
| `[[ページ\|別名]]` | Obsidian | 別名で表示するリンク |
| `[[ページ#見出し]]` | Obsidian | ページへのリンク（見出し部分は無視） |
| `![[ページ]]` / `![[画像.png]]` | Obsidian | 埋め込み（ページはリンクとして表示、画像は表示） |
| `[テキスト](ページ.md)` | Markdown | ページへのリンク |
| `[ページ]` | Scrapbox | ページへのリンク |
| `#タグ` | 両方 | タグ。Scrapbox と同じく「タグ名のページ」へのリンクとして扱います |
| `[https://... ラベル]` / `[ラベル https://...]` | Scrapbox | ラベル付き外部リンク |
| `[https://.../画像.png]` / `![](画像.png)` | 両方 | 画像 |

- リンク先は大文字・小文字、空白とアンダースコア（`_`）の違いを区別しません。
- 存在しないページへのリンクは色が変わり、クリックするとそのページが開きます。文字を書き始めた時点でページが作られます。
- `[[`、`[`、`#` の後ではページ名が補完されます。

### 画像の貼り付け

- 画像をコピーしてエディタで Ctrl+V を押すと、保管庫に `Pasted image YYYYMMDDHHmmss.png` として保存し、カーソル位置に `![[Pasted image YYYYMMDDHHmmss.png]]` を挿入します（Obsidian と同じ名前の付け方）。
- 画像ファイルをエディタにドラッグ＆ドロップすると、元のファイル名のまま保存して、ドロップした位置に挿入します。同名の画像がある場合は ` 1`、` 2` … を付けます。
- Word・Excel などからのコピーのように文字と画像の両方が入っているときは、文字を貼り付けます。
- ページを削除すると、そのページだけが使っている保管庫内の画像も一緒に削除します（ほかのページでも使っている画像は残します）。削除の確認画面に件数を表示します。フォルダ保管庫では画像ファイルそのものを削除します。

### 装飾・ブロック

| 記法 | 表示 |
|---|---|
| `# 見出し` 〜 `###### 見出し` | 見出し |
| `**太字**` `*斜体*` `~~打消し~~` `==ハイライト==` `` `コード` `` | Markdown の装飾 |
| `[* 太字]` `[** 大きな文字]` `[/ 斜体]` `[- 打消し]` `[_ 下線]` | Scrapbox の装飾 |
| `- 項目` / `1. 項目` | 箇条書き |
| 行頭の空白・タブ | Scrapbox 式の箇条書き |
| `- [ ] タスク` / `- [x] 完了` | チェックボックス（クリックで切り替え） |
| `> 引用` | 引用 |
| ```` ``` ```` で囲む / `code:ファイル名` + 字下げ | コードブロック |
| 先頭の `---` 〜 `---` | フロントマター |

## 画面

- **ページ一覧**: 全ページを Scrapbox 風のカードで表示します。更新日・作成日・タイトル・リンク数で並べ替えられ、ピン留めしたページが先頭に来ます。
- **ページ**: タイトルを直接編集すると、他ページ内のリンクも記法を保ったまま書き換わります。ページ下部には直接リンクしているページと **2-hop リンク**（同じページにリンクしている別のページ。未作成のリンク先も含む）がカードで並びます。
- **右パネル**: リンク元（前後の文つき）と未リンクの言及、リンク先、アウトライン、ローカルグラフ（2 ホップ以内）。
- **グラフ**: 全ページのつながりを表示します。ドラッグ・ホイールで移動・拡大、クリックでページを開きます。未作成のリンク先の表示を切り替えられます。
- **検索**: タイトル一致のカードと、本文一致の行を表示します。
- **タブ**: 履歴付きのタブ。開いていたタブは再読み込み・再起動後も復元されます。
- **ヘルプ**: F2 でショートカットと主な記法の一覧を表示します。Esc・F2・背景のクリックで閉じます。

## キーボードショートカット

| キー | 動作 |
|---|---|
| F2 | ヘルプ（ショートカット・記法の一覧）を表示 / 閉じる |
| Ctrl+O | ページを開く / 作成 |
| Ctrl+P | コマンドパレット |
| Ctrl+G | グラフビュー |
| Ctrl+Shift+F | 全文検索 |
| Alt+N | 新規ページ |
| Alt+D | 今日のノート（`YYYY-MM-DD`） |
| Alt+T / Alt+W | 新しいタブ / タブを閉じる |
| Alt+← / Alt+→ | 戻る / 進む |
| Ctrl+クリック / 中クリック | リンクを新しいタブで開く |
| Ctrl+ドラッグ / Ctrl+クリック | 選択範囲・カーソルを追加（複数箇所を同時に編集。Esc で 1 つに戻す） |
| Ctrl+D | 選択中の文字列と同じものを次も選択に追加 |
| F1 | 選択範囲を `[ ]` で囲んでリンクにする（複数選択にも対応） |
| Tab / Shift+Tab | インデントを深く / 浅く |
| Alt+↑ / Alt+↓ | 行の入れ替え |
| Enter | 箇条書き・チェックボックス・字下げを次の行に引き継ぐ（空の項目で押すと記号を消す） |
| Ctrl+F | ページ内検索 |
| Ctrl+V / ドラッグ＆ドロップ | 画像を保管庫に保存して埋め込む |

macOS では Ctrl の代わりに Cmd も使えます。
F1 はブラウザのヘルプを開かないように止めています。ヘルプは F2（またはコマンドパレットの「ヘルプ」）で開きます。

## Scrapbox との相互変換

- **取り込み**: Scrapbox のプロジェクト設定からエクスポートした JSON を「Scrapbox 取込」で読み込みます。作成日時・更新日時を引き継ぎ、行頭の字下げはタブに変換します。同名のページが既にある場合はスキップします。
- **書き出し**: 「Scrapbox 書出」で Scrapbox にインポートできる JSON を出力します。

## 制限事項

- フォルダ機能はブラウザでは Chrome / Edge のみ対応です（デスクトップアプリ・Android アプリでは使えます）。
- `![[ページ]]` はページの中身を埋め込まず、リンクとして表示します。
- CRLF 改行のファイルは、保存時に LF に変わります。
- Scrapbox 書出では、保管庫内の画像（`![[画像.png]]`）はファイル名の文字列のまま出力されます。
- 本文から `![[画像.png]]` を消しただけでは画像は削除しません（ページを削除したときだけ消えます）。
- 別フォルダに同名のファイルがある場合、2 つ目以降はパスを含んだタイトル（例: `sub／note`）になります。

## ソース構成

```
build/
  icon.ico / icon.png   アプリのアイコン
public/
  favicon.png      ブラウザ版のタブのアイコン
electron/
  main.js          デスクトップアプリのメインプロセス（dist/ の配信、外部リンク、終了時の保存）
android/           Android アプリ（Capacitor）。app/src/main/java/.../SafVaultPlugin.java がフォルダの読み書き
capacitor.config.json  Android アプリの設定
src/
  core/
    parser.ts      Obsidian + Scrapbox 記法のパーサ（行の種類、インライン要素、リンク抽出、リネーム）
    vault.ts       リンク索引（バックリンク、2-hop、タグ、グラフ、検索）
    title.ts       タイトルの正規化とリンク解決用キー
    fuzzy.ts       あいまい検索
    conflict.ts    Syncthing の競合ファイル名の解析・作成
    diff.ts        行単位の差分（競合の比較）
  storage/
    types.ts       保管庫の共通インターフェース
    idb.ts         ブラウザ内保管庫（IndexedDB）
    fs.ts          ローカルフォルダ（File System Access API）
    android.ts     Android のフォルダ（SafVaultPlugin 経由）
  editor/
    Editor.tsx     CodeMirror 6 エディタ
    livePreview.ts カーソル行以外を装飾表示するデコレーション
    completion.ts  ページ名の補完
    outline.ts     Enter での箇条書き継続、F1 での [ ] 囲み、スマホ用ツールバーの操作
    imagePaste.ts  画像の貼り付け・ドロップ・ファイル選択
  app/
    store.ts       保管庫の状態管理（保存、他の端末の変更の取り込み、競合、リネーム、取り込み・書き出し）
    tabs.ts        タブと履歴
    nav.ts         画面遷移のコンテキスト
    actions.ts     新規ページ・今日のノート・テーマ・Scrapbox 取込 / 書出
    toast.ts       通知
    welcome.ts     初回起動時のガイドページ
  components/      画面（ページ一覧、ページ、サイドバー、右パネル、グラフ、検索、パレット、ヘルプ、同期の競合）
  platform.ts      Android アプリとして動いているか
  fs-access.d.ts   File System Access API の型定義（lib.dom に無い部分）
```
