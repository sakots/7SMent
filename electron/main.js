// デスクトップアプリ（Electron）のメインプロセス。
// `vite build` の出力（dist/）を app:// で配信し、1 つのウィンドウで表示する。
import { BrowserWindow, Menu, app, dialog, net, protocol, session, shell } from 'electron';
import electronUpdater from 'electron-updater';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const { autoUpdater } = electronUpdater;

const SCHEME = 'app';
const ORIGIN = `${SCHEME}://7sment`;
const DIST = path.join(import.meta.dirname, '..', 'dist');
/** 閉じる前に未保存の内容を書き込む待ち時間の上限 */
const FLUSH_TIMEOUT_MS = 3000;
/** 新しいバージョンを確かめる間隔（起動時と、その後この間隔ごと） */
const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;

/** 未保存の内容を書き込み終えたウィンドウ（close をそのまま通す） */
const flushed = new WeakSet();

/** 画面側の書き込み待ち（入力から数百 ms）を保存させる。応答がなくても FLUSH_TIMEOUT_MS で諦める */
function flushRenderer(win) {
  const flush = win.webContents.executeJavaScript('window.__7smentFlush?.()');
  const timeout = new Promise((resolve) => setTimeout(resolve, FLUSH_TIMEOUT_MS));
  return Promise.race([flush, timeout])
    .catch(() => {})
    .finally(() => flushed.add(win));
}

// 安全なコンテキスト扱いにして IndexedDB・File System Access API を使えるようにする
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

function serveDist() {
  protocol.handle(SCHEME, (req) => {
    const { pathname } = new URL(req.url);
    const file = path.join(DIST, decodeURIComponent(pathname === '/' ? '/index.html' : pathname));
    if (path.relative(DIST, file).startsWith('..')) return new Response('Not Found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

const isExternal = (url) => /^(https?|mailto):/i.test(url);

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 640,
    minHeight: 400,
    title: '7SMent',
    backgroundColor: '#1e1f22',
    show: false,
    // インストール版は exe に埋め込んだアイコンを使う。npm run app のときだけ指定する
    icon: app.isPackaged ? undefined : path.join(import.meta.dirname, '..', 'build', 'icon.png'),
  });
  win.once('ready-to-show', () => win.show());

  // 外部リンクは既定のブラウザで開き、アプリ内では遷移しない
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternal(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(ORIGIN)) return;
    e.preventDefault();
    if (isExternal(url)) void shell.openExternal(url);
  });

  // 書き込み待ちの内容を保存してから閉じる
  win.on('close', (e) => {
    if (flushed.has(win)) return;
    e.preventDefault();
    void flushRenderer(win).then(() => win.close());
  });

  void win.loadURL(`${ORIGIN}/`);
  return win;
}

/**
 * 自動アップデート（インストール版だけ）。GitHub Releases の latest.yml を見て新しいインストーラを裏でダウンロードし、
 * 終わったら再起動するかを尋ねる。「あとで」なら次にアプリを閉じたときに入れ替わる。
 */
function setUpAutoUpdate() {
  if (!app.isPackaged) return;
  autoUpdater.on('error', (e) => console.error('アップデートの確認に失敗しました', e));
  autoUpdater.on('update-downloaded', async (info) => {
    const win = BrowserWindow.getAllWindows()[0];
    const options = {
      type: 'info',
      title: 'アップデート',
      message: `7SMent ${info.version} をダウンロードしました`,
      detail: '再起動すると新しいバージョンになります。「あとで」を選ぶと、次にアプリを閉じたときに更新します。',
      buttons: ['再起動して更新', 'あとで'],
      defaultId: 0,
      cancelId: 1,
    };
    const { response } = await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
    if (response !== 0) return;
    if (win) await flushRenderer(win);
    // インストーラの画面を出さずに入れ替えて、終わったら起動し直す
    autoUpdater.quitAndInstall(true, true);
  });
  const check = () => void autoUpdater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, UPDATE_CHECK_MS);
}

if (!app.requestSingleInstanceLock()) {
  // 同じ保管庫を 2 つのウィンドウで同時に書き換えないよう、2 つ目の起動は既存ウィンドウに渡す
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  void app.whenReady().then(() => {
    serveDist();

    // 前回選んだフォルダへのアクセスを再起動後も許可したままにする（自アプリの画面だけ）
    session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) => permission !== 'fileSystem' || origin.startsWith(ORIGIN));

    // アプリのショートカット（Alt+N など）がメニューのアクセスキーと衝突しないよう、
    // Windows / Linux ではメニューを出さない。macOS はコピー・貼り付けに編集メニューが必要。
    Menu.setApplicationMenu(
      process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null,
    );

    createWindow();
    setUpAutoUpdate();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
