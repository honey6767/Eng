import {
  AI_DRILL_PROMPT_VERSION,
  DRILL_CONNECTORS,
  DRILL_FORM_LABEL,
  DRILL_LIMITS,
  DRILL_STRUCTURE_LABEL,
  DRILL_STRUCTURES,
  DRILL_TENSE_LABEL,
  DRILL_TENSES,
  type AiDrillCheckRequest,
  type AiDrillSetRequest,
  type DrillConnector,
  type DrillForm,
  type DrillTense,
  type DrillTurnSpec,
} from '@/types/aiApi';
import type { Dialogue } from '@/types/models';
import type { DrillGrade, DrillLocalCheck, DrillResult, DrillSession, DrillTurn } from '@/repositories/drillStore';
import { usesChunk } from '@/services/situ/situ';

/**
 * 학습 마무리: 청크 변형 & 연결고리 대화 훈련 (순수 함수)
 * - Part 1 (3턴): 친구와 짧은 대화 속에서 [시제 × 문장 형태] 미션대로 Chunk를 넣어 대답·질문
 * - Part 2 (1턴): [문장 조합 구조 + 연결고리]로 두 문장을 이어 한 문장으로
 * 미션 태그는 앱이 정한다 → AI는 태그에 맞는 친구 말·한국어 힌트·모범 답만 (세트 1회), 끝나면 한 번에 채점 (1회)
 * AI를 쓸 수 없으면 앱 기본 미션 틀과 힌트로 진행하고, Chunk·연결고리·문장 형태는 앱이 직접 확인한다.
 */

export const DRILL_TURNS = 4;
export type DrillChunk = { text: string; meaningKo: string };

/** 같은 씨앗이면 같은 미션 (테스트·다시 열기) */
export function seeded(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}
const pick = <T,>(rnd: () => number, xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length) % xs.length];
const shuffle = <T,>(rnd: () => number, xs: readonly T[]): T[] => {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/**
 * 턴 미션 정하기 — 대답(평서/부정) → 질문하기(일반/Wh-) → 대답(앞과 다른 형태) → 연결고리 한 문장.
 * Part 1의 세 턴은 시제가 겹치지 않게, Chunk가 2개면 번갈아.
 */
export function planTurns(chunks: string[], seed: string): DrillTurnSpec[] {
  const rnd = seeded(seed);
  const tenses = shuffle(rnd, DRILL_TENSES);
  const firstForm: DrillForm = pick(rnd, ['statement', 'negative'] as const);
  const c = (i: number) => chunks[i % chunks.length];
  return [
    { role: 'answer', chunk: c(0), tense: tenses[0], form: firstForm },
    { role: 'ask', chunk: c(1), tense: tenses[1], form: pick(rnd, ['yesno', 'wh'] as const) },
    { role: 'answer', chunk: c(2), tense: tenses[2], form: firstForm === 'statement' ? 'negative' : 'statement' },
    { role: 'connect', chunk: c(0), structure: pick(rnd, DRILL_STRUCTURES), connector: pick(rnd, DRILL_CONNECTORS) },
  ];
}

/** 미션 이름표 (화면) */
export function missionTags(t: DrillTurnSpec): string[] {
  if (t.role === 'connect') return [DRILL_STRUCTURE_LABEL[t.structure!].ko.replace('연결고리', t.connector!.replace('/', ' / '))];
  return [DRILL_TENSE_LABEL[t.tense!].ko, DRILL_FORM_LABEL[t.form!].ko];
}
export const partOf = (t: DrillTurnSpec) => (t.role === 'connect' ? 2 : 1);

const LOCAL_FRIEND: Record<DrillTurnSpec['role'], { en: string; ko: string }[]> = {
  answer: [
    { en: 'Hey! Tell me a little about your day.', ko: '야! 오늘 하루 얘기 좀 해 줘.' },
    { en: 'So, what about you?', ko: '그래서, 너는?' },
  ],
  ask: [{ en: "Your turn — ask me anything! I've got some news too.", ko: '이번엔 네 차례 — 아무거나 물어봐! 나도 할 얘기 있어.' }],
  connect: [{ en: 'Sounds good. So, what are you going to do?', ko: '좋네. 그래서 어떻게 할 거야?' }],
};

/** AI 없이 진행할 때의 기본 미션 — 친구 말은 앱 기본 대사, 힌트는 미션 설명 */
export function localTurns(specs: DrillTurnSpec[]): DrillTurn[] {
  let answers = 0;
  return specs.map((t) => {
    const f = t.role === 'answer' ? LOCAL_FRIEND.answer[answers++ % 2] : LOCAL_FRIEND[t.role][0];
    const tags = missionTags(t).join(' · ');
    const hintKo =
      t.role === 'connect'
        ? `‘${t.chunk}’와 ‘${t.connector!.replace('/', ' / ')}’를 넣어 [${tags}] 한 문장으로 길게 말해 보세요`
        : t.role === 'ask'
          ? `친구에게 ‘${t.chunk}’를 넣어 [${tags}]으로 물어보세요`
          : `‘${t.chunk}’를 넣어 [${tags}]으로 대답해 보세요`;
    return { ...t, friendEn: f.en, friendKo: f.ko, hintKo, modelEn: '' };
  });
}

/** 오늘 대화문의 Chunk 후보 — 틀린 표현 → 핵심 Chunk → 추가 표현 순 */
export function dialogueChunks(d: Pick<Dialogue, 'chunkUsages' | 'lines'>, wrongTexts: string[] = []): DrillChunk[] {
  const us = d.chunkUsages ?? [];
  const wrong = new Set(wrongTexts.map((x) => x.toLowerCase()));
  const rank = (u: (typeof us)[number]) => (wrong.has(u.text.toLowerCase()) || wrong.has(u.usedAs.toLowerCase()) ? 0 : u.kind === 'extra' ? 2 : 1);
  const out: DrillChunk[] = [];
  for (const u of [...us].sort((a, b) => rank(a) - rank(b))) if (!out.some((x) => x.text.toLowerCase() === u.text.toLowerCase())) out.push({ text: u.text.slice(0, DRILL_LIMITS.chunkChars), meaningKo: u.meaningInContext.slice(0, DRILL_LIMITS.meaningChars) });
  if (!out.length) {
    // Chunk 정보가 없는 예전 대화문: 핵심 문장 부분
    for (const l of d.lines) for (const s of l.segments) if (s.kind === 'key' && s.text.split(/\s+/).length <= 8 && !out.some((x) => x.text === s.text)) out.push({ text: s.text, meaningKo: '' });
  }
  return out.slice(0, 8);
}

/** AI에게 보여 줄 오늘 문장 — 고른 Chunk가 든 줄 */
export function contextLines(lines: { en: string; ko: string }[], chunks: string[]): string[] {
  const out: string[] = [];
  for (const l of lines) {
    if (chunks.some((c) => usesChunk(l.en, c))) out.push(`${l.en} — ${l.ko}`.slice(0, DRILL_LIMITS.contextChars));
  }
  return out.slice(0, DRILL_LIMITS.maxContext);
}

export function buildDrillSetRequest(chunks: DrillChunk[], context: string[], specs: DrillTurnSpec[]): AiDrillSetRequest {
  return { task: 'drillset', chunks, context, turns: specs, promptVersion: AI_DRILL_PROMPT_VERSION };
}

const txt = (v: unknown, max: number = DRILL_LIMITS.textChars) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function parseDrillSet(text: string, specs: DrillTurnSpec[]): { topicKo: string; turns: DrillTurn[] } | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const turns = Array.isArray(raw.turns) ? (raw.turns as Record<string, unknown>[]) : [];
  if (turns.length < specs.length) return null;
  const out = specs.map((s, i) => ({ ...s, friendEn: txt(turns[i]?.friendEn), friendKo: txt(turns[i]?.friendKo), hintKo: txt(turns[i]?.hintKo), modelEn: txt(turns[i]?.modelEn) }));
  if (out.some((t) => !t.friendEn || !t.hintKo)) return null;
  return { topicKo: txt(raw.topicKo, 120), turns: out };
}

// ── 앱이 직접 확인 ──

const CONNECTOR_RE: Record<DrillConnector, RegExp> = {
  if: /\bif\b/i,
  when: /\bwhen\b/i,
  'before/after': /\b(?:before|after)\b/i,
  'although/even though': /\b(?:although|even though|though)\b/i,
  because: /\b(?:because|'?cause)\b/i,
};
const WH = /^\s*(?:where|when|why|who|whom|whose|what|which|how)\b/i;
const NEG = /\b(?:not|never|no)\b|n't\b|n’t\b/i;
const FUTURE = /\b(?:will|won't|won’t|gonna|going to)\b|'ll\b|’ll\b/i;
const MODAL = /\b(?:can|can't|cannot|could|couldn't|should|shouldn't|would|might|must|may|want to|wanna|have to|has to|need to|ought to)\b/i;

function formOk(form: DrillForm, a: string): boolean {
  const q = a.trim().endsWith('?');
  if (form === 'wh') return q && WH.test(a);
  if (form === 'yesno') return q && !WH.test(a);
  if (form === 'negative') return !q && NEG.test(a);
  return !q && !NEG.test(a);
}
function tenseOk(tense: DrillTense, a: string): boolean | null {
  if (tense === 'future') return FUTURE.test(a);
  if (tense === 'modal') return MODAL.test(a);
  return null; // 현재·과거는 앱이 확실히 가릴 수 없음 (불규칙 동사 등)
}

export function localTurnCheck(t: DrillTurnSpec, answer: string): DrillLocalCheck {
  const a = answer.trim();
  if (!a) return { usedChunk: false, connector: t.role === 'connect' ? false : null, form: false, tense: null };
  if (t.role === 'connect') {
    const shape = t.structure === 'Q+S' ? a.includes('?') : t.structure === 'S+N' ? NEG.test(a) && !a.endsWith('?') : !a.endsWith('?');
    return { usedChunk: usesChunk(a, t.chunk), connector: CONNECTOR_RE[t.connector!].test(a), form: shape, tense: null };
  }
  return { usedChunk: usesChunk(a, t.chunk), connector: null, form: formOk(t.form!, a), tense: tenseOk(t.tense!, a) };
}

/** 앱이 확인할 수 있는 조건을 모두 지켰는지 (확인할 수 없는 조건은 빼고) */
export const localMissionOk = (c: DrillLocalCheck) => [c.connector, c.form, c.tense].every((x) => x !== false);

export function buildDrillCheckRequest(s: DrillSession): AiDrillCheckRequest {
  return {
    task: 'drillcheck',
    chunks: s.chunks.map((c) => c.text),
    turns: s.turns.map((t, i) => {
      const spec: DrillTurnSpec = t.role === 'connect' ? { role: t.role, chunk: t.chunk, structure: t.structure, connector: t.connector } : { role: t.role, chunk: t.chunk, tense: t.tense, form: t.form };
      return { ...spec, friendEn: t.friendEn.slice(0, DRILL_LIMITS.textChars), hintKo: t.hintKo.slice(0, DRILL_LIMITS.textChars), answer: (s.answers[i] ?? '').trim().slice(0, DRILL_LIMITS.answerChars) };
    }),
    promptVersion: AI_DRILL_PROMPT_VERSION,
  };
}

const NATURAL = ['great', 'ok', 'awkward'] as const;

export function parseDrillCheck(text: string, s: DrillSession, at: string): DrillGrade | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const rs = Array.isArray(raw.results) ? (raw.results as Record<string, unknown>[]) : [];
  if (rs.length < s.turns.length) return null;
  const results: DrillResult[] = s.turns.map((t, i) => {
    const r = rs[i] ?? {};
    const answer = s.answers[i] ?? '';
    return {
      usedChunk: r.usedChunk === true,
      missionOk: typeof r.missionOk === 'boolean' ? r.missionOk : null,
      natural: (NATURAL as readonly string[]).includes(r.natural as string) ? (r.natural as DrillResult['natural']) : null,
      corrected: txt(r.corrected) || answer,
      native: txt(r.native),
      noteKo: txt(r.noteKo, 300),
      local: localTurnCheck(t, answer),
    };
  });
  return { ai: true, results, summaryKo: txt(raw.summaryKo, 400), at };
}

/** AI 채점을 못 받았을 때 — 앱이 Chunk·연결고리·문장 형태만 확인 (모범 답이 있으면 보여 줌) */
export function localGrade(s: DrillSession, at: string): DrillGrade {
  return {
    ai: false,
    results: s.turns.map((t, i) => {
      const local = localTurnCheck(t, s.answers[i] ?? '');
      return { usedChunk: local.usedChunk, missionOk: localMissionOk(local), natural: null, corrected: '', native: t.modelEn, noteKo: '', local };
    }),
    summaryKo: '',
    at,
  };
}

/** 맞힌 턴 수 (표현 ✓ + 미션 ✓) */
export const scoreOf = (g: DrillGrade) => g.results.filter((r) => r.usedChunk && r.missionOk !== false).length;

/** AI 채점 → 보관함 복습 결과 (보관함 카드에서 연 훈련만) */
export function ratingOfGrade(g: DrillGrade): 'easy' | 'hard' | 'wrong' {
  const ratio = scoreOf(g) / Math.max(1, g.results.length);
  return ratio >= 0.75 ? 'easy' : ratio >= 0.5 ? 'hard' : 'wrong';
}
