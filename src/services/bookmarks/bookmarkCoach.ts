import { AI_BMEXAMPLES_PROMPT_VERSION, AI_SENTCHECK_PROMPT_VERSION, BMEXAMPLES_LIMITS, SENTCHECK_LIMITS, type AiBmExamplesRequest, type AiSentCheckRequest } from '@/types/aiApi';
import type { BookmarkChunk, BookmarkExample, BookmarkItem, BookmarkNote, BookmarkStore } from '@/repositories/bookmarkStore';
import { runAiTask, markApplied, type TaskDeps } from '@/services/ai/taskRunner';
import { normKey } from '@/repositories/mistakeStore';

/**
 * 북마크 문장 아웃풋 도우미 — Gemini(서버 키, 무료 한도 안)로
 * 1) 북마크마다 학습 노트: 문장 속 Chunk 설명 + 잘 쓰이는 상황 예문 2~3개 — 여러 문장을 요청 1회로 (최대 10개)
 * 2) 배운 표현으로 쓴 내 문장 봐 주기 — 사용자가 누를 때만 1회
 *
 * - 요청은 사용자가 누른 동작(북마크 저장, '예문 만들기', '봐 주기')에서만 보낸다. 화면을 열기만 해서는 보내지 않는다.
 * - 서버 하루 상한·무료 한도에 걸리면 그대로 멈추고 알린다 (자동 재시도 없음, 유료 전환 없음).
 */

export type CoachDeps = TaskDeps & {
  bookmarks: Pick<BookmarkStore, 'list' | 'notes' | 'setNotes'>;
  /** 대화문에서 이미 아는 그 줄의 Chunk (힌트로 보냄, 없어도 됨) */
  hintsFor?: (item: BookmarkItem) => Promise<string[]>;
};

/** 학습 노트가 없거나 예전 형식(Chunk 없음)인 북마크 — 아예 없는 것부터, 오래된 것부터, 한 번에 최대 10개 */
export function missingExamples(items: BookmarkItem[], have: Record<string, BookmarkNote>): BookmarkItem[] {
  const rank = (x: BookmarkItem) => (!have[x.id] ? 0 : 1);
  return items
    .filter((x) => have[x.id]?.version !== AI_BMEXAMPLES_PROMPT_VERSION)
    .sort((a, b) => rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt))
    .slice(0, BMEXAMPLES_LIMITS.maxItems);
}

export function buildExamplesRequest(items: BookmarkItem[], hints: Record<string, string[]> = {}): AiBmExamplesRequest {
  const L = BMEXAMPLES_LIMITS;
  return {
    task: 'bmexamples',
    items: items.map((x) => {
      const h = [...new Set((hints[x.id] ?? []).map((t) => t.trim()).filter(Boolean))].slice(0, L.maxHints).map((t) => t.slice(0, L.hintChars));
      return { ref: x.id.slice(0, L.refChars), text: x.text.slice(0, L.textChars), contextEn: x.contextEn.slice(0, L.contextChars), contextKo: x.contextKo.slice(0, L.contextChars), ...(h.length ? { hints: h } : {}) };
    }),
    promptVersion: AI_BMEXAMPLES_PROMPT_VERSION,
  };
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Gemini 결과 검사 — 보낸 ref만 · Chunk는 그 문장에 실제로 있는 것만(최대 3) · 영어·뜻 있는 예문만(최대 3), 원래 문장과 같은 예문 제외 */
export function parseExamples(text: string, sent: BookmarkItem[]): Record<string, Pick<BookmarkNote, 'chunks' | 'examples'>> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {};
  }
  const byRef = new Map(sent.map((x) => [x.id.slice(0, BMEXAMPLES_LIMITS.refChars), x]));
  const out: Record<string, Pick<BookmarkNote, 'chunks' | 'examples'>> = {};
  for (const it of ((raw as { items?: unknown[] })?.items ?? []) as { ref?: unknown; chunks?: unknown[]; examples?: unknown[] }[]) {
    const bm = typeof it?.ref === 'string' ? byRef.get(it.ref) : undefined;
    if (!bm || out[bm.id]) continue;
    const words = normKey(`${bm.text} ${bm.contextEn}`).split(' ');
    const chunks: BookmarkChunk[] = [];
    for (const c of (Array.isArray(it.chunks) ? it.chunks : []) as Record<string, unknown>[]) {
      const ch = { text: clean(c?.text, 120), meaningKo: clean(c?.meaningKo, 120), tip: clean(c?.tip, 160) };
      const k = normKey(ch.text);
      if (!k || !ch.meaningKo || !inSentence(k.split(' '), words) || chunks.some((x) => normKey(x.text) === k)) continue;
      chunks.push(ch);
      if (chunks.length >= 3) break;
    }
    const seen = new Set([normKey(bm.contextEn), normKey(bm.text)]);
    const exs: BookmarkExample[] = [];
    for (const e of (Array.isArray(it.examples) ? it.examples : []) as Record<string, unknown>[]) {
      const ex = { situationKo: clean(e?.situationKo, 80), en: clean(e?.en, 300), ko: clean(e?.ko, 300) };
      if (!/[A-Za-z]{2,}/.test(ex.en) || !ex.ko || seen.has(normKey(ex.en))) continue;
      seen.add(normKey(ex.en));
      exs.push(ex);
      if (exs.length >= 3) break;
    }
    if (exs.length) out[bm.id] = { chunks, examples: exs };
  }
  return out;
}

/**
 * Chunk가 문장에 있는지 — 단어 순서대로 찾되 사이에 낀 말(could really use)과 한 단어의 활용형(run → ran out of)은 허용
 * (2단어 이상이면 한 단어까지 못 찾아도 됨)
 */
function inSentence(chunk: string[], words: string[]): boolean {
  let j = 0;
  let found = 0;
  for (const w of chunk) {
    const k = words.indexOf(w, j);
    if (k >= 0) {
      found++;
      j = k + 1;
    }
  }
  return chunk.length === 1 ? found === 1 : found >= chunk.length - 1 && found >= 1;
}

export type CoachOutcome = { ok: true; count: number } | { ok: false; code: string; message: string };

let examplesInFlight: Promise<CoachOutcome> | null = null;

/** 예문이 없는 북마크의 상황 예문 만들기 (요청 1회). 이미 진행 중이면 그 결과를 기다린다 */
export function fetchMissingExamples(deps: CoachDeps): Promise<CoachOutcome> {
  examplesInFlight ??= (async (): Promise<CoachOutcome> => {
    const [items, have] = await Promise.all([deps.bookmarks.list(), deps.bookmarks.notes()]);
    const todo = missingExamples(items, have);
    if (!todo.length) return { ok: true, count: 0 };
    const hints: Record<string, string[]> = {};
    if (deps.hintsFor) for (const x of todo) hints[x.id] = await deps.hintsFor(x).catch(() => []);
    // 같은 묶음이면 같은 작업 키 → 앱을 닫았다 열어도 같은 요청으로 이어서 확인
    const key = `bmex:${AI_BMEXAMPLES_PROMPT_VERSION}:${hashIds(todo.map((x) => x.id))}`;
    const retryFailed = (await deps.store.getTask(key))?.status === 'failed';
    const out = await runAiTask(key, () => buildExamplesRequest(todo, hints), deps, () => {}, undefined, { origin: 'user', retryFailed });
    if (!out.ok) return { ok: false, code: out.code, message: out.message };
    const map = parseExamples(out.text, todo);
    await deps.bookmarks.setNotes(map, out.requestId, AI_BMEXAMPLES_PROMPT_VERSION);
    await markApplied(deps.store, key);
    const n = Object.keys(map).length;
    return n ? { ok: true, count: n } : { ok: false, code: 'invalid_result', message: 'Chunk·예문을 읽지 못했어요. 잠시 뒤 다시 눌러 주세요.' };
  })().finally(() => {
    examplesInFlight = null;
  });
  return examplesInFlight;
}

export const isFetchingExamples = () => !!examplesInFlight;

let timer: ReturnType<typeof setTimeout> | null = null;
/** 북마크를 저장한 뒤 — 몇 개를 연달아 저장해도 요청 1회로 묶으려고 잠깐 기다렸다 보낸다 */
export function scheduleExamples(deps: CoachDeps, delayMs = 4000, onDone?: (r: CoachOutcome) => void) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void fetchMissingExamples(deps).then((r) => onDone?.(r), () => {});
  }, delayMs);
}

function hashIds(ids: string[]): string {
  let h = 2166136261;
  for (const c of [...ids].sort().join('\n')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return `${(h >>> 0).toString(36)}-${ids.length}`;
}

// ─────────────────────────────────────────────
// 내 문장 봐 주기
// ─────────────────────────────────────────────

export interface SentFeedback {
  natural: boolean;
  usesExpression: boolean;
  corrected: string;
  feedbackKo: string;
}

export function buildSentCheckRequest(item: Pick<BookmarkItem, 'text' | 'contextKo'>, sentence: string): AiSentCheckRequest {
  const L = SENTCHECK_LIMITS;
  return { task: 'sentcheck', expression: item.text.slice(0, L.expressionChars), meaningKo: item.contextKo.slice(0, L.meaningChars), sentence: sentence.replace(/\s+/g, ' ').trim().slice(0, L.sentenceChars), promptVersion: AI_SENTCHECK_PROMPT_VERSION };
}

export function parseSentFeedback(text: string): SentFeedback | null {
  try {
    const r = JSON.parse(text) as Record<string, unknown>;
    if (typeof r.natural !== 'boolean' || typeof r.usesExpression !== 'boolean') return null;
    const corrected = clean(r.corrected, 400);
    const feedbackKo = clean(r.feedbackKo, 400);
    if (!feedbackKo) return null;
    return { natural: r.natural, usesExpression: r.usesExpression, corrected, feedbackKo };
  } catch {
    return null;
  }
}

/** 같은 표현·같은 문장이면 같은 작업 키 (다시 눌러도 새로 요청하지 않음) */
export async function checkMySentence(deps: TaskDeps, item: Pick<BookmarkItem, 'id' | 'text' | 'contextKo'>, sentence: string): Promise<{ ok: true; feedback: SentFeedback } | { ok: false; code: string; message: string }> {
  const body = buildSentCheckRequest(item, sentence);
  const key = `sc:${hashIds([item.id, normKey(body.sentence)])}`;
  const retryFailed = (await deps.store.getTask(key))?.status === 'failed';
  const out = await runAiTask(key, () => body, deps, () => {}, undefined, { origin: 'user', retryFailed });
  if (!out.ok) return { ok: false, code: out.code, message: out.message };
  const fb = parseSentFeedback(out.text);
  if (!fb) return { ok: false, code: 'invalid_result', message: 'AI 결과를 읽지 못했어요.' };
  return { ok: true, feedback: fb };
}
