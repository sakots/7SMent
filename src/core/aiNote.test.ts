import { describe, expect, it } from 'vitest';
import { aiPageContent, cleanSection, isAiPage, notesForAi, parseOutline } from './aiNote';
import { isNewerVersion } from './version';
import type { Page } from './vault';

const page = (title: string, content: string, updated: number): Page => ({ title, path: `${title}.md`, content, created: 0, updated });

describe('notesForAi', () => {
  it('AI が書いたページと空のページを除き、新しく更新した順に入れる', () => {
    const ai = aiPageContent('前回の考察', 'gemma3', new Date(2026, 11, 1, 9), { used: 1, total: 1 });
    const notes = notesForAi([page('古い', 'old', 1), page('AI', ai, 3), page('空', '  ', 4), page('新しい', 'new', 2)], 1000);
    expect(notes.text).toBe('<page title="新しい">\nnew\n</page>\n\n<page title="古い">\nold\n</page>\n\n');
    expect(notes).toMatchObject({ used: 2, total: 2 });
  });

  it('上限を超えるページは途中で切り、そこで止める', () => {
    const notes = notesForAi([page('A', 'a'.repeat(50), 3), page('B', 'b'.repeat(50), 2), page('C', 'c', 1)], 120);
    expect(notes.used).toBe(2);
    expect(notes.total).toBe(3);
    expect(notes.text.startsWith(`<page title="A">\n${'a'.repeat(50)}\n</page>\n\n<page title="B">\n`)).toBe(true);
    expect(notes.text.endsWith('…\n</page>\n\n')).toBe(true);
  });
});

describe('isAiPage', () => {
  it('フロントマターの ai_generated: true だけを見る', () => {
    expect(isAiPage(aiPageContent('x', 'm', new Date(), { used: 1, total: 1 }))).toBe(true);
    expect(isAiPage('---\ntags: a\n---\nai_generated: true')).toBe(false);
    expect(isAiPage('ai_generated: true')).toBe(false);
  });
});

describe('長い考察の組み立て', () => {
  it('構成の JSON から見出しのある節だけを、決めた数まで取り出す', () => {
    const json = JSON.stringify({
      sections: [{ heading: '## 問い', point: 'p1' }, { heading: '', point: 'x' }, { heading: 'B' }, 'junk', ...Array(9).fill({ heading: 'C', point: '' })],
    });
    const sections = parseOutline(json);
    expect(sections.slice(0, 2)).toEqual([
      { heading: '問い', point: 'p1' },
      { heading: 'B', point: '' },
    ]);
    expect(sections).toHaveLength(5);
    expect(parseOutline('not json')).toEqual([]);
    expect(parseOutline('{"sections":"x"}')).toEqual([]);
  });

  it('節の本文から思考部分と先頭の見出しを除く', () => {
    expect(cleanSection('<think>考え中</think>\n## 問い\n\n本文です')).toBe('本文です');
    expect(cleanSection('本文\n## 途中の見出しは残す')).toBe('本文\n## 途中の見出しは残す');
  });
});

describe('isNewerVersion', () => {
  it('数値として比べる', () => {
    expect(isNewerVersion('v0.5.10', '0.5.9')).toBe(true);
    expect(isNewerVersion('0.6.0', '0.5.99')).toBe(true);
    expect(isNewerVersion('0.5.1', '0.5.1')).toBe(false);
    expect(isNewerVersion('0.5.0', '0.5.1')).toBe(false);
  });
});
