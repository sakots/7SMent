import { type DragEvent, useRef, useState } from 'react';
import { newPage } from '../app/actions';
import { useNav, wantsNewTab } from '../app/nav';
import { useStore } from '../app/store';
import { toast } from '../app/toast';
import { folderName, normalizeFolder, parentFolder } from '../core/folders';
import { dirOf, titleKey } from '../core/title';
import type { Page } from '../core/vault';

const COLLAPSED_KEY = '7sment.collapsedFolders';
/** ドラッグ中のページのタイトル */
const PAGE_MIME = 'application/x-7sment-page';

type Editing = { kind: 'new'; parent: string } | { kind: 'rename'; dir: string } | null;

/** フォルダ名の入力欄。Enter・フォーカスが外れたときに決定、Esc で取り消し */
function NameInput({ initial, onSubmit, onCancel }: { initial: string; onSubmit(name: string): void; onCancel(): void }) {
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    if (name?.trim()) onSubmit(name);
    else onCancel();
  };
  return (
    <input
      className="tree-input"
      autoFocus
      defaultValue={initial}
      placeholder="フォルダ名"
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') finish(e.currentTarget.value);
        else if (e.key === 'Escape') finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}

/** Obsidian のファイル一覧のような、フォルダの木（開閉・新規フォルダ・名前変更・削除・ドラッグで移動） */
export function FileTree({ currentKey }: { currentKey: string }) {
  const store = useStore();
  const nav = useNav();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]') as string[]));
  /** 新しいページ・フォルダを作る場所 */
  const [selected, setSelected] = useState('');
  const [editing, setEditing] = useState<Editing>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const saveCollapsed = (next: Set<string>) => {
    setCollapsed(next);
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
  };
  const setOpen = (dir: string, open: boolean) => {
    const next = new Set(collapsed);
    if (open) next.delete(dir);
    else next.add(dir);
    saveCollapsed(next);
  };

  const folders = store.folders();
  const subdirs = new Map<string, string[]>();
  const pagesIn = new Map<string, Page[]>();
  for (const f of folders) subdirs.set(parentFolder(f), [...(subdirs.get(parentFolder(f)) ?? []), f]);
  for (const p of store.index.pages.values()) pagesIn.set(dirOf(p.path), [...(pagesIn.get(dirOf(p.path)) ?? []), p]);

  const createIn = (parent: string, name: string) => {
    const rel = normalizeFolder(name);
    if (!rel) return;
    const dir = parent + rel;
    const err = store.createFolder(dir);
    if (err) return toast(err, true);
    setSelected(dir);
    if (parent) setOpen(parent, true);
  };
  const rename = (dir: string, name: string) => {
    const rel = normalizeFolder(name);
    if (!rel) return;
    const to = parentFolder(dir) + rel;
    void store.renameFolder(dir, to).then((err) => {
      if (err) return toast(err, true);
      if (selected === dir) setSelected(to);
    });
  };
  const remove = (dir: string) => {
    if (!confirm(`フォルダ「${dir.slice(0, -1)}」を削除しますか？`)) return;
    void store.deleteFolder(dir).then((err) => {
      if (err) return toast(err, true);
      if (selected.startsWith(dir)) setSelected(parentFolder(dir));
    });
  };

  const dropProps = (dir: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(PAGE_MIME)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      setDropTarget(dir);
    },
    onDragLeave: () => setDropTarget((t) => (t === dir ? null : t)),
    onDrop: (e: DragEvent) => {
      const title = e.dataTransfer.getData(PAGE_MIME);
      if (!title) return;
      e.preventDefault();
      e.stopPropagation();
      setDropTarget(null);
      if (dir) setOpen(dir, true);
      void store.movePage(title, dir).then((err) => err && toast(err, true));
    },
  });

  const indent = (depth: number) => ({ paddingLeft: 8 + depth * 14 });

  const renderDir = (dir: string, depth: number) => (
    <>
      {editing?.kind === 'new' && editing.parent === dir && (
        <li style={indent(depth)}>
          <NameInput
            initial=""
            onSubmit={(name) => {
              setEditing(null);
              createIn(dir, name);
            }}
            onCancel={() => setEditing(null)}
          />
        </li>
      )}
      {(subdirs.get(dir) ?? []).map((sub) => {
        const open = !collapsed.has(sub);
        return (
          // フォルダの行だけでなく、開いている中身（ページの行）の上に落としてもそのフォルダへ移す
          <li key={sub} {...dropProps(sub)}>
            {editing?.kind === 'rename' && editing.dir === sub ? (
              <div style={indent(depth)}>
                <NameInput
                  initial={folderName(sub)}
                  onSubmit={(name) => {
                    setEditing(null);
                    rename(sub, name);
                  }}
                  onCancel={() => setEditing(null)}
                />
              </div>
            ) : (
              <div
                className={`tree-folder${selected === sub ? ' selected' : ''}${dropTarget === sub ? ' drop' : ''}`}
                style={indent(depth)}
                title={sub.slice(0, -1)}
                onClick={() => {
                  setSelected(sub);
                  setOpen(sub, !open);
                }}
                onDoubleClick={() => setEditing({ kind: 'rename', dir: sub })}
              >
                <span className="tree-caret">{open ? '▾' : '▸'}</span>
                <span className="tree-folder-name">{folderName(sub)}</span>
                <span className="tree-actions">
                  <button
                    className="icon-button"
                    title="名前を変える"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditing({ kind: 'rename', dir: sub });
                    }}
                  >
                    ✏
                  </button>
                  <button
                    className="icon-button"
                    title="削除（空のときだけ）"
                    onClick={(e) => {
                      e.stopPropagation();
                      remove(sub);
                    }}
                  >
                    🗑
                  </button>
                </span>
              </div>
            )}
            {open && <ul className="tree">{renderDir(sub, depth + 1)}</ul>}
          </li>
        );
      })}
      {(pagesIn.get(dir) ?? [])
        .sort((a, b) => a.title.localeCompare(b.title, 'ja'))
        .map((p) => (
          <li key={p.path}>
            <a
              className={titleKey(p.title) === currentKey ? 'active' : ''}
              style={indent(depth + (dir ? 0.6 : 0))}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(PAGE_MIME, p.title);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={() => setDropTarget(null)}
              onClick={(e) => {
                setSelected(dir);
                nav.openPage(p.title, wantsNewTab(e));
              }}
              onAuxClick={(e) => e.button === 1 && nav.openPage(p.title, true)}
              title={p.path}
            >
              {p.title}
            </a>
          </li>
        ))}
    </>
  );

  return (
    <>
      <div className="tree-toolbar">
        <span className="muted" title="新しいページ・フォルダを作る場所（フォルダをクリックで選ぶ）">
          {selected ? `📁 ${selected.slice(0, -1)}` : '📁 /'}
        </span>
        <button className="icon-button" title="新規ページ（選んでいるフォルダに）" onClick={() => newPage(nav, selected)}>
          📝
        </button>
        <button
          className="icon-button"
          title="新規フォルダ（選んでいるフォルダの中に）"
          onClick={() => {
            if (selected) setOpen(selected, true);
            setEditing({ kind: 'new', parent: selected });
          }}
        >
          📁＋
        </button>
        <button className="icon-button" title="すべて閉じる" onClick={() => saveCollapsed(new Set(folders))}>
          ⊟
        </button>
      </div>
      <ul
        className={`tree scroll${dropTarget === '' ? ' drop' : ''}`}
        {...dropProps('')}
        onClick={(e) => e.target === e.currentTarget && setSelected('')}
      >
        {renderDir('', 0)}
      </ul>
    </>
  );
}
