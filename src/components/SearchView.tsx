import { Fragment } from 'react';
import { useNav, wantsNewTab } from '../app/nav';
import { useStore } from '../app/store';
import { PageCard } from './PageCard';

function highlight(text: string, terms: string[]) {
  if (terms.length === 0) return text;
  const re = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return text.split(re).map((part, i) => (i % 2 === 1 ? <mark key={i}>{part}</mark> : <Fragment key={i}>{part}</Fragment>));
}

export function SearchView({ query }: { query: string }) {
  const store = useStore();
  const nav = useNav();
  const hits = store.index.search(query);
  const terms = query.split(/\s+/).filter(Boolean);
  const titleHits = hits.filter((h) => h.titleMatch);
  const exact = store.exists(query.trim());

  return (
    <div className="view search">
      <div className="home-header">
        <h1>「{query}」の検索結果</h1>
        <span className="muted">{hits.length} 件</span>
        <div className="spacer" />
        {query.trim() && !exact && (
          <button className="primary" onClick={() => nav.openPage(query.trim())}>
            「{query.trim()}」を作成
          </button>
        )}
      </div>
      {titleHits.length > 0 && (
        <div className="card-grid">
          {titleHits.map((h) => (
            <PageCard key={h.page.path} page={h.page} />
          ))}
        </div>
      )}
      <div className="search-results">
        {hits.map((h) => (
          <div key={h.page.path} className="ref">
            <a className="link" onClick={(e) => nav.openPage(h.page.title, wantsNewTab(e))}>
              {highlight(h.page.title, terms)}
            </a>
            {h.snippets.map((s, i) => (
              <div key={i} className="ref-context">
                {highlight(s, terms)}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
