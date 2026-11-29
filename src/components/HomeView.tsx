import { useState } from 'react';
import { useStore } from '../app/store';
import { useNav } from '../app/nav';
import { titleKey } from '../core/title';
import type { Page } from '../core/vault';
import { ConflictSummary } from './ConflictPanel';
import { PageCard } from './PageCard';

type SortKey = 'updated' | 'created' | 'title' | 'links';

const SORT_LABEL: Record<SortKey, string> = {
  updated: '更新日順',
  created: '作成日順',
  title: 'タイトル順',
  links: 'リンク数順',
};

const SORT_STORAGE = '7sment.homeSort';

/** Scrapbox のトップページ相当: 全ページをカードで一覧 */
export function HomeView() {
  const store = useStore();
  const nav = useNav();
  const [sort, setSort] = useState<SortKey>(() => (localStorage.getItem(SORT_STORAGE) as SortKey | null) ?? 'updated');

  const compare: Record<SortKey, (a: Page, b: Page) => number> = {
    updated: (a, b) => b.updated - a.updated,
    created: (a, b) => b.created - a.created,
    title: (a, b) => a.title.localeCompare(b.title, 'ja'),
    links: (a, b) => store.index.linkCount(b.title) - store.index.linkCount(a.title),
  };
  const pages = [...store.index.pages.values()].sort(compare[sort]);
  const pinnedKeys = new Set(store.meta.pinned);
  const pinned = pages.filter((p) => pinnedKeys.has(titleKey(p.title)));
  const rest = pages.filter((p) => !pinnedKeys.has(titleKey(p.title)));

  return (
    <div className="view home">
      <div className="home-header">
        <h1>{store.storage?.name}</h1>
        <span className="muted">{pages.length} ページ</span>
        <div className="spacer" />
        <select
          value={sort}
          onChange={(e) => {
            setSort(e.target.value as SortKey);
            localStorage.setItem(SORT_STORAGE, e.target.value);
          }}
        >
          {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
            <option key={k} value={k}>
              {SORT_LABEL[k]}
            </option>
          ))}
        </select>
        <button className="primary" onClick={() => nav.openPage(store.createPage())}>
          ＋ 新規ページ
        </button>
      </div>
      <ConflictSummary />
      <div className="card-grid">
        {pinned.map((p) => (
          <PageCard key={p.path} page={p} pinned />
        ))}
        {rest.map((p) => (
          <PageCard key={p.path} page={p} />
        ))}
      </div>
      {pages.length === 0 && <p className="muted center">まだページがありません。「新規ページ」から始めましょう。</p>}
    </div>
  );
}
