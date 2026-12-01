// AI が書く「考察」ページの組み立て（保管庫や通信には触れない部分）
import type { Page } from './vault';

export const AI_TAG = 'AI生成';

/** フロントマターに `ai_generated: true` がある（AI が書いた）ページか */
export function isAiPage(content: string): boolean {
  if (!content.startsWith('---\n')) return false;
  const end = content.indexOf('\n---', 4);
  return end > 0 && /^ai_generated:\s*true\s*$/m.test(content.slice(4, end));
}

export interface NotesForAi {
  text: string;
  /** AI に渡したページ数 */
  used: number;
  /** 渡す対象だったページ数（AI が書いたページと空のページを除く） */
  total: number;
}

/**
 * AI に読ませるノート。AI が書いたページは除き、新しく更新した順に maxChars まで入れる
 * （ローカルの AI は一度に読める量が限られるため）。本文中の見出しと混ざらないよう、ページは <page> で囲む。
 */
export function notesForAi(pages: Iterable<Page>, maxChars: number): NotesForAi {
  const human = [...pages].filter((p) => p.content.trim() && !isAiPage(p.content)).sort((a, b) => b.updated - a.updated);
  let text = '';
  let used = 0;
  for (const p of human) {
    const room = maxChars - text.length;
    const open = `<page title="${p.title.replace(/"/g, '&quot;')}">\n`;
    if (room <= open.length + 20) break;
    const block = `${open}${p.content.trim()}\n</page>\n\n`;
    text += block.length <= room ? block : `${block.slice(0, room)}…\n</page>\n\n`;
    used++;
  }
  return { text, used, total: human.length };
}

export const AI_SYSTEM_PROMPT = `あなたはユーザーのノート（Obsidian / Scrapbox 風の保管庫）を読む思考パートナーです。
ノートは 1 ページずつ <page title="ページ名"> で囲んであります。
ノート全体を読み、書かれていることから発展させた新しい考えを日本語で書いてください。
- 要約ではなく、ノート同士のつながり、そこから導ける仮説、新しい問い、次に試せることを書く
- 根拠にしたノートは [[ページ名]] の形で示す（渡されたページ名だけを使う）
- Markdown で書き、見出しは ## から始める。800〜1500 字程度
- 「以下は〜です」のような前置きやあいさつは書かない`;

/** 推論の過程を出すモデル（<think>…</think>）の思考部分を取り除く */
export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

const pad = (n: number) => String(n).padStart(2, '0');

/** ページ名（`:` はファイル名に使えないので「時」） */
export function aiPageTitle(at: Date): string {
  return `AIの考察 ${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}時`;
}

/** AI が書いたことを、フロントマター・冒頭の注記・タグの 3 か所で明示したページ本文 */
export function aiPageContent(body: string, model: string, at: Date, notes: Pick<NotesForAi, 'used' | 'total'>): string {
  const when = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
  const scope = notes.used < notes.total ? `${notes.total} ページのうち新しく更新された ${notes.used} ページ` : `${notes.used} ページ`;
  return [
    '---',
    'ai_generated: true',
    `ai_model: ollama/${model}`,
    '---',
    `> 🤖 この文章は AI（Ollama: ${model}）が ${when} に、保管庫の ${scope}を読んで自動で書いたものです。人が書いた文章ではありません。`,
    `#${AI_TAG}`,
    '',
    body,
    '',
  ].join('\n');
}
