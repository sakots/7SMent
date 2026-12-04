import { useEffect, useRef, useState } from 'react';
import { deletePageWithConfirm } from '../app/actions';
import { useNav } from '../app/nav';
import { useStore } from '../app/store';
import { toast } from '../app/toast';
import { sanitizeTitle } from '../core/title';
import { Editor, FOCUS_EVENT } from '../editor/Editor';
import type { PreviewContext } from '../editor/livePreview';
import { PageConflicts } from './ConflictPanel';
import { EmptyCard, PageCard } from './PageCard';

const dateFormat = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'short' });

/** F2: 開いているページの名前の欄にカーソルを移し、全選択する */
export const RENAME_EVENT = '7sment:rename-page';
/** 開いているページをフォルダへ移す（App が移動先を選ぶ画面を開く） */
export const MOVE_PAGE_EVENT = '7sment:move-page';

export function PageView({ title }: { title: string }) {
  const store = useStore();
  const nav = useNav();
  const page = store.page(title);
  const displayTitle = page?.title ?? sanitizeTitle(title);
  const [draft, setDraft] = useState(displayTitle);
  const titleInput = useRef<HTMLInputElement>(null);

  useEffect(() => setDraft(displayTitle), [displayTitle]);

  // 新規作成直後はタイトルを全選択（Scrapbox と同じくすぐ名前を打てる）
  useEffect(() => {
    const input = titleInput.current;
    if (!input || !store.consumeJustCreated(displayTitle)) return;
    // 直後の setDraft による value 更新で選択が外れないよう先に値を入れておく
    input.value = displayTitle;
    input.focus();
    input.select();
  }, [store, displayTitle]);

  useEffect(() => {
    const onRename = () => {
      titleInput.current?.focus();
      titleInput.current?.select();
    };
    window.addEventListener(RENAME_EVENT, onRename);
    return () => window.removeEventListener(RENAME_EVENT, onRename);
  }, []);

  const ctx: PreviewContext = {
    exists: (t) => store.exists(t),
    navigate: (t, newTab) => nav.openPage(t, newTab),
    openUrl: (u) => window.open(u, '_blank', 'noopener'),
    assetUrl: (r) => store.assetUrl(r),
    saveImage: (d, n) => store.addImage(d, n),
    titles: () => store.titles(),
  };

  /** 名前の変更中（終わるまで、もう一度決定したり入力したりさせない） */
  const [renaming, setRenaming] = useState(false);
  const renamingNow = useRef(false);

  const commitTitle = async () => {
    if (renamingNow.current) return;
    const next = sanitizeTitle(draft);
    if (!next || next === displayTitle) {
      setDraft(displayTitle);
      return;
    }
    if (!page) {
      // 未作成ページはタイトルを変えるだけ
      nav.openPage(next);
      return;
    }
    renamingNow.current = true;
    setRenaming(true);
    const err = await store.renamePage(page.title, next);
    renamingNow.current = false;
    setRenaming(false);
    if (err) {
      toast(err, true);
      setDraft(displayTitle);
    }
  };

  const direct = store.index.direct(displayTitle);
  const twoHop = store.index.twoHop(displayTitle);
  const pinned = store.isPinned(displayTitle);

  return (
    <div className="view page">
      <div className="page-head">
        <input
          ref={titleInput}
          className="page-title"
          value={draft}
          readOnly={renaming}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void commitTitle()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void commitTitle().then(() => window.dispatchEvent(new Event(FOCUS_EVENT)));
            }
            if (e.key === 'Escape') setDraft(displayTitle);
          }}
          spellCheck={false}
        />
        <div className="page-actions">
          {page && (
            <>
              <button className={`icon-button${pinned ? ' on' : ''}`} title={pinned ? 'ピン留めを外す' : 'ピン留め'} onClick={() => store.togglePin(page.title)}>
                📌
              </button>
              <button className="icon-button" title="フォルダへ移動" onClick={() => window.dispatchEvent(new Event(MOVE_PAGE_EVENT))}>
                📂
              </button>
              <button className="icon-button" title="削除" onClick={() => void deletePageWithConfirm(nav, page.title)}>
                🗑
              </button>
            </>
          )}
        </div>
      </div>
      <div className="page-meta muted">
        {page ? (
          <>
            作成 {dateFormat.format(page.created)} ・ 更新 {dateFormat.format(page.updated)} ・ {page.path}
          </>
        ) : (
          '未作成のページ — 書き始めると作成されます'
        )}
      </div>

      {page && <PageConflicts path={page.path} content={page.content} />}

      <Editor
        title={displayTitle}
        content={page?.content ?? ''}
        version={store.getVersion()}
        external={page ? store.externalRevision(page.path) : 0}
        ctx={ctx}
        onChange={(c, base) => store.savePage(displayTitle, c, base)}
      />

      {(direct.length > 0 || twoHop.length > 0) && (
        <section className="related">
          {direct.length > 0 && (
            <>
              <h3 className="related-head">リンク</h3>
              <div className="card-grid">
                {direct.map((p) => (
                  <PageCard key={p.path} page={p} />
                ))}
              </div>
            </>
          )}
          {twoHop.map((group) => (
            <div key={group.via.key}>
              <h3 className="related-head">
                <span className="muted">2-hop:</span>{' '}
                <a className={group.via.exists ? 'link' : 'link empty'} onClick={(e) => nav.openPage(group.via.title, e.ctrlKey || e.metaKey)}>
                  {group.via.tag ? '#' : ''}
                  {group.via.title}
                </a>
              </h3>
              <div className="card-grid">
                {group.via.exists ? null : <EmptyCard title={group.via.title} />}
                {group.pages.map((p) => (
                  <PageCard key={p.path} page={p} />
                ))}
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
