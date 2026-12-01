import { useState } from 'react';
import { exportScrapboxFile, importScrapboxFile, moveVaultWithConfirm, newPage, openDailyNote } from '../app/actions';
import { useNav, wantsNewTab } from '../app/nav';
import { useStore } from '../app/store';
import type { View } from '../app/tabs';
import { titleKey } from '../core/title';
import { INTERNAL_VAULT_NAME } from '../storage/idb';
import { FileTree } from './FileTree';

interface Props {
  view: View;
  onToggleTheme(): void;
}

/** Obsidian の左サイドバー相当（ファイル一覧・タグ・保管庫） */
export function Sidebar({ view, onToggleTheme }: Props) {
  const store = useStore();
  const nav = useNav();
  const [filter, setFilter] = useState('');
  const [section, setSection] = useState<'files' | 'tags'>('files');
  const currentKey = view.kind === 'page' ? titleKey(view.title) : '';

  const q = filter.trim().toLowerCase();
  const pages = [...store.index.pages.values()]
    .filter((p) => !q || p.title.toLowerCase().includes(q))
    .sort((a, b) => a.path.localeCompare(b.path, 'ja'));
  const pinned = store.meta.pinned.map((k) => store.index.pages.get(k)).filter((p) => !!p);
  const tags = store.index.tags().filter((t) => !q || t.title.toLowerCase().includes(q));

  const item = (title: string, label: string, extra?: string) => (
    <li key={title + (extra ?? '')}>
      <a
        className={titleKey(title) === currentKey ? 'active' : ''}
        onClick={(e) => nav.openPage(title, wantsNewTab(e))}
        onAuxClick={(e) => e.button === 1 && nav.openPage(title, true)}
        title={title}
      >
        {extra && <span className="muted">{extra}</span>}
        {label}
      </a>
    </li>
  );

  return (
    <aside className="sidebar">
      <nav className="sidebar-nav">
        <button className={view.kind === 'home' ? 'active' : ''} onClick={(e) => nav.open({ kind: 'home' }, wantsNewTab(e))}>
          🏠 ページ一覧
        </button>
        <button className={view.kind === 'graph' ? 'active' : ''} onClick={(e) => nav.open({ kind: 'graph' }, wantsNewTab(e))}>
          🕸 グラフ
        </button>
        <button onClick={() => openDailyNote(nav)}>📅 今日のノート</button>
        <button onClick={() => newPage(nav)}>＋ 新規ページ</button>
      </nav>

      {pinned.length > 0 && (
        <div className="sidebar-section">
          <h4>ピン留め</h4>
          <ul className="tree">{pinned.map((p) => item(p.title, p.title))}</ul>
        </div>
      )}

      <div className="sidebar-section grow">
        <div className="section-switch">
          <button className={section === 'files' ? 'active' : ''} onClick={() => setSection('files')}>
            ファイル {store.index.pages.size}
          </button>
          <button className={section === 'tags' ? 'active' : ''} onClick={() => setSection('tags')}>
            タグ {store.index.tags().length}
          </button>
        </div>
        <input className="search-input" placeholder="絞り込み" value={filter} onChange={(e) => setFilter(e.target.value)} />
        {section === 'files' && !q ? (
          <FileTree currentKey={currentKey} />
        ) : (
          <ul className="tree scroll">
            {section === 'files'
              ? pages.map((p) => {
                  const dir = p.path.includes('/') ? p.path.slice(0, p.path.lastIndexOf('/') + 1) : '';
                  return item(p.title, p.title, dir || undefined);
                })
              : tags.map((t) => item(t.title, `#${t.title}`, `${t.count} `))}
          </ul>
        )}
      </div>

      <div className="sidebar-footer">
        <div className="vault-name" title={store.storage?.kind === 'fs' ? 'フォルダ' : INTERNAL_VAULT_NAME}>
          {store.storage?.kind === 'fs' ? '📁' : '🗄'} {store.storage?.name}
        </div>
        <div className="footer-buttons">
          {store.folderSupported && store.storage?.kind === 'idb' && (
            <button title={`${INTERNAL_VAULT_NAME}のページ・画像を選んだフォルダへ移し、以後はそこに保存します`} onClick={() => void moveVaultWithConfirm()}>
              保存先をフォルダに変える
            </button>
          )}
          {store.folderSupported && <button onClick={() => void store.openFolder()}>フォルダを開く</button>}
          {store.storage?.kind === 'fs' && <button onClick={() => void store.useBrowserVault()}>{INTERNAL_VAULT_NAME}へ</button>}
          <button onClick={importScrapboxFile}>Scrapbox 取込</button>
          <button onClick={exportScrapboxFile}>Scrapbox 書出</button>
          <button onClick={onToggleTheme}>テーマ切替</button>
        </div>
      </div>
    </aside>
  );
}
