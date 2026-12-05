import type { Dialogue, DialogueLine, LearningItem } from '@/types/models';
import type { UsefulModel } from '@/services/phrases/usefulPhrases';
import { matchAllParts, wordsOf } from '@/utils/chunkMatch';
import { normKey, type MistakeInput, type MistakeItem, type MistakeKind } from '@/repositories/mistakeStore';

/**
 * 틀린 표현 표시 대상 · 실전 영작 문제 만들기 — 저장된 자료만 쓴다 (AI 호출 없음, 무료, 오프라인 가능)
 */

// ─────────────────────────────────────────────
// 암기 화면에서 '틀림' 표시할 단위
// ─────────────────────────────────────────────

export interface MarkTarget {
  kind: MistakeKind;
  text: string;
  usedAs: string;
  meaningKo: string;
  learningItemId: string | null;
  /** 줄 영어 문장에서의 글자 위치 */
  s: number;
  e: number;
}

export const lineText = (l: DialogueLine) => l.segments.map((s) => s.text).join(' ');

/** 줄 안의 ★ 핵심 Chunk · ✨ 표현 위치 (단어를 누르면 그 단어가 속한 표현 전체를 표시) */
export function lineTargets(d: Dialogue, line: DialogueLine, useful?: UsefulModel): MarkTarget[] {
  const usage = new Map((d.chunkUsages ?? []).map((u) => [u.learningItemId, u]));
  const out: MarkTarget[] = [];
  let pos = 0;
  line.segments.forEach((seg, i) => {
    if (i > 0) pos += 1;
    if (seg.kind === 'key' && seg.learningItemId && usage.has(seg.learningItemId) && usage.get(seg.learningItemId)!.kind !== 'extra') {
      const u = usage.get(seg.learningItemId)!;
      out.push({ kind: 'chunk', text: u.text, usedAs: seg.text, meaningKo: u.meaningInContext, learningItemId: u.learningItemId, s: pos, e: pos + seg.text.length });
    }
    pos += seg.text.length;
  });
  const en = lineText(line);
  for (const sp of useful?.spans.get(line.id) ?? []) {
    if (out.some((t) => sp.s < t.e && t.s < sp.e)) continue;
    const item = useful!.items.find((x) => x.ref === sp.ref);
    if (!item) continue;
    const extra = usage.get(sp.ref);
    out.push({ kind: extra ? 'chunk' : 'phrase', text: item.base, usedAs: en.slice(sp.s, sp.e), meaningKo: item.meaningKo, learningItemId: extra ? sp.ref : null, s: sp.s, e: sp.e });
  }
  return out;
}

/** 누른 단어(글자 위치)에 해당하는 표시 단위 — 표현 안이면 그 표현, 아니면 단어 하나 */
export function targetAt(targets: MarkTarget[], en: string, start: number, end: number): MarkTarget {
  const t = targets.find((x) => start >= x.s && end <= x.e);
  if (t) return t;
  const word = en.slice(start, end);
  return { kind: 'word', text: word, usedAs: word, meaningKo: '', learningItemId: null, s: start, e: end };
}

/** 5단계에서 줄 전체를 틀렸을 때 */
export function wholeLineTarget(line: DialogueLine): MarkTarget {
  const en = lineText(line);
  return { kind: 'line', text: en, usedAs: en, meaningKo: line.korean, learningItemId: null, s: 0, e: en.length };
}

export const targetKey = (t: MarkTarget) => `${t.kind === 'line' ? 'line' : 'x'}|${normKey(t.text)}`;

export function toMistakeInput(d: Dialogue, line: DialogueLine, t: MarkTarget): MistakeInput {
  return {
    kind: t.kind,
    text: t.text,
    usedAs: t.usedAs,
    meaningKo: t.meaningKo,
    sentenceEn: lineText(line),
    sentenceKo: line.korean,
    dialogueId: d.id,
    dialogueTitle: d.title,
    lineId: line.id,
    learningItemId: t.learningItemId,
  };
}

// ─────────────────────────────────────────────
// 실전 영작 문제
// ─────────────────────────────────────────────

export interface PracticeQuestion {
  id: string;
  /** 한국어 → 영어로 */
  promptKo: string;
  answerEn: string;
  /** 써 볼 표현 (힌트·자동 확인용) */
  target: { kind: MistakeKind; text: string; meaningKo: string; parts: string[] };
  /** 보관함에서 온 틀린 표현이면 그 항목 id */
  mistakeId: string | null;
  /** 새 상황 예문(example) · 대화문 속 문장(dialogue) */
  source: 'example' | 'dialogue';
  /** 틀리면 보관함에 담을 내용 */
  input: MistakeInput;
}

export interface PracticeContext {
  dialogues: Dialogue[];
  learningItems: LearningItem[];
  /** 대화문별 ✨ 표현 (없어도 됨) */
  useful?: Map<string, UsefulModel>;
}

interface Target {
  kind: MistakeKind;
  text: string;
  meaningKo: string;
  parts: string[];
  mistake: MistakeItem | null;
  dialogue: Dialogue;
  line: DialogueLine | null;
  learningItemId: string | null;
  examples: { en: string; ko: string }[];
}

const MAX_KO = 160;
const sameText = (a: string, b: string) => normKey(a) === normKey(b);

function examplesFor(t: { kind: MistakeKind; text: string; learningItemId: string | null }, d: Dialogue, ctx: PracticeContext): { en: string; ko: string }[] {
  if (t.kind === 'word' || t.kind === 'line') return [];
  const out: { en: string; ko: string }[] = [];
  const usage = (d.chunkUsages ?? []).find((u) => u.learningItemId === t.learningItemId || sameText(u.text, t.text));
  const item = ctx.learningItems.find((li) => li.id === (t.learningItemId ?? usage?.learningItemId));
  if (usage?.example?.en && usage.example.ko) out.push(usage.example);
  for (const e of item?.chunk?.examples ?? []) out.push(e);
  for (const e of item?.chunk?.swapExamples ?? []) out.push(e);
  for (const p of d.phrases ?? []) if (sameText(p.base, t.text)) for (const e of p.swapExamples ?? []) out.push(e);
  const view = ctx.useful?.get(d.id)?.items.find((x) => sameText(x.base, t.text));
  for (const e of view?.pattern?.examples ?? []) out.push(e);
  const seen = new Set<string>();
  return out.filter((e) => {
    const k = normKey(e.en);
    if (!e.en?.trim() || !e.ko?.trim() || e.ko.length > MAX_KO || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function partsFor(text: string, learningItemId: string | null, ctx: PracticeContext): string[] {
  const item = learningItemId ? ctx.learningItems.find((li) => li.id === learningItemId) : null;
  return item?.chunk?.parts?.length ? item.chunk.parts : [text];
}

/** 대화문에서 그 표현이 나오는 줄 */
function lineOf(d: Dialogue, text: string, lineId?: string): DialogueLine | null {
  if (lineId) {
    const l = d.lines.find((x) => x.id === lineId);
    if (l) return l;
  }
  const k = normKey(text);
  return d.lines.find((l) => normKey(lineText(l)).includes(k)) ?? null;
}

function targetsOfDialogue(d: Dialogue, ctx: PracticeContext, mistakes: MistakeItem[]): Target[] {
  const out: Target[] = [];
  const has = (text: string) => out.some((t) => sameText(t.text, text));
  // 1. 이 대화문에서 틀린 표현 (많이·최근에 틀린 순)
  for (const m of mistakes.filter((x) => x.dialogueId === d.id && !x.resolvedAt).sort((a, b) => b.wrongCount - a.wrongCount || b.lastWrongAt.localeCompare(a.lastWrongAt))) {
    if (has(m.text)) continue;
    out.push(fromMistake(m, d, ctx));
  }
  // 2. ★ 핵심 Chunk → 3. 추가 표현 · ✨ 표현
  const usages = [...(d.chunkUsages ?? [])].sort((a, b) => (a.kind === 'extra' ? 1 : 0) - (b.kind === 'extra' ? 1 : 0));
  for (const u of usages) {
    if (has(u.text)) continue;
    const line = lineOf(d, u.usedAs);
    out.push({ kind: 'chunk', text: u.text, meaningKo: u.meaningInContext, parts: partsFor(u.text, u.learningItemId, ctx), mistake: null, dialogue: d, line, learningItemId: u.learningItemId, examples: examplesFor({ kind: 'chunk', text: u.text, learningItemId: u.learningItemId }, d, ctx) });
  }
  for (const v of ctx.useful?.get(d.id)?.items ?? []) {
    if (has(v.base)) continue;
    const line = d.lines.find((l) => l.id === v.lineIds[0]) ?? null;
    out.push({ kind: 'phrase', text: v.base, meaningKo: v.meaningKo, parts: [v.base], mistake: null, dialogue: d, line, learningItemId: null, examples: examplesFor({ kind: 'phrase', text: v.base, learningItemId: null }, d, ctx) });
  }
  return out;
}

function fromMistake(m: MistakeItem, d: Dialogue, ctx: PracticeContext): Target {
  return {
    kind: m.kind,
    text: m.text,
    meaningKo: m.meaningKo,
    parts: m.kind === 'line' ? [] : partsFor(m.text, m.learningItemId, ctx),
    mistake: m,
    dialogue: d,
    line: lineOf(d, m.usedAs, m.lineId),
    learningItemId: m.learningItemId,
    examples: examplesFor(m, d, ctx),
  };
}

/** 한 표현으로 낼 수 있는 문제들 — 새 상황 예문을 먼저, 대화문 속 문장은 마지막 */
function questionsOf(t: Target): PracticeQuestion[] {
  const base = {
    target: { kind: t.kind, text: t.text, meaningKo: t.meaningKo, parts: t.parts },
    mistakeId: t.mistake?.id ?? null,
  };
  const line = t.line;
  const input: MistakeInput = t.mistake
    ? { kind: t.mistake.kind, text: t.mistake.text, usedAs: t.mistake.usedAs, meaningKo: t.mistake.meaningKo, sentenceEn: t.mistake.sentenceEn, sentenceKo: t.mistake.sentenceKo, dialogueId: t.mistake.dialogueId, dialogueTitle: t.mistake.dialogueTitle, lineId: t.mistake.lineId, learningItemId: t.mistake.learningItemId }
    : { kind: t.kind, text: t.text, usedAs: line ? (matchAllParts(lineText(line), t.parts)[0]?.surface ?? t.text) : t.text, meaningKo: t.meaningKo, sentenceEn: line ? lineText(line) : '', sentenceKo: line?.korean ?? '', dialogueId: t.dialogue.id, dialogueTitle: t.dialogue.title, lineId: line?.id ?? '', learningItemId: t.learningItemId };
  const qs: PracticeQuestion[] = t.examples
    .filter((e) => !line || !sameText(e.en, lineText(line)))
    .map((e, i) => ({ ...base, id: `${t.dialogue.id}:${normKey(t.text)}:ex${i}`, promptKo: e.ko, answerEn: e.en, source: 'example' as const, input }));
  if (line && line.korean.trim()) qs.push({ ...base, id: `${t.dialogue.id}:${normKey(t.text)}:line`, promptKo: line.korean, answerEn: lineText(line), source: 'dialogue', input });
  if (!line && t.mistake?.sentenceKo) qs.push({ ...base, id: `${t.mistake.id}:saved`, promptKo: t.mistake.sentenceKo, answerEn: t.mistake.sentenceEn, source: 'dialogue', input });
  return qs;
}

/** 표현 순서대로 한 문제씩 돌아가며 고른다 (틀린 표현이 앞에 있으므로 먼저·많이 나온다) */
function pick(targets: Target[], count: number, avoid?: Set<string>): PracticeQuestion[] {
  const all = targets.map(questionsOf);
  // 이미 낸 문제(avoid)는 뒤로 — 새 문제를 먼저 돌아가며 고르고, 부족할 때만 다시 낸다
  const fresh = all.map((qs) => qs.filter((q) => !avoid?.has(q.id)));
  const again = all.map((qs) => qs.filter((q) => avoid?.has(q.id)));
  const out: PracticeQuestion[] = [];
  const used = new Set<string>();
  for (const pools of [fresh, again]) {
    for (let round = 0; out.length < count && pools.some((p) => p.length > round); round++) {
      for (const pool of pools) {
        const q = pool[round];
        if (!q || used.has(normKey(q.answerEn))) continue;
        used.add(normKey(q.answerEn));
        out.push(q);
        if (out.length >= count) break;
      }
    }
  }
  return out;
}

/** 대화문 마무리: 이 대화문의 틀린 표현 → 핵심 Chunk → 추가 표현 순 */
export function buildDialoguePractice(d: Dialogue, ctx: PracticeContext, mistakes: MistakeItem[], count = 5, avoid?: Set<string>): PracticeQuestion[] {
  return pick(targetsOfDialogue(d, ctx, mistakes), count, avoid);
}

/** 보관함 복습: 아직 못 외운 틀린 표현 (많이 틀리고, 연속으로 맞힌 횟수가 적고, 오래된 순) */
export function buildBoxPractice(mistakes: MistakeItem[], ctx: PracticeContext, count = 5, avoid?: Set<string>): PracticeQuestion[] {
  const byId = new Map(ctx.dialogues.map((d) => [d.id, d]));
  const targets = mistakes
    .filter((m) => !m.resolvedAt && !m.removedAt && byId.has(m.dialogueId))
    .sort((a, b) => a.rightStreak - b.rightStreak || b.wrongCount - a.wrongCount || (a.lastPracticedAt ?? '').localeCompare(b.lastPracticedAt ?? ''))
    .map((m) => fromMistake(m, byId.get(m.dialogueId)!, ctx));
  return pick(targets, count, avoid);
}

// ─────────────────────────────────────────────
// 답 확인 (자동은 참고용 — 맞았는지는 사용자가 고른다)
// ─────────────────────────────────────────────

export interface AnswerCheck {
  /** 써 볼 표현이 답에 들어 있음 (null = 확인할 수 없음: 단어·줄 전체·모범 답에서도 못 찾음) */
  usedTarget: boolean | null;
  /** 모범 답안 단어 중 내 답에 있는 비율 (0~1) */
  overlap: number;
  /** 모범 답안에서 표현 위치 (강조용) */
  answerSpans: [number, number][];
}

export function checkAnswer(q: PracticeQuestion, mine: string): AnswerCheck {
  const answerMatch = q.target.parts.length ? matchAllParts(q.answerEn, q.target.parts)[0] : undefined;
  const words = wordsOf(q.answerEn).map((w) => w.w);
  const mineWords = new Set(wordsOf(mine).map((w) => w.w));
  const overlap = words.length ? words.filter((w) => mineWords.has(w)).length / words.length : 0;
  let usedTarget: boolean | null = null;
  if (q.target.kind === 'line') usedTarget = null;
  else if (answerMatch) {
    // 모범 답의 실제 형태(예: looked tired) 또는 기본형 parts가 들어 있으면 사용한 것으로
    usedTarget = matchAllParts(mine, q.target.parts).length > 0 || matchAllParts(mine, [answerMatch.surface]).length > 0;
  } else if (q.target.kind === 'word') usedTarget = mineWords.has(normKey(q.target.text));
  return { usedTarget: mine.trim() ? usedTarget : null, overlap, answerSpans: answerMatch?.spans ?? [] };
}
