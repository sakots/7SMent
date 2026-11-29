import { useState } from 'react';
import { useNav } from '../app/nav';
import { type Conflict, useStore } from '../app/store';
import { LOCAL_CONFLICT_DEVICE } from '../core/conflict';
import { diffLines } from '../core/diff';
import { titleFromPath } from '../core/title';

const dateFormat = new Intl.DateTimeFormat('ja-JP', { dateStyle: 'medium', timeStyle: 'medium' });

function describe(c: Conflict): string {
  const who = c.device === LOCAL_CONFLICT_DEVICE ? '7SMent が保存した、この端末か別の端末での編集' : `端末 ${c.device} での編集`;
  return `${dateFormat.format(c.time)} ・ ${who}`;
}

/** 競合した版 1 つ分: 差分の表示と、採用 / 破棄 */
function ConflictItem({ conflict, current }: { conflict: Conflict; current: string | undefined }) {
  const store = useStore();
  const [open, setOpen] = useState(false);
  const lines = open && current !== undefined ? diffLines(current, conflict.content) : null;

  const discard = () => {
    if (confirm('この競合した版を削除しますか？（元に戻せません）')) void store.resolveConflict(conflict.path, false);
  };
  const adopt = () => {
    const note = current === undefined ? 'この版でページを作り直します。' : '今のページの内容はこの版で置き換わります。';
    if (confirm(`${note}よろしいですか？`)) void store.resolveConflict(conflict.path, true);
  };

  return (
    <div className="conflict-item">
      <div className="conflict-row">
        <span className="conflict-when">{describe(conflict)}</span>
        <div className="spacer" />
        {current !== undefined && <button onClick={() => setOpen((o) => !o)}>{open ? '差分を閉じる' : '差分を見る'}</button>}
        <button onClick={adopt}>{current === undefined ? 'ページとして復元' : 'この版を採用'}</button>
        <button onClick={discard}>破棄</button>
      </div>
      {lines && (
        <pre className="conflict-diff">
          {lines.map((l, i) => (
            <div key={i} className={`diff-${l.type}`}>
              {l.type === 'add' ? '+ ' : l.type === 'del' ? '- ' : '  '}
              {l.text || ' '}
            </div>
          ))}
        </pre>
      )}
    </div>
  );
}

/** ページの上に出す: このページに競合した版があるとき */
export function PageConflicts({ path, content }: { path: string; content: string }) {
  const store = useStore();
  const conflicts = store.conflictsOf(path);
  if (conflicts.length === 0) return null;
  return (
    <div className="conflict-box">
      <strong>⚠ 同期の競合</strong>
      <p className="muted">
        別の端末と同時に編集されたため、このページにはもう 1 つの版があります。差分（- 今のページ / + 競合した版）を見て、採用するか破棄してください。
        必要な部分だけを残すときは、差分から本文にコピーしてから破棄します。
      </p>
      {conflicts.map((c) => (
        <ConflictItem key={c.path} conflict={c} current={content} />
      ))}
    </div>
  );
}

/** ページ一覧の上に出す: 競合の一覧（元のページが無いものはここで復元 / 破棄） */
export function ConflictSummary() {
  const store = useStore();
  const nav = useNav();
  if (store.conflicts.size === 0) return null;
  const orphans = store.orphanConflicts();
  const pages = new Map<string, number>();
  for (const c of store.conflicts.values()) {
    if (!orphans.includes(c)) pages.set(c.original, (pages.get(c.original) ?? 0) + 1);
  }
  return (
    <div className="conflict-box">
      <strong>⚠ 同期の競合が {store.conflicts.size} 件あります</strong>
      <ul className="plain-list">
        {[...pages].map(([path, n]) => {
          const title = store.pageAt(path)?.title ?? titleFromPath(path);
          return (
            <li key={path}>
              <a className="link" onClick={() => nav.openPage(title)}>
                {title}
              </a>
              {n > 1 && <span className="muted"> （{n} 件）</span>}
            </li>
          );
        })}
      </ul>
      {orphans.length > 0 && (
        <>
          <p className="muted">元のページが削除・改名されている競合:</p>
          {orphans.map((c) => (
            <div key={c.path}>
              <div className="conflict-orphan">{c.path}</div>
              <ConflictItem conflict={c} current={undefined} />
            </div>
          ))}
        </>
      )}
    </div>
  );
}
