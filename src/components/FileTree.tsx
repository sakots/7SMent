import { type DragEvent, useEffect, useRef, useState } from 'react';
import { newPage } from '../app/actions';
import { useNav, wantsNewTab } from '../app/nav';
import { useStore } from '../app/store';
import { toast } from '../app/toast';
import { folderName, isInside, normalizeFolder, parentFolder } from '../core/folders';
import { dirOf, titleKey } from '../core/title';
import type { Page } from '../core/vault';

const COLLAPSED_KEY = '7sment.collapsedFolders';
/** ドラッグ中のページのタイトル */
const PAGE_MIME = 'application/x-7sment-page';
const FOLDER_MIME = 'application/x-7sment-folder';

type Editing = { kind: 'new'; parent: string } | { kind: 'rename'; dir: string } | null;
type DropTarget = { dir: string; edge: 'inside' | 'before' | 'after' };
type Placement = { dir: string; parent: string };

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

/** Obsidian のファイル一覧のような、フォルダの木 */
export function FileTree({ currentKey }: { currentKey: string }) {
  const store = useStore();
  const nav = useNav();
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]') as string[]));
  /** 新しいページ・フォルダを作る場所 */
  const [selected, setSelected] = useState('');
  const [editing, setEditing] = useState<Editing>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const draggedFolder = useRef('');
  const moving = useRef(false);

  useEffect(() => {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed]));
  }, [collapsed]);
  const setOpen = (dir: string, open: boolean) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (open) next.delete(dir);
      else next.add(dir);
      return next;
    });
  };

  const subdirs = store.folderChildren();
  const pagesIn = new Map<string, Page[]>();
  for (const p of store.index.pages.values()) pagesIn.set(dirOf(p.path), [...(pagesIn.get(dirOf(p.path)) ?? []), p]);

  const updateCollapsedPaths = (from: string, to: string, openParent?: string) => {
    setCollapsed((prev) => {
      const next = new Set([...prev].map((dir) => dir.startsWith(from) ? to + dir.slice(from.length) : dir));
      if (openParent) next.delete(openParent);
      return next;
    });
  };

  const move = async (dir: string, parent: string, before: string | null) => {
    if (moving.current) return;
    moving.current = true;
    try {
      const err = await store.moveFolder(dir, parent, before);
      if (err) return toast(err, true);
      const to = `${parent}${folderName(dir)}/`;
      updateCollapsedPaths(dir, to, parent);
      setSelected(to);
      setPlacement(null);
    } finally {
      moving.current = false;
    }
  };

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
      updateCollapsedPaths(dir, to);
      setSelected((prev) => prev.startsWith(dir) ? to + prev.slice(dir.length) : prev);
      setPlacement(null);
    });
  };
  const remove = (dir: string) => {
    if (!confirm(`フォルダ「${dir.slice(0, -1)}」を削除しますか？`)) return;
    void store.deleteFolder(dir).then((err) => {
      if (err) return toast(err, true);
      if (selected.startsWith(dir)) setSelected(parentFolder(dir));
      setPlacement(null);
    });
  };

  const folderDrop = (e: DragEvent, dir: string, row: boolean): DropTarget | null => {
    const from = draggedFolder.current;
    if (!from || isInside(dir, from) || moving.current) return null;
    if (!row) return { dir, edge: 'inside' };
    const bounds = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - bounds.top) / bounds.height;
    return { dir, edge: y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside' };
  };

  const dropProps = (dir: string, row = false, foldersOnly = false) => ({
    onDragOver: (e: DragEvent) => {
      const folder = e.dataTransfer.types.includes(FOLDER_MIME);
      if (!folder && (foldersOnly || !e.dataTransfer.types.includes(PAGE_MIME))) return;
      e.stopPropagation();
      const target = folder ? folderDrop(e, dir, row) : { dir, edge: 'inside' as const };
      setDropTarget((prev) => prev?.dir === target?.dir && prev?.edge === target?.edge ? prev : target);
      if (!target) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    },
    onDragLeave: (e: DragEvent) => {
      if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
      setDropTarget((prev) => prev?.dir === dir ? null : prev);
    },
    onDrop: (e: DragEvent) => {
      const from = e.dataTransfer.getData(FOLDER_MIME);
      const title = foldersOnly ? '' : e.dataTransfer.getData(PAGE_MIME);
      if (!from && !title) return;
      e.preventDefault();
      e.stopPropagation();
      setDropTarget(null);
      if (from) {
        const target = folderDrop(e, dir, row);
        if (!target || from !== draggedFolder.current) return;
        if (target.edge === 'inside') {
          void move(from, dir, null);
        } else {
          const parent = parentFolder(dir);
          const siblings = (subdirs.get(parent) ?? []).filter((f) => f !== from);
          const before = target.edge === 'before' ? dir : siblings[siblings.indexOf(dir) + 1] ?? null;
          void move(from, parent, before);
        }
      } else {
        if (dir) setOpen(dir, true);
        void store.movePage(title, dir).then((err) => err && toast(err, true));
      }
    },
  });

  const dropClass = (dir: string) => dropTarget?.dir !== dir ? '' :
    dropTarget.edge === 'inside' ? ' drop' : ` drop-${dropTarget.edge}`;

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
                className={`tree-folder${selected === sub ? ' selected' : ''}${dropClass(sub)}`}
                style={indent(depth)}
                title={sub.slice(0, -1)}
                draggable
                {...dropProps(sub, true)}
                onDragStart={(e) => {
                  draggedFolder.current = sub;
                  e.dataTransfer.setData(FOLDER_MIME, sub);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => {
                  draggedFolder.current = '';
                  setDropTarget(null);
                }}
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

  const placementSiblings = placement ? subdirs.get(placement.parent) ?? [] : [];

  return (
    <>
      <div className="tree-toolbar">
        <span className={`muted${dropClass('')}`} {...dropProps('', false, true)}
          title="新しいページ・フォルダを作る場所（直下に移すフォルダはここにドロップ）">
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
        <button
          className="icon-button"
          title="フォルダの位置を変える"
          disabled={!selected}
          onClick={() => setPlacement({ dir: selected, parent: parentFolder(selected) })}
        >
          ↕
        </button>
        <button className="icon-button" title="すべて閉じる" onClick={() => setCollapsed(new Set([...subdirs.values()].flat()))}>
          ⊟
        </button>
      </div>
      {placement && (
        <form
          className="tree-placement"
          onSubmit={(e) => {
            e.preventDefault();
            const before = new FormData(e.currentTarget).get('before') as string;
            void move(placement.dir, placement.parent, before || null);
          }}
        >
          <strong title={placement.dir}>{folderName(placement.dir)} の位置</strong>
          <label>
            移動先
            <select value={placement.parent} onChange={(e) => setPlacement({ ...placement, parent: e.target.value })}>
              <option value="">保管庫の直下</option>
              {store.folders().filter((dir) => !isInside(dir, placement.dir)).map((dir) => (
                <option key={dir} value={dir}>{dir.slice(0, -1)}</option>
              ))}
            </select>
          </label>
          <label>
            入れる位置
            <select name="before" key={`${placement.dir}:${placement.parent}`}
              defaultValue={placementSiblings[placementSiblings.indexOf(placement.dir) + 1] ?? ''}>
              {placementSiblings.filter((dir) => dir !== placement.dir).map((dir) => (
                <option key={dir} value={dir}>{folderName(dir)} の前</option>
              ))}
              <option value="">末尾</option>
            </select>
          </label>
          <div className="tree-placement-buttons">
            <button type="submit">移動</button>
            <button type="button" onClick={() => setPlacement(null)}>キャンセル</button>
          </div>
        </form>
      )}
      <ul
        className={`tree scroll${dropClass('')}`}
        {...dropProps('')}
        onClick={(e) => e.target === e.currentTarget && setSelected('')}
      >
        {renderDir('', 0)}
      </ul>
    </>
  );
}
