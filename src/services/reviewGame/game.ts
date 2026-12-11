import { AI_GAMECHECK_PROMPT_VERSION, AI_GAME_PROMPT_VERSION, GAMECHECK_LIMITS, GAME_LIMITS, type AiGameCheckRequest, type AiGameRequest } from '@/types/aiApi';
import type { ReviewItem } from '@/repositories/reviewItemStore';
import type { Rating } from '@/types/models';
import { normKey } from '@/repositories/mistakeStore';
import { wordsOf } from '@/utils/chunkMatch';
import { endOfDay } from '@/utils/date';

/**
 * 오늘의 복습 게임 (순수 함수) — 4라운드
 *  R1 대화문 스피드 체크 · R2 속마음 트리거 퀴즈(한국어 상황 → 영어, 5초) · R3 핵심 Chunk 3연타 · R4 AI 돌발 상황극(보스전)
 *
 * AI 재료(상황·미션·첫마디)는 세션 시작 때 한 번에 받는다. 받지 못하면(한도·오류) AI 없이 할 수 있는 형태로 바꿔 진행한다
 * (상황 대신 한국어 뜻 · 미션 대신 직접 3문장 · 보스전은 스스로 평가) — 어느 쪽인지 화면에 그대로 알린다.
 */

export const GAME_MAX_ITEMS = 5;
export const GAME_MIN_ITEMS = 3;
export const R2_SECONDS = 5;

export const chunkOf = (it: Pick<ReviewItem, 'coreChunk' | 'focus'>) => (it.coreChunk || it.focus || '').trim();
const ts = (iso: string) => Date.parse(iso) || 0;

/**
 * 오늘 게임에 나올 문장 — 복습할 차례인 것(틀린 횟수 많은 순 → 오래 밀린 순)부터 최대 5개.
 * 차례인 것이 3개보다 적으면 아직 마스터하지 않은 문장으로 3개까지 채운다.
 */
export function pickGameItems(items: ReviewItem[], now = new Date(), max = GAME_MAX_ITEMS): ReviewItem[] {
  const cut = endOfDay(now).getTime();
  const live = items.filter((x) => !x.removedAt);
  const order = (a: ReviewItem, b: ReviewItem) => b.wrongCount - a.wrongCount || a.masteryLevel - b.masteryLevel || ts(a.nextReviewDate) - ts(b.nextReviewDate) || a.id.localeCompare(b.id);
  const due = live.filter((x) => ts(x.nextReviewDate) <= cut).sort(order);
  const picked = due.slice(0, max);
  if (picked.length < GAME_MIN_ITEMS) {
    const rest = live.filter((x) => !picked.includes(x) && x.masteryLevel < 3).sort((a, b) => ts(a.nextReviewDate) - ts(b.nextReviewDate) || order(a, b));
    picked.push(...rest.slice(0, GAME_MIN_ITEMS - picked.length));
  }
  return picked;
}

/** R3 집중 공략: 틀린 횟수가 가장 많은 문장 (같으면 숙련도 낮은 것) — 핵심 표현이 있는 것 먼저 */
export function focusOf(picked: ReviewItem[]): ReviewItem | null {
  if (!picked.length) return null;
  return [...picked].sort((a, b) => Number(!chunkOf(a)) - Number(!chunkOf(b)) || b.wrongCount - a.wrongCount || a.masteryLevel - b.masteryLevel)[0];
}

/** R4 보스전: 핵심 표현이 서로 다른 문장 2~3개 (집중 공략 문장 포함) */
export function bossOf(picked: ReviewItem[], focus: ReviewItem | null): ReviewItem[] {
  const out: ReviewItem[] = [];
  const seen = new Set<string>();
  for (const x of [...(focus ? [focus] : []), ...picked]) {
    const k = normKey(chunkOf(x) || x.sentence);
    if (out.includes(x) || seen.has(k)) continue;
    seen.add(k);
    out.push(x);
    if (out.length >= GAME_LIMITS.maxBoss) break;
  }
  return out;
}

/** 서버로 보내는 ref는 짧게 (i1, i2 …) — 문장 id는 길 수 있다 */
export const refOf = (i: number) => `i${i + 1}`;

export function buildGameRequest(picked: ReviewItem[], focus: ReviewItem, boss: ReviewItem[]): AiGameRequest {
  const L = GAME_LIMITS;
  const items = picked.slice(0, L.maxItems);
  return {
    task: 'game',
    items: items.map((x, i) => ({ ref: refOf(i), en: x.sentence.slice(0, L.sentenceChars), ko: x.meaning.slice(0, L.meaningChars), chunk: chunkOf(x).slice(0, L.chunkChars) })),
    focusRef: refOf(items.indexOf(focus)),
    bossRefs: boss.map((b) => refOf(items.indexOf(b))),
    promptVersion: AI_GAME_PROMPT_VERSION,
  };
}

export interface SlotMission {
  ko: string;
  answerEn: string;
}

export interface GamePack {
  /** AI가 만든 재료인지 (false = AI 없이 진행) */
  ai: boolean;
  /** 문장 id → R2 한국어 상황 (AI가 없거나 영어가 섞이면 한국어 뜻) */
  situations: Record<string, { text: string; fromAi: boolean }>;
  /** 문장 id → 핵심 표현 (저장된 값 우선, 없으면 AI가 문장에서 고른 것) */
  chunks: Record<string, string>;
  slot: { itemId: string; chunk: string; missions: SlotMission[] } | null;
  /** local = AI가 아니라 앱에 들어 있는 기본 첫마디 (AI 평가 없이 스스로 평가) */
  opener: { en: string; ko: string; targets: string[]; local?: boolean } | null;
  /** 핵심 표현이 저장돼 있지 않아 앱이 문장에서 직접 고른 문장 id */
  guessed: string[];
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const HANGUL = /[가-힣]/;

/**
 * 핵심 표현이 저장돼 있지 않은 문장 — 앱이 문장에서 직접 고른다 (AI 없이도 R3·R4를 할 수 있게).
 * ① 자주 쓰는 회화 덩어리(How about / I'm up for / I was wondering if …)가 있으면 그것
 * ② 짧은 문장(8단어 이하)이면 문장 전체(끝 문장부호 뺌) ③ 긴 문장이면 앞 5단어 + ~
 */
const COMMON_CHUNKS = [
  /\b(?:i'?m|i am|are you|you'?re|we'?re) (?:up for|into|looking forward to|thinking (?:about|of)|about to|supposed to|in the mood for|dying to|used to|not sure (?:if|about)|on my way)\b/i,
  /\b(?:how about|what about|why don'?t (?:you|we)|would you (?:like to|mind)|do you (?:want to|mind|feel like)|i was wondering if|i can'?t wait to|i feel like|i'?d love to|i'?d like to|i'?m going to|i'?m gonna|have you ever|it'?s time to|make sure|figure out|r[au]n(?:ning)? out of|come up with|end(?:ed)? up|get used to|catch up|hang out|take care of|look(?:ing)? forward to|could (?:really )?use|no big deal|it'?s not a big deal|let me know|it depends on|i'?m afraid|what if|as long as|it turns out)\b/i,
];
export function guessChunk(sentence: string): string {
  const s = sentence.replace(/\s+/g, ' ').trim();
  for (const re of COMMON_CHUNKS) {
    const m = s.match(re);
    if (m) return m[0];
  }
  const words = s.replace(/[.!?。]+$/, '').split(' ').filter(Boolean);
  if (!words.length) return '';
  return words.length <= 8 ? words.join(' ') : `${words.slice(0, 5).join(' ')} ~`;
}

/** AI 없이 쓰는 기본 첫마디 — 어떤 표현이든 자연스럽게 대답에 넣을 수 있는 열린 질문 */
export const LOCAL_OPENERS: { en: string; ko: string }[] = [
  { en: "Hey, long time no see! What have you been up to lately?", ko: '야, 오랜만이다! 요즘 뭐 하고 지냈어?' },
  { en: 'So, any plans for this weekend?', ko: '그래서, 이번 주말에 계획 있어?' },
  { en: 'You look like something is on your mind. What is going on?', ko: '무슨 생각 있는 얼굴인데. 무슨 일이야?' },
  { en: 'How was your day today? Tell me everything!', ko: '오늘 하루 어땠어? 다 얘기해 줘!' },
];
export function localOpener(targets: string[], seed: string): GamePack['opener'] {
  if (!targets.length) return null;
  const o = LOCAL_OPENERS[parseInt(hashKey([seed]).slice(0, 6), 36) % LOCAL_OPENERS.length];
  return { ...o, targets, local: true };
}

/** AI 없이: 상황 대신 한국어 뜻 · 미션 없음(내 문장 3개) · 첫마디는 앱 기본 질문 · 핵심 표현이 없으면 앱이 문장에서 고름 */
export function fallbackPack(picked: ReviewItem[], boss: ReviewItem[] = []): GamePack {
  const chunks: Record<string, string> = {};
  const guessed: string[] = [];
  for (const x of picked) {
    const c = chunkOf(x);
    chunks[x.id] = c || guessChunk(x.sentence);
    if (!c && chunks[x.id]) guessed.push(x.id);
  }
  const targets = [...new Set(boss.map((b) => chunks[b.id]).filter(Boolean))];
  return {
    ai: false,
    situations: Object.fromEntries(picked.map((x) => [x.id, { text: x.meaning || '(뜻이 없어요 — 문장을 떠올려 보세요)', fromAi: false }])),
    chunks,
    slot: null,
    opener: localOpener(targets, picked.map((x) => x.id).join('|')),
    guessed,
  };
}

/** 문장 속에 그 표현이 있는지 (AI가 고른 핵심 표현 검사용) */
const inSentence = (chunk: string, sentence: string) => {
  const k = normKey(chunk);
  return !!k && ` ${normKey(sentence)} `.includes(` ${k} `);
};

/**
 * AI 결과 검사 — 이상한 부분만 AI 없는 형태로 바꾼다
 * - 상황: 한글이 있고 영어 단어(3글자 이상)가 없어야 (정답 힌트 금지)
 * - 핵심 표현: 저장된 값이 있으면 그대로, 없으면 AI가 고른 것이 문장에 실제로 있을 때만
 * - 미션: 한국어 미션 + 영어 모범 답, 최대 3개 (1개 이상이어야 R3 진행)
 * - 첫마디: 영어가 있어야. 써야 할 표현은 보스전 문장의 핵심 표현으로 맞춘다
 */
export function parseGamePack(text: string, picked: ReviewItem[], focus: ReviewItem, boss: ReviewItem[]): GamePack {
  const base = fallbackPack(picked, boss);
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return base;
  }
  const items = picked.slice(0, GAME_LIMITS.maxItems);
  const byRef = new Map(items.map((x, i) => [refOf(i), x]));
  const situations = { ...base.situations };
  // 저장된 핵심 표현이 우선 → 없으면 AI가 문장에서 고른 것 → 그것도 없으면 앱이 고른 것(base)
  const chunks: Record<string, string> = Object.fromEntries(picked.map((x) => [x.id, chunkOf(x)]));
  for (const it of (Array.isArray(raw.items) ? raw.items : []) as Record<string, unknown>[]) {
    const x = typeof it?.ref === 'string' ? byRef.get(it.ref) : undefined;
    if (!x) continue;
    const sit = clean(it.situation_kr, 200);
    if (sit && HANGUL.test(sit) && !/[A-Za-z]{3,}/.test(sit)) situations[x.id] = { text: sit, fromAi: true };
    const c = clean(it.chunk, GAME_LIMITS.chunkChars);
    if (!chunks[x.id] && c && inSentence(c, x.sentence)) chunks[x.id] = c;
  }
  const sm = raw.slot_missions as Record<string, unknown> | undefined;
  const missions: SlotMission[] = [];
  for (const m of (Array.isArray(sm?.missions) ? sm!.missions : []) as Record<string, unknown>[]) {
    const ko = clean(m?.ko, GAMECHECK_LIMITS.koChars);
    const answerEn = clean(m?.answer_en, 300);
    if (!ko || !HANGUL.test(ko) || !/[A-Za-z]{2,}/.test(answerEn)) continue;
    missions.push({ ko, answerEn });
    if (missions.length >= 3) break;
  }
  const focusChunk = chunks[focus.id] || clean(sm?.chunk, GAME_LIMITS.chunkChars);
  const slot = missions.length && focusChunk ? { itemId: focus.id, chunk: focusChunk, missions } : null;
  const guessed: string[] = [];
  for (const x of picked) {
    if (chunks[x.id]) continue;
    chunks[x.id] = base.chunks[x.id];
    if (chunks[x.id]) guessed.push(x.id);
  }
  const op = raw.ai_opener as Record<string, unknown> | undefined;
  const en = clean(op?.en, GAMECHECK_LIMITS.openerChars);
  const targets = [...new Set(boss.map((b) => chunks[b.id]).filter(Boolean))];
  const aiOpener = en && /[A-Za-z]{2,}/.test(en) && targets.length ? { en, ko: clean(op?.ko, GAMECHECK_LIMITS.openerChars), targets } : null;
  const ai = Object.values(situations).some((s) => s.fromAi) || !!slot || !!aiOpener;
  return { ai, situations, chunks, slot, opener: aiOpener ?? localOpener(targets, picked.map((x) => x.id).join('|')), guessed };
}

// ─────────────────────────────────────────────
// 표현을 썼는지 (앱에서 바로 ✓ 표시 — AI 채점과 별개)
// ─────────────────────────────────────────────

const PLACEHOLDER = new Set(['sb', 'sth', 'smth', 'someone', 'somebody', 'something', "one's", "someone's", 'a', 'an', 'the']);
const BE = new Set(['be', 'am', 'is', 'are', 'was', 'were', 'been', 'being']);
const CONTRACTIONS: [RegExp, string][] = [
  [/\bi'm\b/g, 'i am'], [/\b(\w+)'re\b/g, '$1 are'], [/\b(it|that|what|there|he|she|who|here)'s\b/g, '$1 is'], [/\bcan't\b/g, 'can not'], [/\bwon't\b/g, 'will not'],
  [/\b(\w+)n't\b/g, '$1 not'], [/\b(\w+)'ll\b/g, '$1 will'], [/\b(\w+)'ve\b/g, '$1 have'], [/\b(\w+)'d\b/g, '$1 would'], [/\bgonna\b/g, 'going to'], [/\bwanna\b/g, 'want to'],
];
const words = (s: string) => {
  let t = s.toLowerCase().replace(/[’‘]/g, "'");
  for (const [re, to] of CONTRACTIONS) t = t.replace(re, to);
  return t.match(/[a-z0-9]+(?:'[a-z]+)*/g) ?? [];
};
const stem = (w: string) => w.replace(/(ies|ied)$/, 'y').replace(/(ing|ed|es|s)$/, '').replace(/e$/, '');
/** 자주 쓰는 불규칙 과거형 → 기본형 */
const IRREGULAR: Record<string, string> = Object.fromEntries(
  'ran:run went:go gone:go got:get gotten:get had:have made:make took:take taken:take came:come said:say did:do done:do felt:feel thought:think told:tell kept:keep left:leave met:meet ate:eat eaten:eat saw:see seen:see gave:give given:give found:find knew:know known:know bought:buy brought:bring caught:catch sat:sit began:begin begun:begin wrote:write written:write spoke:speak spoken:speak broke:break broken:break chose:choose fell:fall heard:hear held:hold paid:pay put:put sent:send spent:spend stood:stand understood:understand woke:wake won:win'
    .split(' ')
    .map((p) => p.split(':') as [string, string]),
);
const base = (w: string) => IRREGULAR[w] ?? w;
const sameWord = (a0: string, b0: string) => sameForm(base(a0), base(b0));
const sameForm = (a: string, b: string) => a === b || (BE.has(a) && BE.has(b)) || (a.length >= 3 && b.length >= 3 && stem(a) === stem(b)) || (a === 'my' && b === "one's");

/**
 * 답에 표현을 썼는지 — 표현의 단어가 순서대로 나오면 (사이에 다른 말 허용, ~·sb·sth 같은 자리 표시는 빼고,
 * be 동사·줄임말(I'm)·간단한 활용형(go → going) 허용). 4단어 이상이면 하나는 못 찾아도 됨
 */
export function usesChunk(answer: string, chunk: string): boolean {
  const need = words(chunk.replace(/~|\.\.\.|…/g, ' ')).filter((w) => !PLACEHOLDER.has(w));
  if (!need.length) return false;
  const have = words(answer);
  let j = 0;
  let found = 0;
  for (const w of need) {
    let k = j;
    while (k < have.length && !sameWord(have[k], w)) k++;
    if (k < have.length) {
      found++;
      j = k + 1;
    }
  }
  return found === need.length || (need.length >= 4 && found >= need.length - 1);
}

// ─────────────────────────────────────────────
// R1 — 보관함 문장 빈칸 (오늘 복습할 대화문이 없을 때)
// ─────────────────────────────────────────────

const stable = (seed: string, i: number) => {
  let h = 2166136261;
  for (const c of `${seed}:${i}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
};

/** 단어의 70% 이상을 가린다 — 핵심 표현 단어는 항상 가림 */
export function sentenceBlanks(sentence: string, chunk: string, ratio = 0.7): Set<number> {
  const toks = wordsOf(sentence);
  const need = new Set(words(chunk).filter((w) => !PLACEHOLDER.has(w)));
  const out = new Set<number>();
  toks.forEach((t, i) => {
    const w = words(sentence.slice(t.start, t.end))[0] ?? '';
    if ([...need].some((n) => sameWord(w, n))) out.add(i);
  });
  const target = Math.ceil(toks.length * ratio);
  const rest = toks.map((_, i) => i).filter((i) => !out.has(i)).sort((a, b) => stable(sentence, a) - stable(sentence, b));
  for (const i of rest) {
    if (out.size >= target) break;
    out.add(i);
  }
  return out;
}

// ─────────────────────────────────────────────
// 채점 요청·결과
// ─────────────────────────────────────────────

export function buildSlotCheck(chunk: string, missions: SlotMission[], answers: string[]): AiGameCheckRequest {
  const L = GAMECHECK_LIMITS;
  return {
    task: 'gamecheck',
    mode: 'slot',
    chunk: chunk.slice(0, L.chunkChars),
    answers: missions.slice(0, L.maxAnswers).map((m, i) => ({ ko: m.ko.slice(0, L.koChars), answer: (answers[i] ?? '').replace(/\s+/g, ' ').trim().slice(0, L.answerChars) })),
    promptVersion: AI_GAMECHECK_PROMPT_VERSION,
  };
}

export interface SlotResult {
  ok: boolean;
  corrected: string;
  noteKo: string;
}

export function parseSlotCheck(text: string, n: number): SlotResult[] | null {
  try {
    const r = JSON.parse(text) as { results?: unknown };
    const list = (Array.isArray(r.results) ? r.results : []) as Record<string, unknown>[];
    if (list.length < n) return null;
    const out = list.slice(0, n).map((x) => ({ ok: x?.ok === true, corrected: clean(x?.corrected, 400), noteKo: clean(x?.noteKo, 300) }));
    return out.every((x) => x.noteKo || x.corrected) ? out : null;
  } catch {
    return null;
  }
}

export function buildBossCheck(opener: { en: string; ko: string; targets: string[] }, answer: string): AiGameCheckRequest {
  const L = GAMECHECK_LIMITS;
  return {
    task: 'gamecheck',
    mode: 'boss',
    opener: opener.en.slice(0, L.openerChars),
    openerKo: opener.ko.slice(0, L.openerChars),
    chunks: opener.targets.slice(0, L.maxChunks).map((c) => c.slice(0, L.chunkChars)),
    answer: answer.replace(/\s+/g, ' ').trim().slice(0, L.answerChars),
    promptVersion: AI_GAMECHECK_PROMPT_VERSION,
  };
}

export type Naturalness = 'great' | 'ok' | 'awkward';
export const NATURAL_LABEL: Record<Naturalness, string> = { great: '아주 자연스러워요', ok: '뜻은 통해요', awkward: '조금 어색해요' };

export interface BossResult {
  pass: boolean;
  used: string[];
  natural: Naturalness;
  corrected: string;
  feedbackKo: string;
  replyEn: string;
}

/** 보스전 결과 — 쓴 표현은 보낸 표현 목록 안에서만, 자연스러움 값이 이상하면 ok */
export function parseBossCheck(text: string, targets: string[]): BossResult | null {
  try {
    const r = JSON.parse(text) as Record<string, unknown>;
    if (typeof r.pass !== 'boolean') return null;
    const said = new Set(((Array.isArray(r.used_chunks) ? r.used_chunks : []) as unknown[]).map((x) => normKey(String(x))));
    const natural = (['great', 'ok', 'awkward'] as const).find((v) => v === r.natural) ?? 'ok';
    const feedbackKo = clean(r.feedbackKo, 400);
    if (!feedbackKo) return null;
    return { pass: r.pass, used: targets.filter((t) => said.has(normKey(t))), natural, corrected: clean(r.corrected, 400), feedbackKo, replyEn: clean(r.reply_en, 300) };
  } catch {
    return null;
  }
}

// ─────────────────────────────────────────────
// 결과 → 숙련도
// ─────────────────────────────────────────────

/** 문장 하나의 라운드별 결과 (나오지 않은 라운드는 빈 값) */
export interface ItemOutcome {
  r1?: boolean;
  r2?: boolean;
  r3?: boolean;
  r4?: boolean;
}

/**
 * 게임 결과 → 평가
 * - 보스전(R4) 통과 = 실전에서 썼다 → 통과(easy, 숙련도 +1)
 * - 그 밖: 나온 라운드를 모두 통과 → easy · 모두 실패 → wrong(숙련도 -1, 곧 다시) · 섞임 → hard(숙련도 그대로, 간격 짧게)
 * - 아무 라운드도 하지 않았으면 평가하지 않음(null)
 */
export function ratingOf(o: ItemOutcome): Rating | null {
  if (o.r4 === true) return 'easy';
  const xs = [o.r1, o.r2, o.r3, o.r4].filter((x): x is boolean => typeof x === 'boolean');
  if (!xs.length) return null;
  if (xs.every(Boolean)) return 'easy';
  if (!xs.some(Boolean)) return 'wrong';
  return 'hard';
}

/** 같은 묶음·같은 날이면 같은 작업 키 (다시 시작해도 AI를 다시 부르지 않음) */
export function hashKey(parts: string[]): string {
  let h = 2166136261;
  for (const c of parts.join('\n')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return `${(h >>> 0).toString(36)}-${parts.length}`;
}
