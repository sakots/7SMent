import { describe, expect, it } from 'vitest';
import { aiPageContent, isAiPage, notesForAi } from './aiNote';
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
