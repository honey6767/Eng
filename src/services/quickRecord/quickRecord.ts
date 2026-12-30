import { AI_KOPRACTICE_PROMPT_VERSION, AI_MEMOEN_PROMPT_VERSION, KOPRACTICE_LIMITS, MEMOEN_LIMITS, type AiKoPracticeRequest, type AiMemoEnRequest } from '@/types/aiApi';

/**
 * ＋ 빠른 기록 · ✍️ 연습 모드 — 순수 함수 (요청 만들기·결과 읽기·메모 목록 다루기)
 *
 * 한국어 메모는 이 기기에만(localStorage) 잠깐 모아 두는 임시 목록이다 — 학습 DB 구조는 그대로.
 * 영어로 바꾼 뒤 `+ 내 문장`으로 저장한 것만 기존 내 문장(내 청크 리스트)에 들어간다.
 */

export interface KoMemo {
  id: string;
  ko: string;
  /** AI가 바꿔 준 영어 (아직이면 없음) */
  en?: string;
  noteKo?: string;
  /** 내 문장으로 저장한 시각 */
  savedAt?: string;
  createdAt: string;
}

export const MEMO_KO_MAX = MEMOEN_LIMITS.koChars;
export const MEMO_LIST_MAX = 50;

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const koKey = (s: string) => s.replace(/[\s\p{P}\p{S}]/gu, '');

/** 메모 추가 — 빈 말·같은 말(공백·문장부호 무시)은 넣지 않음. 최신이 위로, 최대 50개 */
export function addMemo(list: KoMemo[], ko: string, id: string, at: string): { list: KoMemo[]; added: boolean; reason?: 'empty' | 'exists' | 'too_long' } {
  const k = clean(ko);
  if (!koKey(k)) return { list, added: false, reason: 'empty' };
  if (k.length > MEMO_KO_MAX) return { list, added: false, reason: 'too_long' };
  if (list.some((m) => koKey(m.ko) === koKey(k))) return { list, added: false, reason: 'exists' };
  return { list: [{ id, ko: k, createdAt: at }, ...list].slice(0, MEMO_LIST_MAX), added: true };
}

/** 아직 영어로 안 바꾼 메모 (오래된 것부터, 한 번에 최대 10개) */
export const pendingMemos = (list: KoMemo[]) => list.filter((m) => !m.en && !m.savedAt).reverse().slice(0, MEMOEN_LIMITS.maxMemos);

export function buildMemoEnRequest(memos: KoMemo[]): AiMemoEnRequest {
  return { task: 'memoen', memos: memos.map((m) => m.ko), promptVersion: AI_MEMOEN_PROMPT_VERSION };
}

/** memoen 결과 → 메모별 영어 (순서로 짝짓고, ko가 다르면 ko로 다시 찾기). 영어가 비면 넘김 */
export function parseMemoEn(text: string, memos: KoMemo[]): Map<string, { en: string; noteKo: string }> {
  const out = new Map<string, { en: string; noteKo: string }>();
  let items: { ko?: unknown; en?: unknown; noteKo?: unknown }[] = [];
  try {
    const j = JSON.parse(text);
    if (Array.isArray(j?.items)) items = j.items;
  } catch {
    return out;
  }
  memos.forEach((m, i) => {
    const byKo = items.find((x) => typeof x?.ko === 'string' && koKey(x.ko) === koKey(m.ko));
    const it = byKo ?? items[i];
    const en = typeof it?.en === 'string' ? clean(it.en) : '';
    if (en) out.set(m.id, { en, noteKo: typeof it?.noteKo === 'string' ? clean(it.noteKo) : '' });
  });
  return out;
}

export interface PracticeItem {
  ko: string;
  en: string;
  chunk: string;
}

export function buildKoPracticeRequest(chunks: { en: string; ko: string }[], context: string, round: number): AiKoPracticeRequest {
  const L = KOPRACTICE_LIMITS;
  return {
    task: 'kopractice',
    chunks: chunks.slice(0, L.maxChunks).map((c) => ({ en: clean(c.en).slice(0, L.chunkChars), ko: clean(c.ko).slice(0, L.meaningChars) })),
    context: clean(context).slice(0, L.contextChars),
    count: L.count,
    round: Math.min(L.maxRound, Math.max(1, Math.floor(round))),
    promptVersion: AI_KOPRACTICE_PROMPT_VERSION,
  };
}

/** kopractice 결과 → 한국어·영어가 모두 있는 예문만 (최대 3개) */
export function parseKoPractice(text: string): PracticeItem[] {
  try {
    const j = JSON.parse(text);
    if (!Array.isArray(j?.items)) return [];
    return (j.items as Record<string, unknown>[])
      .map((x) => ({ ko: typeof x?.ko === 'string' ? clean(x.ko) : '', en: typeof x?.en === 'string' ? clean(x.en) : '', chunk: typeof x?.chunk === 'string' ? clean(x.chunk) : '' }))
      .filter((x) => x.ko && x.en)
      .slice(0, KOPRACTICE_LIMITS.count);
  } catch {
    return [];
  }
}
