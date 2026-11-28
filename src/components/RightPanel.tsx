import { useMemo, useState } from 'react';
import { useNav, wantsNewTab } from '../app/nav';
import { useStore } from '../app/store';
import { analyzeLines, headings, plainLine } from '../core/parser';
import { REVEAL_EVENT, type RevealDetail } from '../editor/Editor';
import { GraphCanvas } from './GraphCanvas';

type PanelTab = 'backlinks' | 'outgoing' | 'outline' | 'graph';

const TAB_LABEL: Record<PanelTab, string> = {
  backlinks: 'リンク元',
  outgoing: 'リンク先',
  outline: 'アウトライン',
  graph: 'グラフ',
};

function contextLine(line: string): string {
  return plainLine(line, analyzeLines([line])[0]) || line.trim();
}

/** Obsidian の右サイドバー相当 */
export function RightPanel({ title }: { title: string }) {
  const store = useStore();
  const nav = useNav();
  const [tab, setTab] = useState<PanelTab>('backlinks');
  const version = store.getVersion();
  const page = store.page(title);

  const backlinks = store.index.backlinks(title);
  const mentions = tab === 'backlinks' ? store.index.unlinkedMentions(page?.title ?? title) : [];
  const outgoing = store.index.outgoing(title);
  const outline = page ? headings(page.content) : [];
  const graph = useMemo(() => (tab === 'graph' ? store.index.local(title, 2) : null), [tab, title, version, store]);

  const reveal = (line: number) =>
    window.dispatchEvent(new CustomEvent<RevealDetail>(REVEAL_EVENT, { detail: { title: page?.title ?? title, line } }));

  return (
    <aside className="right-panel">
      <div className="panel-tabs">
        {(Object.keys(TAB_LABEL) as PanelTab[]).map((k) => (
          <button key={k} className={k === tab ? 'active' : ''} onClick={() => setTab(k)}>
            {TAB_LABEL[k]}
            {k === 'backlinks' && backlinks.length > 0 && <span className="badge">{backlinks.length}</span>}
          </button>
        ))}
      </div>
      <div className="panel-body">
        {tab === 'backlinks' && (
          <>
            {backlinks.length === 0 && <p className="muted">このページへのリンクはまだありません</p>}
            {backlinks.map((b) => (
              <div key={b.page.path} className="ref">
                <a className="link" onClick={(e) => nav.openPage(b.page.title, wantsNewTab(e))}>
                  {b.page.title}
                </a>
                {b.lines.map((l, i) => (
                  <div key={i} className="ref-context">
                    {contextLine(l)}
                  </div>
                ))}
              </div>
            ))}
            {mentions.length > 0 && (
              <>
                <h4>未リンクの言及</h4>
                {mentions.map((b) => (
                  <div key={b.page.path} className="ref">
                    <a className="link" onClick={(e) => nav.openPage(b.page.title, wantsNewTab(e))}>
                      {b.page.title}
                    </a>
                    {b.lines.map((l, i) => (
                      <div key={i} className="ref-context">
                        {contextLine(l)}
                      </div>
                    ))}
                  </div>
                ))}
              </>
            )}
          </>
        )}
        {tab === 'outgoing' && (
          <>
            {outgoing.length === 0 && <p className="muted">リンクはありません</p>}
            <ul className="plain-list">
              {outgoing.map((o) => (
                <li key={o.key}>
                  <a className={o.exists ? 'link' : 'link empty'} onClick={(e) => nav.openPage(o.title, wantsNewTab(e))}>
                    {o.tag ? '#' : ''}
                    {o.title}
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
        {tab === 'outline' && (
          <>
            {outline.length === 0 && <p className="muted">見出しはありません</p>}
            <ul className="plain-list outline">
              {outline.map((h) => (
                <li key={h.line} style={{ paddingLeft: `${(h.level - 1) * 0.9}em` }}>
                  <a onClick={() => reveal(h.line)}>{h.text}</a>
                </li>
              ))}
            </ul>
          </>
        )}
        {tab === 'graph' && graph && (
          <div className="local-graph">
            <GraphCanvas data={graph} current={title} onOpen={(t, newTab) => nav.openPage(t, newTab)} compact />
          </div>
        )}
      </div>
    </aside>
  );
}
