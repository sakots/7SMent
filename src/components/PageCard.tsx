import { summarize, type PageSummary } from '../core/parser';
import type { Page } from '../core/vault';
import { store } from '../app/store';
import { useNav, wantsNewTab } from '../app/nav';

const summaries = new WeakMap<Page, PageSummary>();

function summaryOf(page: Page): PageSummary {
  let s = summaries.get(page);
  if (!s) {
    s = summarize(page.content);
    summaries.set(page, s);
  }
  return s;
}

/** Scrapbox 風のページカード（タイトル + サムネイル or 冒頭テキスト） */
export function PageCard({ page, pinned }: { page: Page; pinned?: boolean }) {
  const nav = useNav();
  const summary = summaryOf(page);
  const image = summary.image ? store.assetUrl(summary.image) : undefined;
  return (
    <button
      className={`card${pinned ? ' pinned' : ''}`}
      onClick={(e) => nav.openPage(page.title, wantsNewTab(e))}
      onAuxClick={(e) => e.button === 1 && nav.openPage(page.title, true)}
      title={page.title}
    >
      <div className="card-title">{page.title}</div>
      {image ? (
        <img className="card-image" src={image} alt="" loading="lazy" />
      ) : (
        <div className="card-body">
          {summary.lines.map((l, i) => (
            <div key={i}>{l}</div>
          ))}
        </div>
      )}
    </button>
  );
}

/** 未作成ページのカード（2-hop の中継点など） */
export function EmptyCard({ title }: { title: string }) {
  const nav = useNav();
  return (
    <button className="card empty" onClick={(e) => nav.openPage(title, wantsNewTab(e))} title={`${title}（未作成）`}>
      <div className="card-title">{title}</div>
      <div className="card-body muted">未作成のページ</div>
    </button>
  );
}
