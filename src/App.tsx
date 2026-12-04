import { App as NativeApp } from '@capacitor/app';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { DEFAULT_OLLAMA_URL, aiSettings, listModels, startAiWriter, writeAiNote, writeAiNoteIfDue } from './app/aiWriter';
import { applyTheme, deletePageWithConfirm, exportScrapboxFile, importScrapboxFile, loadTheme, moveVaultWithConfirm, newPage, openDailyNote, openRandomPage, type Theme } from './app/actions';
import { checkAndroidUpdate } from './app/androidUpdate';
import { type Nav, NavContext } from './app/nav';
import { store, useStore } from './app/store';
import { currentView, initialTabs, saveTabs, tabsReducer, type View } from './app/tabs';
import { toast, toastStore } from './app/toast';
import { GraphView } from './components/GraphView';
import { HomeView } from './components/HomeView';
import { HelpModal } from './components/HelpModal';
import { MOVE_PAGE_EVENT, PageView, RENAME_EVENT } from './components/PageView';
import { Picker, type PickerItem } from './components/Picker';
import { RightPanel } from './components/RightPanel';
import { SearchView } from './components/SearchView';
import { Sidebar } from './components/Sidebar';
import { fuzzyScore } from './core/fuzzy';
import { normalizeFolder } from './core/folders';
import { sanitizeTitle } from './core/title';
import { isAndroid } from './platform';
import { INTERNAL_VAULT_NAME } from './storage/idb';

type Modal = 'switcher' | 'commands' | 'help' | 'aiModel' | 'aiUrl' | 'moveTo' | 'newFolder' | null;

/** 狭い画面（スマホ）: サイドバーと右パネルを重ねて出す */
const NARROW = window.matchMedia('(max-width: 700px)');
const subscribeNarrow = (fn: () => void) => {
  NARROW.addEventListener('change', fn);
  return () => NARROW.removeEventListener('change', fn);
};

/** フォルダ保管庫で、他の端末（Syncthing）による変更を確かめる間隔 */
const SYNC_POLL_MS = 5000;

declare global {
  interface Window {
    /** デスクトップアプリ（electron/main.js）がウィンドウを閉じる前に呼び、未保存の内容を書き込む */
    __7smentFlush?: () => Promise<void>;
  }
}

interface Command {
  id: string;
  label: string;
  keys?: string;
  run(): void;
}

function viewLabel(view: View): string {
  switch (view.kind) {
    case 'home':
      return 'ページ一覧';
    case 'graph':
      return 'グラフ';
    case 'search':
      return `検索: ${view.query}`;
    case 'page':
      return store.page(view.title)?.title ?? sanitizeTitle(view.title);
  }
}

function usePersistentFlag(key: string, initial: boolean): [boolean, () => void] {
  const [value, setValue] = useState(() => (localStorage.getItem(key) ?? String(initial)) === 'true');
  const toggle = useCallback(() => {
    setValue((v) => {
      localStorage.setItem(key, String(!v));
      return !v;
    });
  }, [key]);
  return [value, toggle];
}

export function App() {
  const vault = useStore();
  const [tabs, dispatch] = useReducer(tabsReducer, undefined, initialTabs);
  const [modal, setModal] = useState<Modal>(null);
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [showSidebar, toggleSidebar] = usePersistentFlag('7sment.sidebar', true);
  const [showPanel, togglePanel] = usePersistentFlag('7sment.panel', true);
  const [searchText, setSearchText] = useState('');
  const narrow = useSyncExternalStore(subscribeNarrow, () => NARROW.matches);
  /** 狭い画面で開いている引き出し */
  const [drawer, setDrawer] = useState<'sidebar' | 'panel' | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const toasts = useSyncExternalStore(toastStore.subscribe, toastStore.get);
  /** 「モデルを選ぶ」で表示する、Ollama に入っているモデル */
  const [aiModels, setAiModels] = useState<string[]>([]);

  const activeTab = tabs.tabs.find((t) => t.id === tabs.active) ?? tabs.tabs[0];
  const view = currentView(activeTab);

  const nav = useMemo<Nav>(
    () => ({
      open: (v, newTab) => {
        setDrawer(null);
        dispatch({ type: 'open', view: v, newTab });
      },
      openPage: (title, newTab) => {
        setDrawer(null);
        dispatch({ type: 'open', view: { kind: 'page', title }, newTab });
      },
    }),
    [],
  );

  // Android の戻るボタン: モーダル → 引き出し → 履歴の順に戻り、最後はアプリを閉じる
  const onBack = useRef(() => {});
  onBack.current = () => {
    if (modal) setModal(null);
    else if (drawer) setDrawer(null);
    else if (activeTab.index > 0) dispatch({ type: 'back' });
    else void NativeApp.minimizeApp();
  };

  useEffect(() => applyTheme(theme), [theme]);
  useEffect(() => saveTabs(tabs), [tabs]);
  useEffect(() => {
    if (view.kind === 'search') setSearchText(view.query);
  }, [view]);

  useEffect(() => {
    void store.init();
    const offRename = store.onRename((from, to) => dispatch({ type: 'rename', from, to }));
    const onFocus = () => void store.refreshFromDisk();
    const onUnload = () => void store.flush();
    // 裏に回るときに書き込み、戻ってきたら他の端末の変更を取り込む
    const onVisibility = () => void (document.visibilityState === 'visible' ? store.refreshFromDisk() : store.flush());
    // Syncthing は開いている間にも他の端末の変更を書き込むので、表示中は定期的に確かめる
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') void store.refreshFromDisk();
    }, SYNC_POLL_MS);
    window.addEventListener('focus', onFocus);
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('visibilitychange', onVisibility);
    window.__7smentFlush = () => store.flush();
    const native = isAndroid
      ? [
          NativeApp.addListener('pause', () => void store.flush()),
          NativeApp.addListener('resume', () => void store.refreshFromDisk()),
          NativeApp.addListener('backButton', () => onBack.current()),
        ]
      : [];
    return () => {
      offRename();
      clearInterval(poll);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('visibilitychange', onVisibility);
      delete window.__7smentFlush;
      for (const h of native) void h.then((l) => l.remove());
    };
  }, []);

  useEffect(() => startAiWriter(), []);

  // ページの 📂 ボタン: 移動先のフォルダを選ぶ画面を開く
  useEffect(() => {
    const open = () => setModal('moveTo');
    window.addEventListener(MOVE_PAGE_EVENT, open);
    return () => window.removeEventListener(MOVE_PAGE_EVENT, open);
  }, []);

  // Windows 版は electron/main.js が自動で更新する。Android 版は新しい APK があれば知らせる
  useEffect(() => {
    if (isAndroid) void checkAndroidUpdate().catch(() => {});
  }, []);

  const focusSearch = () => {
    setSearchOpen(true);
    // 狭い画面では検索欄を出してからフォーカスする
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.header-search')?.focus());
  };
  const sidebarVisible = narrow ? drawer === 'sidebar' : showSidebar;
  const panelVisible = narrow ? drawer === 'panel' : showPanel;
  const onToggleSidebar = narrow ? () => setDrawer((d) => (d === 'sidebar' ? null : 'sidebar')) : toggleSidebar;
  const onTogglePanel = narrow ? () => setDrawer((d) => (d === 'panel' ? null : 'panel')) : togglePanel;
  const currentTitle = view.kind === 'page' ? (store.page(view.title)?.title ?? null) : null;

  const toggleAi = () => {
    const on = !aiSettings.enabled();
    aiSettings.setEnabled(on);
    toast(on ? 'AIの考察をオンにしました（前回から 1 時間以上たっていれば今から書きます）' : 'AIの考察をオフにしました');
    writeAiNoteIfDue();
  };
  const chooseAiModel = () =>
    void listModels()
      .then((models) => {
        if (models.length === 0) return toast('Ollama にモデルがありません。`ollama pull gemma3` などでモデルを入れてください', true);
        setAiModels(models);
        setModal('aiModel');
      })
      .catch((e: Error) => toast(e.message, true));

  /** フォルダを選ぶ一覧（a 保管庫の直下、b 既にあるフォルダ、c 入力した名前で新しく作る） */
  const folderItems = (q: string, run: (dir: string) => void): PickerItem[] => {
    const folders = ['', ...store.folders()];
    const items = folders
      .map((f) => ({ f, s: q ? fuzzyScore(q, f || '/') : 0 }))
      .filter((x) => x.s !== null)
      .sort((a, b) => b.s! - a.s!)
      .map(({ f }) => ({ id: f || '/', label: f ? f.slice(0, -1) : '（保管庫の直下）', run: () => run(f) }));
    const typed = normalizeFolder(q);
    if (typed && !folders.some((f) => f.toLowerCase() === typed.toLowerCase())) {
      items.push({ id: '__new', label: `フォルダ「${typed.slice(0, -1)}」を作って選ぶ`, run: () => run(typed) });
    }
    return items;
  };
  const moveCurrentPage = (dir: string) => {
    if (!currentTitle) return;
    void store.movePage(currentTitle, dir).then((err) => toast(err ?? `「${currentTitle}」を${dir ? `フォルダ「${dir.slice(0, -1)}」` : '保管庫の直下'}へ移しました`, !!err));
  };

  const commands: Command[] = [
    { id: 'new', label: '新規ページ', keys: 'Alt+N', run: () => newPage(nav) },
    { id: 'switcher', label: 'ページを開く / 作成', keys: 'Ctrl+O', run: () => setModal('switcher') },
    { id: 'home', label: 'ページ一覧', run: () => nav.open({ kind: 'home' }) },
    { id: 'graph', label: 'グラフビュー', keys: 'Ctrl+G', run: () => nav.open({ kind: 'graph' }) },
    { id: 'daily', label: '今日のノート', keys: 'Alt+D', run: () => openDailyNote(nav) },
    { id: 'random', label: 'ランダムなページ', run: () => openRandomPage(nav) },
    { id: 'search', label: '全文検索', keys: 'Ctrl+Shift+F', run: focusSearch },
    { id: 'back', label: '戻る', keys: 'Alt+←', run: () => dispatch({ type: 'back' }) },
    { id: 'forward', label: '進む', keys: 'Alt+→', run: () => dispatch({ type: 'forward' }) },
    { id: 'newtab', label: '新しいタブ', keys: 'Alt+T', run: () => nav.open({ kind: 'home' }, true) },
    { id: 'closetab', label: 'タブを閉じる', keys: 'Alt+W', run: () => dispatch({ type: 'close', id: tabs.active }) },
    { id: 'sidebar', label: '左サイドバーの表示切替', run: onToggleSidebar },
    { id: 'panel', label: '右パネルの表示切替', run: onTogglePanel },
    { id: 'theme', label: 'テーマ切替（ダーク / ライト）', run: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')) },
    { id: 'help', label: 'ヘルプ（ショートカット・記法の一覧）', keys: 'Shift+F1', run: () => setModal('help') },
    {
      id: 'new-folder',
      label: '新しいフォルダを作る',
      run: () => setModal('newFolder'),
    },
    ...(currentTitle
      ? [
          { id: 'pin', label: store.isPinned(currentTitle) ? 'ピン留めを外す' : 'ピン留めする', run: () => store.togglePin(currentTitle) },
          { id: 'rename', label: 'このページの名前を変える', keys: 'F2', run: () => window.dispatchEvent(new Event(RENAME_EVENT)) },
          { id: 'move', label: 'このページをフォルダへ移動', run: () => setModal('moveTo') },
          {
            id: 'delete',
            label: 'このページを削除',
            run: () => void deletePageWithConfirm(nav, currentTitle),
          },
        ]
      : []),
    ...(store.folderSupported
      ? [
          {
            id: 'folder',
            label: isAndroid ? 'フォルダを保管庫として開く（Syncthing の同期フォルダなど）' : 'フォルダを保管庫として開く（Obsidian 保管庫・Syncthing の同期フォルダも可）',
            run: () => void store.openFolder(),
          },
        ]
      : []),
    ...(store.folderSupported && store.storage?.kind === 'idb'
      ? [{ id: 'move-vault', label: `保存先をフォルダに変える（${INTERNAL_VAULT_NAME}のページを移す）`, run: () => void moveVaultWithConfirm() }]
      : []),
    { id: 'idb', label: `${INTERNAL_VAULT_NAME}に切り替え`, run: () => void store.useBrowserVault() },
    { id: 'import', label: 'Scrapbox の JSON を取り込む', run: importScrapboxFile },
    { id: 'export', label: 'Scrapbox 形式の JSON に書き出す', run: exportScrapboxFile },
    { id: 'ai-toggle', label: aiSettings.enabled() ? 'AIの考察（1時間ごと）をオフにする' : 'AIの考察（1時間ごと）をオンにする', run: toggleAi },
    { id: 'ai-now', label: 'AIの考察を今すぐ書く', run: () => void writeAiNote().then((t) => t && nav.openPage(t)) },
    { id: 'ai-model', label: `AIの考察: モデルを選ぶ（${aiSettings.model() || '未設定'}）`, run: chooseAiModel },
    { id: 'ai-url', label: `AIの考察: Ollama の URL（${aiSettings.url()}）`, run: () => setModal('aiUrl') },
  ];

  const commandItems = (q: string): PickerItem[] =>
    commands
      .map((c) => ({ c, s: q ? fuzzyScore(q, c.label) : 0 }))
      .filter((x) => x.s !== null)
      .sort((a, b) => b.s! - a.s!)
      .map(({ c }) => ({ id: c.id, label: c.label, detail: c.keys, run: c.run }));

  const pageItems = (q: string): PickerItem[] => {
    const pages = [...store.index.pages.values()];
    const scored = q
      ? pages.map((p) => ({ p, s: fuzzyScore(q, p.title) })).filter((x) => x.s !== null).sort((a, b) => b.s! - a.s!)
      : pages.sort((a, b) => b.updated - a.updated).map((p) => ({ p, s: 0 }));
    const items: PickerItem[] = scored.slice(0, 50).map(({ p }) => ({
      id: p.path,
      label: p.title,
      detail: p.path.includes('/') ? p.path : undefined,
      run: (newTab) => nav.openPage(p.title, newTab),
    }));
    const title = sanitizeTitle(q);
    if (title && !store.exists(title)) items.push({ id: '__create', label: `「${title}」を作成`, run: (newTab) => nav.openPage(title, newTab) });
    return items;
  };

  // グローバルショートカット（キャプチャ段階で取り、エディタより優先）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      let handled = true;
      if (mod && !e.shiftKey && key === 'o') setModal('switcher');
      else if (mod && !e.shiftKey && key === 'p') setModal('commands');
      else if (mod && !e.shiftKey && key === 'g') nav.open({ kind: 'graph' });
      else if (mod && e.shiftKey && key === 'f') focusSearch();
      else if (e.altKey && !mod && key === 'n') newPage(nav);
      else if (e.altKey && !mod && key === 'd') openDailyNote(nav);
      else if (e.altKey && !mod && key === 't') nav.open({ kind: 'home' }, true);
      else if (e.altKey && !mod && key === 'w') dispatch({ type: 'close', id: tabs.active });
      else if (e.altKey && !mod && e.key === 'ArrowLeft') dispatch({ type: 'back' });
      else if (e.altKey && !mod && e.key === 'ArrowRight') dispatch({ type: 'forward' });
      else if (!mod && !e.altKey && !e.shiftKey && e.key === 'F2') window.dispatchEvent(new Event(RENAME_EVENT));
      else if (!mod && !e.altKey && e.shiftKey && e.key === 'F1') setModal((m) => (m === 'help' ? null : 'help'));
      else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    // F1 はエディタの「[ ] で囲む」に使うため、エディタ外でもブラウザのヘルプを開かせない。
    // エディタは defaultPrevented のキーを無視するので、エディタの後（バブル段階）で止める。
    const blockF1 = (e: KeyboardEvent) => {
      if (e.key === 'F1') e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keydown', blockF1);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keydown', blockF1);
    };
  }, [nav, tabs.active]);

  if (vault.status === 'needs-permission' || vault.status === 'error' || (vault.status === 'loading' && !vault.storage)) {
    return (
      <div className="splash">
        <h1>7SMent</h1>
        {vault.status === 'loading' && <p className="muted">読み込み中…</p>}
        {vault.status === 'needs-permission' && (
          <>
            <p>前回開いたフォルダ「{vault.pendingFolderName}」に再接続します。</p>
            {isAndroid && <p className="muted">フォルダへのアクセス権が外れています。同じフォルダをもう一度選んでください。</p>}
            <button className="primary" onClick={() => void store.reconnectFolder()}>
              {isAndroid ? 'フォルダを選び直す' : 'フォルダに再接続'}
            </button>
            <button onClick={() => void store.useBrowserVault()}>{INTERNAL_VAULT_NAME}を使う</button>
          </>
        )}
        {vault.status === 'error' && (
          <>
            <p className="error">読み込みに失敗しました: {vault.error}</p>
            <button onClick={() => void store.useBrowserVault()}>{INTERNAL_VAULT_NAME}を使う</button>
          </>
        )}
      </div>
    );
  }

  return (
    <NavContext.Provider value={nav}>
      <div className={`app${narrow ? ' narrow' : ''}`}>
        <header className={`titlebar${searchOpen ? ' search-open' : ''}`}>
          <button className="icon-button" title="左サイドバー" onClick={onToggleSidebar}>
            ☰
          </button>
          <button className="icon-button" title="戻る (Alt+←)" disabled={activeTab.index === 0} onClick={() => dispatch({ type: 'back' })}>
            ←
          </button>
          <button
            className="icon-button"
            title="進む (Alt+→)"
            disabled={activeTab.index >= activeTab.stack.length - 1}
            onClick={() => dispatch({ type: 'forward' })}
          >
            →
          </button>
          <div className="tabs">
            {tabs.tabs.map((t) => (
              <div
                key={t.id}
                className={`tab${t.id === tabs.active ? ' active' : ''}`}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    dispatch({ type: 'close', id: t.id });
                  } else dispatch({ type: 'activate', id: t.id });
                }}
                title={viewLabel(currentView(t))}
              >
                <span className="tab-label">{viewLabel(currentView(t))}</span>
                <button
                  className="tab-close"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() => dispatch({ type: 'close', id: t.id })}
                >
                  ×
                </button>
              </div>
            ))}
            <button className="icon-button" title="新しいタブ (Alt+T)" onClick={() => nav.open({ kind: 'home' }, true)}>
              ＋
            </button>
          </div>
          {(!narrow || searchOpen) && (
            <input
              className="header-search search-input"
              placeholder={narrow ? '全文検索' : '検索 (Ctrl+Shift+F)'}
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value);
                if (view.kind === 'search' && e.target.value.trim()) nav.open({ kind: 'search', query: e.target.value });
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && searchText.trim()) nav.open({ kind: 'search', query: searchText.trim() });
                if (e.key === 'Escape') setSearchOpen(false);
              }}
              onBlur={() => setSearchOpen(false)}
            />
          )}
          {narrow && (
            <button className="icon-button" title="全文検索" onClick={focusSearch}>
              🔍
            </button>
          )}
          <button className="icon-button" title="コマンドパレット (Ctrl+P)" onClick={() => setModal('commands')}>
            ⌘
          </button>
          <button className="icon-button" title="右パネル" onClick={onTogglePanel}>
            ▤
          </button>
        </header>

        <div className="workspace">
          {sidebarVisible && <Sidebar view={view} onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))} />}
          <main className="main">
            {vault.status === 'loading' && <div className="loading-bar" />}
            {view.kind === 'home' && <HomeView />}
            {view.kind === 'graph' && <GraphView />}
            {view.kind === 'search' && <SearchView query={view.query} />}
            {view.kind === 'page' && <PageView key={activeTab.id} title={view.title} />}
          </main>
          {panelVisible && view.kind === 'page' && <RightPanel title={view.title} />}
          {(sidebarVisible || (panelVisible && view.kind === 'page')) && narrow && <div className="drawer-backdrop" onClick={() => setDrawer(null)} />}
        </div>

        {modal === 'switcher' && (
          <Picker
            placeholder="ページ名を入力…"
            items={pageItems}
            onClose={() => setModal(null)}
            hint="Enter: 開く ・ Ctrl+Enter: 新しいタブ ・ 存在しない名前はそのまま作成"
          />
        )}
        {modal === 'commands' && <Picker placeholder="コマンドを入力…" items={commandItems} onClose={() => setModal(null)} />}
        {modal === 'help' && <HelpModal onClose={() => setModal(null)} />}
        {modal === 'moveTo' && currentTitle && (
          <Picker placeholder={`「${currentTitle}」の移動先のフォルダ…`} items={(q) => folderItems(q, moveCurrentPage)} hint="新しい名前を入力するとフォルダを作って移します" onClose={() => setModal(null)} />
        )}
        {modal === 'newFolder' && (
          <Picker
            placeholder="新しいフォルダの名前…"
            items={(q) => {
              const dir = normalizeFolder(q);
              if (!dir) return [];
              return [
                {
                  id: dir,
                  label: `フォルダ「${dir.slice(0, -1)}」を作る`,
                  run: () => {
                    const err = store.createFolder(dir);
                    toast(err ?? `フォルダ「${dir.slice(0, -1)}」を作りました`, !!err);
                  },
                },
              ];
            }}
            hint="a/b のように / で区切ると、フォルダの中にフォルダを作ります"
            onClose={() => setModal(null)}
          />
        )}
        {modal === 'aiModel' && (
          <Picker
            placeholder="AI のモデルを選ぶ…"
            items={(q) =>
              aiModels
                .filter((m) => !q || fuzzyScore(q, m) !== null)
                .map((m) => ({
                  id: m,
                  label: m,
                  detail: m === aiSettings.model() ? '使用中' : undefined,
                  run: () => {
                    aiSettings.setModel(m);
                    toast(`AIの考察に「${m}」を使います`);
                  },
                }))
            }
            onClose={() => setModal(null)}
          />
        )}
        {modal === 'aiUrl' && (
          <Picker
            placeholder={`Ollama の URL（既定: ${DEFAULT_OLLAMA_URL}）`}
            items={(q) => {
              const url = q.trim() || DEFAULT_OLLAMA_URL;
              if (!/^https?:\/\/\S+$/.test(url)) return [];
              return [{ id: 'url', label: q.trim() ? `「${url}」を使う` : `既定（${url}）に戻す`, run: () => aiSettings.setUrl(url) }];
            }}
            hint="Ollama を動かしている PC のアドレス。Enter で決定"
            onClose={() => setModal(null)}
          />
        )}

        <div className="toasts">
          {toasts.map((t) => (
            <div key={t.id} className={`toast${t.error ? ' error' : ''}`}>
              {t.message}
            </div>
          ))}
        </div>
      </div>
    </NavContext.Provider>
  );
}
