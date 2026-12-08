import { beforeEach, describe, expect, it } from 'vitest';
import { parseMeta } from '../storage/meta';
import type { FileStat, StoredFile, VaultListing, VaultMeta, VaultStorage } from '../storage/types';

// store は読み込み時に window.setTimeout などを使う。Node には window が無いので、読み込む前に用意する（静的 import だと先に評価される）
(globalThis as unknown as { window: unknown }).window = globalThis;
const { store } = await import('./store');

/** Syncthing で同期しているフォルダの代わり。touch は他の端末からの書き込み */
class MemStorage implements VaultStorage {
  readonly kind = 'fs' as const;
  readonly name = 'mem';
  files = new Map<string, { content: string; updated: number }>();
  assets = new Map<string, Blob>();
  clock = 1000;
  touch(path: string, content: string) {
    this.files.set(path, { content, updated: ++this.clock });
  }
  async loadAll(): Promise<VaultListing<StoredFile>> {
    const l = await this.list();
    return { ...l, files: l.files.map((f) => ({ ...f, content: this.files.get(f.path)!.content })) };
  }
  async list(): Promise<VaultListing<FileStat>> {
    const files = [...this.files].filter(([p]) => p.endsWith('.md')).map(([path, f]) => ({ path, updated: f.updated }));
    return { files, assets: [...this.assets.keys()], metaUpdated: this.files.get('.7sment.json')?.updated };
  }
  async read(paths: string[]) {
    return paths.map((p) => this.files.get(p)?.content ?? null);
  }
  async write(path: string, content: string) {
    this.touch(path, content);
  }
  async writeAsset(path: string, blob: Blob) {
    this.assets.set(path, blob);
  }
  async removeAsset(path: string) {
    this.assets.delete(path);
  }
  async remove(path: string) {
    this.files.delete(path);
  }
  async readMeta() {
    return parseMeta(this.files.get('.7sment.json')?.content);
  }
  async writeMeta(meta: VaultMeta) {
    this.touch('.7sment.json', JSON.stringify(meta));
  }
  async readAsset(path: string) {
    return this.assets.get(path) ?? null;
  }
}

let mem: MemStorage;
/** 保管庫を開く処理（private）を、ファイル選択なしで呼ぶためのテスト用の入口 */
const internals = store as unknown as { load(s: VaultStorage): Promise<void> };

beforeEach(async () => {
  mem = new MemStorage();
  mem.touch('A.md', 'one\ntwo');
  mem.touch('B.md', 'bee');
  await internals.load(mem);
});

describe('sync', () => {
  it('他の端末の変更を取り込み、外部変更として印を付ける', async () => {
    mem.touch('A.md', 'one\nTWO');
    await store.refreshFromDisk();
    expect(store.page('A')!.content).toBe('one\nTWO');
    expect(store.externalRevision('A.md')).toBe(1);
  });

  it('保存前に他の端末で変わっていたら上書きせず競合に残す', async () => {
    mem.touch('A.md', 'remote');
    store.savePage('A', 'local', 0);
    await store.flush();
    expect(mem.files.get('A.md')!.content).toBe('remote');
    expect(store.page('A')!.content).toBe('remote');
    const conflicts = store.conflictsOf('A.md');
    expect(conflicts.map((c) => c.content)).toEqual(['local']);
    expect(mem.files.get(conflicts[0].path)!.content).toBe('local');
  });

  it('古い内容への入力は競合として残し、ページは変えない', async () => {
    mem.touch('A.md', 'remote');
    await store.refreshFromDisk();
    store.savePage('A', 'one\ntwo!', 0);
    expect(store.page('A')!.content).toBe('remote');
    expect(store.conflictsOf('A.md').map((c) => c.content)).toEqual(['one\ntwo!']);
  });

  it('普通の編集はそのまま保存される', async () => {
    store.savePage('A', 'edited', 0);
    await store.flush();
    expect(mem.files.get('A.md')!.content).toBe('edited');
    expect(store.conflicts.size).toBe(0);
    await store.refreshFromDisk();
    expect(store.page('A')!.content).toBe('edited');
  });

  it('他の端末で消えたページは消え、Syncthing の競合ファイルはページにならない', async () => {
    mem.files.delete('B.md');
    mem.touch('A.sync-conflict-20261129-101530-ABCDEFG.md', 'theirs');
    await store.refreshFromDisk();
    expect(store.exists('B')).toBe(false);
    expect(store.titles().sort()).toEqual(['A']);
    expect(store.conflictsOf('A.md')).toHaveLength(1);
    await store.resolveConflict('A.sync-conflict-20261129-101530-ABCDEFG.md', true);
    await store.flush();
    expect(mem.files.get('A.md')!.content).toBe('theirs');
    expect(mem.files.has('A.sync-conflict-20261129-101530-ABCDEFG.md')).toBe(false);
  });

  it('ピン留めは両方の端末の変更をまとめる', async () => {
    store.togglePin('A');
    mem.touch('.7sment.json', JSON.stringify({ pinned: ['b'], created: { b: 5 } }));
    await store.flush();
    const meta = JSON.parse(mem.files.get('.7sment.json')!.content) as VaultMeta;
    expect(meta.pinned.sort()).toEqual(['a', 'b']);
    expect(meta.created.b).toBe(5);
  });

  it('両方の端末で作った空の今日のノートは、フォルダ上の版を採用する', async () => {
    store.ensurePage('2026-11-29');
    mem.touch('2026-11-29.md', 'from phone');
    await store.flush();
    expect(mem.files.get('2026-11-29.md')!.content).toBe('from phone');
    expect(store.page('2026-11-29')!.content).toBe('from phone');
    expect(store.conflicts.size).toBe(0);
  });

  it('.7sment.json の形が違っても（{}・壊れた JSON）保管庫を開ける', async () => {
    for (const meta of ['{}', '{"pinned":"a","created":[1]}', '{broken']) {
      mem.touch('.7sment.json', meta);
      await internals.load(mem);
      expect(store.status).toBe('ready');
      expect(store.titles().sort()).toEqual(['A', 'B']);
    }
  });
});

describe('folders', () => {
  it('作ったフォルダは空でも残り、.7sment.json に保存される', async () => {
    expect(store.createFolder('メモ/日記/')).toBeNull();
    expect(store.folders()).toEqual(['メモ/', 'メモ/日記/']);
    expect(store.createFolder('メモ/')).toMatch(/既にあります/);
    await store.flush();
    expect((JSON.parse(mem.files.get('.7sment.json')!.content) as VaultMeta).folders.sort()).toEqual(['メモ/', 'メモ/日記/']);
  });

  it('ページを移すとファイルが移り、タイトルとリンクはそのまま', async () => {
    store.savePage('B', 'see [[A]]', 0);
    expect(await store.movePage('A', 'sub/')).toBeNull();
    await store.flush();
    expect(mem.files.has('A.md')).toBe(false);
    expect(mem.files.get('sub/A.md')!.content).toBe('one\ntwo');
    expect(store.page('A')!.path).toBe('sub/A.md');
    expect(store.index.backlinks('A').map((b) => b.page.title)).toEqual(['B']);
    // 他の端末からの変更の確認でも消えない
    await store.refreshFromDisk();
    expect(store.page('A')!.path).toBe('sub/A.md');
  });

  it('移動先に同じ名前のファイルがあれば移さない', async () => {
    mem.touch('sub/A.md', 'other');
    await internals.load(mem);
    expect(await store.movePage('A', 'sub/')).toMatch(/同じ名前/);
    expect(mem.files.get('A.md')!.content).toBe('one\ntwo');
  });

  it('フォルダの名前を変えると中のページと下のフォルダも移る', async () => {
    store.createFolder('old/inner/');
    await store.movePage('A', 'old/');
    await store.movePage('B', 'old/inner/');
    expect(await store.renameFolder('old/', 'new/')).toBeNull();
    await store.flush();
    expect([...mem.files.keys()].filter((p) => p.endsWith('.md')).sort()).toEqual(['new/A.md', 'new/inner/B.md']);
    expect(store.folders()).toEqual(['new/', 'new/inner/']);
    expect(await store.renameFolder('new/', 'new/inner/x/')).toMatch(/自分の中/);
  });

  it('並べ替えはページのパスを変えず、改名して開き直しても維持される', async () => {
    mem.touch('alpha/A.md', 'one\ntwo');
    mem.files.delete('A.md');
    await internals.load(mem);
    store.createFolder('beta/');
    store.createFolder('gamma/');

    expect(await store.moveFolder('gamma/', '', 'alpha/')).toBeNull();
    expect(await store.renameFolder('gamma/', 'zeta/')).toBeNull();
    await store.flush();
    await internals.load(mem);

    expect(store.folderChildren().get('')).toEqual(['zeta/', 'alpha/', 'beta/']);
    expect(store.page('A')!.path).toBe('alpha/A.md');
    expect(mem.files.get('alpha/A.md')?.content).toBe('one\ntwo');
  });

  it('親を変えると子フォルダの並び・ページ・画像ごと指定位置へ移る', async () => {
    store.createFolder('source/a/');
    store.createFolder('source/z/');
    store.createFolder('dest/a/');
    store.createFolder('dest/z/');
    await store.movePage('A', 'source/z/');
    mem.assets.set('source/z/photo.png', new Blob(['photo']));
    await store.flush();
    await internals.load(mem);

    expect(await store.moveFolder('source/z/', 'source/', 'source/a/')).toBeNull();
    expect(await store.moveFolder('source/', 'source/z/')).toMatch(/自分の中/);
    expect(await store.moveFolder('source/', 'dest/', 'dest/z/')).toBeNull();
    await store.flush();
    await internals.load(mem);

    expect(store.folderChildren().get('dest/')).toEqual(['dest/a/', 'dest/source/', 'dest/z/']);
    expect(store.folderChildren().get('dest/source/')).toEqual(['dest/source/z/', 'dest/source/a/']);
    expect(store.page('A')!.path).toBe('dest/source/z/A.md');
    expect(mem.files.has('source/z/A.md')).toBe(false);
    expect(await mem.assets.get('dest/source/z/photo.png')?.text()).toBe('photo');
    expect(mem.assets.has('source/z/photo.png')).toBe(false);

    store.createFolder('source/');
    expect(await store.moveFolder('dest/source/', '')).toMatch(/既にあります/);
    expect(store.page('A')!.path).toBe('dest/source/z/A.md');
    await store.flush();
  });

  it('同期で別階層の並べ替えを受け取っても、保存前の並べ替えが残る', async () => {
    store.createFolder('a/x/');
    store.createFolder('a/y/');
    store.createFolder('b/');
    await store.flush();

    expect(await store.moveFolder('a/y/', 'a/', 'a/x/')).toBeNull();
    const disk = (await mem.readMeta())!;
    await mem.writeMeta({ ...disk, folderOrder: { '': ['b/', 'a/'] } });
    await store.refreshFromDisk();
    await store.flush();
    await internals.load(mem);

    expect(store.folderChildren().get('')).toEqual(['b/', 'a/']);
    expect(store.folderChildren().get('a/')).toEqual(['a/y/', 'a/x/']);
  });

  it('中身のあるフォルダは削除できず、空なら削除できる', async () => {
    store.createFolder('full/');
    store.createFolder('empty/');
    await store.movePage('A', 'full/');
    expect(await store.deleteFolder('full/')).toMatch(/削除できません/);
    expect(await store.deleteFolder('empty/')).toBeNull();
    expect(store.folders()).toEqual(['full/']);
  });

  it('他の端末で作ったフォルダとこの端末で作ったフォルダをまとめる', async () => {
    store.createFolder('here/');
    mem.touch('.7sment.json', JSON.stringify({ pinned: [], created: {}, folders: ['there/'] }));
    await store.flush();
    expect((JSON.parse(mem.files.get('.7sment.json')!.content) as VaultMeta).folders.sort()).toEqual(['here/', 'there/']);
  });
});
