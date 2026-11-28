import { useCallback, useEffect, useMemo, useReducer, useState, useSyncExternalStore } from 'react';
import { applyTheme, exportScrapboxFile, importScrapboxFile, loadTheme, newPage, openDailyNote, openRandomPage, type Theme } from './app/actions';
import { type Nav, NavContext } from './app/nav';
import { store, useStore } from './app/store';
import { currentView, initialTabs, saveTabs, tabsReducer, type View } from './app/tabs';
import { toastStore } from './app/toast';
import { GraphView } from './components/GraphView';
import { HomeView } from './components/HomeView';
import { HelpModal } from './components/HelpModal';
import { PageView } from './components/PageView';
import { Picker, type PickerItem } from './components/Picker';
import { RightPanel } from './components/RightPanel';
import { SearchView } from './components/SearchView';
import { Sidebar } from './components/Sidebar';
import { fuzzyScore } from './core/fuzzy';
import { sanitizeTitle } from './core/title';

type Modal = 'switcher' | 'commands' | 'help' | null;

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
  const toasts = useSyncExternalStore(toastStore.subscribe, toastStore.get);

  const activeTab = tabs.tabs.find((t) => t.id === tabs.active) ?? tabs.tabs[0];
  const view = currentView(activeTab);

  const nav = useMemo<Nav>(
    () => ({
      open: (v, newTab) => dispatch({ type: 'open', view: v, newTab }),
      openPage: (title, newTab) => dispatch({ type: 'open', view: { kind: 'page', title }, newTab }),
    }),
    [],
  );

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
    window.addEventListener('focus', onFocus);
    window.addEventListener('beforeunload', onUnload);
    window.__7smentFlush = () => store.flush();
    return () => {
      offRename();
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('beforeunload', onUnload);
      delete window.__7smentFlush;
    };
  }, []);

  const focusSearch = () => document.querySelector<HTMLInputElement>('.header-search')?.focus();
  const currentTitle = view.kind === 'page' ? (store.page(view.title)?.title ?? null) : null;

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
    { id: 'sidebar', label: '左サイドバーの表示切替', run: toggleSidebar },
    { id: 'panel', label: '右パネルの表示切替', run: togglePanel },
    { id: 'theme', label: 'テーマ切替（ダーク / ライト）', run: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')) },
    { id: 'help', label: 'ヘルプ（ショートカット・記法の一覧）', keys: 'F2', run: () => setModal('help') },
    ...(currentTitle
      ? [
          { id: 'pin', label: store.isPinned(currentTitle) ? 'ピン留めを外す' : 'ピン留めする', run: () => store.togglePin(currentTitle) },
          {
            id: 'delete',
            label: 'このページを削除',
            run: () => {
              if (confirm(`「${currentTitle}」を削除しますか？`)) void store.deletePage(currentTitle).then(() => nav.open({ kind: 'home' }));
            },
          },
        ]
      : []),
    ...(store.folderSupported ? [{ id: 'folder', label: 'フォルダを保管庫として開く（Obsidian 保管庫も可）', run: () => void store.openFolder() }] : []),
    { id: 'idb', label: 'ブラウザ内保管庫に切り替え', run: () => void store.useBrowserVault() },
    { id: 'import', label: 'Scrapbox の JSON を取り込む', run: importScrapboxFile },
    { id: 'export', label: 'Scrapbox 形式の JSON に書き出す', run: exportScrapboxFile },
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
      else if (!mod && !e.altKey && !e.shiftKey && e.key === 'F2') setModal((m) => (m === 'help' ? null : 'help'));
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
            <button className="primary" onClick={() => void store.reconnectFolder()}>
              フォルダに再接続
            </button>
            <button onClick={() => void store.useBrowserVault()}>ブラウザ内保管庫を使う</button>
          </>
        )}
        {vault.status === 'error' && (
          <>
            <p className="error">読み込みに失敗しました: {vault.error}</p>
            <button onClick={() => void store.useBrowserVault()}>ブラウザ内保管庫を使う</button>
          </>
        )}
      </div>
    );
  }

  return (
    <NavContext.Provider value={nav}>
      <div className="app">
        <header className="titlebar">
          <button className="icon-button" title="左サイドバー" onClick={toggleSidebar}>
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
          <input
            className="header-search search-input"
            placeholder="検索 (Ctrl+Shift+F)"
            value={searchText}
            onChange={(e) => {
              setSearchText(e.target.value);
              if (view.kind === 'search' && e.target.value.trim()) nav.open({ kind: 'search', query: e.target.value });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && searchText.trim()) nav.open({ kind: 'search', query: searchText.trim() });
            }}
          />
          <button className="icon-button" title="コマンドパレット (Ctrl+P)" onClick={() => setModal('commands')}>
            ⌘
          </button>
          <button className="icon-button" title="右パネル" onClick={togglePanel}>
            ▤
          </button>
        </header>

        <div className="workspace">
          {showSidebar && <Sidebar view={view} onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))} />}
          <main className="main">
            {vault.status === 'loading' && <div className="loading-bar" />}
            {view.kind === 'home' && <HomeView />}
            {view.kind === 'graph' && <GraphView />}
            {view.kind === 'search' && <SearchView query={view.query} />}
            {view.kind === 'page' && <PageView key={activeTab.id} title={view.title} />}
          </main>
          {showPanel && view.kind === 'page' && <RightPanel title={view.title} />}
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
