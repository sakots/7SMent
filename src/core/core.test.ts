import { describe, expect, it } from 'vitest';
import { conflictPathFor, parseConflictPath } from './conflict';
import { diffLines } from './diff';
import { analyzeLines, extractLinks, plainLine, renameInContent, summarize } from './parser';
import { titleKey } from './title';
import { VaultIndex, type Page } from './vault';

const targets = (content: string) => extractLinks(content).map((l) => (l.tag ? `#${l.target}` : l.target));

describe('extractLinks', () => {
  it('Obsidian と Scrapbox の記法を同時に拾う', () => {
    expect(targets('[[A]] と [B] と #C と [[D|別名]] と [[E#見出し]] と [x](F.md)')).toEqual(['A', 'B', '#C', 'D', 'E', 'F']);
  });

  it('リンクではない角括弧・URL・装飾を除外する', () => {
    const content = [
      '- [ ] タスク',
      '[* 太字] [https://example.com ラベル] [ラベル https://example.com]',
      '[外部](https://example.com) ![](img.png) `[コード]`',
      'https://example.com/#anchor #123',
    ].join('\n');
    expect(targets(content)).toEqual([]);
  });

  it('装飾の中のリンクは拾う', () => {
    expect(targets('[* [[太字リンク]] #タグ]')).toEqual(['太字リンク', '#タグ']);
    expect(targets('**[[太字リンク]]** [/ #斜体タグ]')).toEqual(['太字リンク', '#斜体タグ']);
  });

  it('コードブロック・Scrapbox の code:・フロントマターは無視する', () => {
    const content = ['---', 'tags: [[X]]', '---', '```', '[[Y]]', '```', 'code:a.js', ' [Z]', '[[W]]'].join('\n');
    expect(targets(content)).toEqual(['W']);
  });
});

describe('analyzeLines', () => {
  it('インデントだけの行は Scrapbox 式の箇条書き、- はMarkdown の箇条書き', () => {
    const infos = analyzeLines(['\tindent', '\t- [x] done', '# 見出し', '#tag']);
    expect(infos.map((i) => [i.kind, i.level])).toEqual([
      ['indent', 1],
      ['list', 1],
      ['heading', 1],
      ['para', 0],
    ]);
    expect(infos[1].checked).toBe(true);
  });
});

describe('plainLine / summarize', () => {
  it('記号を取り除いて表示テキストにする', () => {
    const line = '- **太字** [[A|別名]] [B] [https://e.com ラベル] [* 強調]';
    expect(plainLine(line, analyzeLines([line])[0])).toBe('太字 別名 B ラベル 強調');
  });

  it('最初の画像をサムネイルにする', () => {
    expect(summarize('本文\n[https://e.com/a.png]\n![[b.png]]').image).toBe('https://e.com/a.png');
  });
});

describe('renameInContent', () => {
  it('記法を保ったまま全種類のリンクを書き換える', () => {
    const before = '[[old]] [[Old|別名]] [old] #old [x](old.md) [[older]] `[old]`';
    expect(renameInContent(before, 'Old', 'New Name')).toBe(
      '[[New Name]] [[New Name|別名]] [New Name] #New_Name [x](New%20Name.md) [[older]] `[old]`',
    );
  });

  it('アンダースコアと空白を同一視する', () => {
    expect(renameInContent('#my_page [my page]', 'My Page', 'X')).toBe('#X [X]');
  });
});

describe('VaultIndex', () => {
  const page = (title: string, content: string, updated = 0): Page => ({ title, path: `${title}.md`, content, created: 0, updated });

  it('バックリンクと 2-hop リンクを計算する', () => {
    const index = new VaultIndex();
    index.set(page('A', '[[Hub]] [Empty]'));
    index.set(page('B', '[Hub] #empty', 1));
    index.set(page('C', '[[A]]', 2));
    index.set(page('Hub', ''));

    expect(index.backlinks('hub').map((b) => b.page.title)).toEqual(['B', 'A']);
    expect(index.direct('A').map((p) => p.title)).toEqual(['C', 'Hub']);
    // A → Hub ← B、A → Empty（未作成）← B
    expect(index.twoHop('A').map((g) => [g.via.title, g.via.exists, g.pages.map((p) => p.title)])).toEqual([
      ['Hub', true, ['B']],
      ['Empty', false, ['B']],
    ]);
    expect(index.tags()).toEqual([{ title: 'empty', count: 1 }]);
  });

  it('更新時に古いリンクを外す', () => {
    const index = new VaultIndex();
    index.set(page('A', '[[B]]'));
    index.set(page('A', '[[C]]'));
    expect(index.backlinks('B')).toEqual([]);
    expect(index.backlinkKeys('C')).toEqual([titleKey('A')]);
  });
});

describe('parseConflictPath / conflictPathFor', () => {
  it('Syncthing の競合ファイル名から元のファイルと日時・端末を取り出す', () => {
    const c = parseConflictPath('sub/メモ.sync-conflict-20261129-101530-ABCDEFG.md');
    expect(c).toEqual({ original: 'sub/メモ.md', time: new Date(2026, 10, 29, 10, 15, 30).getTime(), device: 'ABCDEFG' });
    expect(parseConflictPath('メモ.md')).toBeNull();
    expect(parseConflictPath('a.sync-conflict-x.md')).toBeNull();
  });

  it('7SMent が作る競合ファイル名は元に戻せる', () => {
    const path = conflictPathFor('sub/v1.2 メモ.md', new Date(2026, 0, 2, 3, 4, 5));
    expect(path).toBe('sub/v1.2 メモ.sync-conflict-20260102-030405-7SMENT.md');
    expect(parseConflictPath(path)?.original).toBe('sub/v1.2 メモ.md');
  });
});

describe('diffLines', () => {
  it('変わった行だけを削除・追加にする', () => {
    expect(diffLines('a\nb\nc\nd', 'a\nB\nc\nd\ne')).toEqual([
      { type: 'same', text: 'a' },
      { type: 'del', text: 'b' },
      { type: 'add', text: 'B' },
      { type: 'same', text: 'c' },
      { type: 'same', text: 'd' },
      { type: 'add', text: 'e' },
    ]);
  });
});
