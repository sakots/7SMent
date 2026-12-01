// 1 時間に 1 回、保管庫のページを Ollama（ローカルの AI）に読ませ、発展させた考えを AI が書いたページとして保存する
import {
  AI_OUTLINE_PROMPT,
  AI_SECTION_COUNT,
  AI_SYSTEM_PROMPT,
  aiPageContent,
  aiPageTitle,
  cleanSection,
  joinSections,
  notesForAi,
  parseOutline,
  sectionPrompt,
  stripThinking,
} from '../core/aiNote';
import { store } from './store';
import { toast } from './toast';

const KEYS = {
  enabled: '7sment.ai.enabled',
  model: '7sment.ai.model',
  url: '7sment.ai.url',
  lastRun: '7sment.ai.lastRun',
} as const;

export const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
const INTERVAL_MS = 60 * 60 * 1000;
/** 予定の時刻を過ぎたかを確かめる間隔 */
const CHECK_MS = 60 * 1000;
/** AI に渡すノートの文字数の上限と、それに合わせた Ollama の文脈長（トークン） */
const MAX_NOTE_CHARS = 12000;
const NUM_CTX = 16384;

export const aiSettings = {
  enabled: () => localStorage.getItem(KEYS.enabled) === 'true',
  setEnabled: (on: boolean) => localStorage.setItem(KEYS.enabled, String(on)),
  model: () => localStorage.getItem(KEYS.model) ?? '',
  setModel: (model: string) => localStorage.setItem(KEYS.model, model),
  url: () => localStorage.getItem(KEYS.url) || DEFAULT_OLLAMA_URL,
  setUrl: (url: string) => localStorage.setItem(KEYS.url, url.replace(/\/+$/, '')),
};

async function ollama<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${aiSettings.url()}${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error(`Ollama（${aiSettings.url()}）に接続できません。Ollama を起動してください`);
  }
  if (!res.ok) throw new Error(`Ollama がエラーを返しました（${res.status}）: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as T;
}

/** Ollama に入っているモデルの名前 */
export async function listModels(): Promise<string[]> {
  const { models } = await ollama<{ models?: Array<{ name: string }> }>('/api/tags');
  return (models ?? []).map((m) => m.name);
}

let running = false;

/** 考察を 1 回書く。書いたページ名を返す（書かなかったときは null） */
export async function writeAiNote(): Promise<string | null> {
  if (running || store.status !== 'ready') return null;
  running = true;
  try {
    const notes = notesForAi(store.index.pages.values(), MAX_NOTE_CHARS);
    if (notes.used === 0) {
      toast('AI に読ませるページがまだありません');
      return null;
    }
    let model = aiSettings.model();
    if (!model) {
      model = (await listModels())[0] ?? '';
      if (!model) throw new Error('Ollama にモデルがありません。`ollama pull gemma3` などでモデルを入れてください');
      aiSettings.setModel(model);
    }
    const at = new Date();
    toast(`AI（${model}）が考察を書いています…（構成を決めてから ${AI_SECTION_COUNT} 節を順に書くので数分かかります）`);
    // ノートを同じ位置に置き、2 回目以降は Ollama が読み込み済みの部分を使い回せるようにする
    const ask = async (instruction: string, format?: 'json') => {
      const res = await ollama<{ message?: { content?: string } }>('/api/chat', {
        model,
        stream: false,
        format,
        options: { num_ctx: NUM_CTX },
        messages: [
          { role: 'system', content: AI_SYSTEM_PROMPT },
          { role: 'user', content: notes.text },
          { role: 'user', content: instruction },
        ],
      });
      return res.message?.content ?? '';
    };
    const sections = parseOutline(stripThinking(await ask(AI_OUTLINE_PROMPT, 'json')));
    if (sections.length === 0) throw new Error('AI が考察の構成を作れませんでした');
    const bodies: string[] = [];
    for (let i = 0; i < sections.length; i++) {
      const body = cleanSection(await ask(sectionPrompt(sections, i)));
      if (!body) throw new Error(`第 ${i + 1} 節の返事が空でした`);
      bodies.push(body);
    }
    const body = joinSections(sections, bodies);
    const title = store.addPage(aiPageTitle(at), aiPageContent(body, model, at, notes));
    toast(`AI が「${title}」を書きました`);
    return title;
  } catch (e) {
    toast(`AI の考察を書けませんでした: ${e instanceof Error ? e.message : e}`, true);
    return null;
  } finally {
    running = false;
  }
}

/**
 * オンで前回から 1 時間たっていれば考察を書く（起動直後・オンにした直後も同じ）。
 * 失敗しても次は 1 時間後（Ollama が止まっているときに毎分試さない）。
 */
export function writeAiNoteIfDue(): void {
  if (!aiSettings.enabled() || store.status !== 'ready' || running) return;
  if (Date.now() - Number(localStorage.getItem(KEYS.lastRun) ?? 0) < INTERVAL_MS) return;
  localStorage.setItem(KEYS.lastRun, String(Date.now()));
  void writeAiNote();
}

export function startAiWriter(): () => void {
  const timer = window.setInterval(writeAiNoteIfDue, CHECK_MS);
  // 保管庫の読み込みが終わったときにもすぐ確かめる
  const off = store.subscribe(writeAiNoteIfDue);
  return () => {
    clearInterval(timer);
    off();
  };
}
