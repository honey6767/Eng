import { AI_SITUDLG_PROMPT_VERSION, SITU_LIMITS, type AiSituCheckRequest, type AiSituDialogueRequest } from '@/types/aiApi';
import type { ReviewItem } from '@/repositories/reviewItemStore';
import type { Rating } from '@/types/models';
import type { SituCheck, SituFix, SituPractice, SituVerdict } from '@/repositories/situStore';
import { guessChunk } from '@/services/reviewGame/game';
import { chunkForms } from '@/services/notesDialogue/notesDialogue';

/**
 * 다른 상황 대화문 완성 (순수 함수)
 * 저장한 Chunk → AI가 전혀 다른 일상 상황의 짧은 A/B 대화를 만들고 그 Chunk가 들어갈 줄을 빈칸으로(한국어 상황 힌트만)
 * → 학습자가 그 줄을 영어로 → AI가 빨간 펜으로 첨삭(틀린 곳 · 고친 문장 · 더 자연스러운 표현)
 */

const loose = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[‘’‛′]/g, "'").replace(/[“”″]/g, '"').replace(/\s+/g, ' ').trim();
const txt = (v: unknown, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** 연습할 Chunk — 핵심 표현 → 드래그로 고른 부분 → 문장에서 고른 표현 */
export function chunkOfItem(it: Pick<ReviewItem, 'coreChunk' | 'focus' | 'sentence'>): string {
  return (it.coreChunk || it.focus || guessChunk(it.sentence)).slice(0, SITU_LIMITS.chunkChars);
}

/** Chunk를 (활용형 포함 대략) 썼는지 — 기본형 그대로이거나, 단어마다 앞부분이 이어서 나오면 씀 (end up → ended up) */
/** 자주 쓰는 불규칙 동사 → 기본형 (시제를 바꿔 써도 표현을 쓴 것으로) */
const IRREGULAR: Record<string, string> = Object.fromEntries(
  (
    'go:went,gone,goes,going|be:am,is,are,was,were,been,being|do:did,done,does,doing|have:had,has,having|get:got,gotten,gets,getting|make:made,makes,making|take:took,taken,takes,taking|come:came,comes,coming|see:saw,seen,sees,seeing|feel:felt|think:thought|buy:bought|say:said,says|tell:told|know:knew,known|leave:left|keep:kept|find:found|give:gave,given|run:ran,running|eat:ate,eaten|sleep:slept|spend:spent|meet:met|sit:sat,sitting|stand:stood|bring:brought|catch:caught|teach:taught|fall:fell,fallen|forget:forgot,forgotten|begin:began,begun|drink:drank,drunk|drive:drove,driven|write:wrote,written|ride:rode,ridden|wake:woke,woken|swim:swam,swum|pay:paid|lose:lost|hear:heard|hold:held|send:sent|lend:lent|build:built|win:won|put:puts,putting|set:sets,setting|cut:cuts,cutting|let:lets,letting|hit:hits,hitting|quit:quits,quitting|grab:grabbed|stop:stopped|plan:planned,planning|chill:chilled'
  )
    .split('|')
    .flatMap((g) => {
      const [base, forms] = g.split(':');
      return forms.split(',').map((f) => [f, base] as const);
    }),
);
const toBase = (text: string) => text.replace(/[A-Za-z]+/g, (w) => IRREGULAR[w.toLowerCase()] ?? w);

export function usesChunk(answer: string, chunk: string): boolean {
  return matchChunk(answer, chunk) || matchChunk(toBase(answer), toBase(chunk));
}

function matchChunk(answer: string, chunk: string): boolean {
  const words = loose(answer).split(/[^a-z']+/).filter(Boolean);
  for (const form of chunkForms(chunk)) {
    const parts = loose(form).replace(/~\S*/g, ' ').split(/[^a-z']+/).filter(Boolean);
    if (!parts.length) continue;
    const match = (w: string, p: string) => (p.length <= 2 ? w === p : w.startsWith(p.slice(0, Math.min(4, p.length - 1))));
    for (let i = 0; i + parts.length <= words.length; i++) if (parts.every((p, k) => match(words[i + k], p))) return true;
  }
  return false;
}

export function buildSituRequest(it: ReviewItem, chunk: string, avoid: string[]): AiSituDialogueRequest {
  return {
    task: 'situdlg',
    chunk,
    meaningKo: it.meaning.slice(0, SITU_LIMITS.meaningChars),
    sentence: it.sentence.slice(0, SITU_LIMITS.sentenceChars),
    avoid: avoid.filter(Boolean).slice(-SITU_LIMITS.maxAvoid).map((x) => x.slice(0, SITU_LIMITS.avoidChars)),
    promptVersion: AI_SITUDLG_PROMPT_VERSION,
  };
}

export type SituParsed = Pick<SituPractice, 'situationKo' | 'lines' | 'blankIndex' | 'hintKo'>;

/** AI 대화 → 연습 재료. 빈칸 줄은 Chunk가 실제로 든 줄로 맞춘다 */
export function parseSituDialogue(text: string, chunk: string): SituParsed | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const lines = (Array.isArray(raw.lines) ? (raw.lines as Record<string, unknown>[]) : [])
    .map((l) => ({ speaker: l?.speaker === 'B' ? ('B' as const) : ('A' as const), en: txt(l?.en, SITU_LIMITS.lineChars), ko: txt(l?.ko, SITU_LIMITS.lineChars) }))
    .filter((l) => l.en)
    .slice(0, SITU_LIMITS.maxLines);
  if (lines.length < 3) return null;
  let blank = typeof raw.blankIndex === 'number' && Number.isInteger(raw.blankIndex) ? raw.blankIndex : -1;
  const withChunk = lines.map((l, i) => (usesChunk(l.en, chunk) ? i : -1)).filter((i) => i >= 0);
  if (!(blank >= 0 && blank < lines.length && withChunk.includes(blank))) blank = withChunk.find((i) => i > 0) ?? withChunk[0] ?? (blank >= 0 && blank < lines.length ? blank : -1);
  if (blank < 0) return null;
  const hintKo = txt(raw.hintKo, 200) || lines[blank].ko;
  if (!hintKo) return null;
  return { situationKo: txt(raw.situationKo, 200), lines, blankIndex: blank, hintKo };
}

export function buildCheckRequest(p: SituPractice, answer: string): AiSituCheckRequest {
  return {
    task: 'situcheck',
    chunk: p.chunk,
    situationKo: p.situationKo.slice(0, SITU_LIMITS.meaningChars),
    lines: p.lines.map((l, i) => ({ speaker: l.speaker, en: i === p.blankIndex ? '____' : l.en })),
    hintKo: p.hintKo.slice(0, SITU_LIMITS.meaningChars),
    modelAnswer: p.lines[p.blankIndex].en,
    answer: answer.trim().slice(0, SITU_LIMITS.answerChars),
    promptVersion: AI_SITUDLG_PROMPT_VERSION,
  };
}

const VERDICTS: SituVerdict[] = ['great', 'ok', 'wrong'];

export function parseSituCheck(text: string, answer: string, at: string): SituCheck | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const verdict = VERDICTS.includes(raw.verdict as SituVerdict) ? (raw.verdict as SituVerdict) : null;
  if (!verdict) return null;
  const fixes: SituFix[] = (Array.isArray(raw.fixes) ? (raw.fixes as Record<string, unknown>[]) : [])
    .map((f) => ({ wrong: txt(f?.wrong, 200), right: txt(f?.right, 200), whyKo: txt(f?.whyKo, 300) }))
    .filter((f) => (f.wrong || f.right) && f.wrong !== f.right)
    .slice(0, 8);
  return { answer, verdict, usedChunk: raw.usedChunk === true, corrected: txt(raw.corrected) || answer, fixes, better: txt(raw.better), commentKo: txt(raw.commentKo, 400), ai: true, at };
}

/** AI 첨삭을 못 받았을 때 — 표현을 썼는지만 앱이 확인하고 모범 답을 보여 준다 */
export function localCheck(p: SituPractice, answer: string, at: string): SituCheck {
  return { answer, verdict: null, usedChunk: usesChunk(answer, p.chunk), corrected: '', fixes: [], better: p.lines[p.blankIndex].en, commentKo: '', ai: false, at };
}

export type PenPiece = { text: string; kind: 'same' | 'wrong' | 'fix' };

/**
 * 빨간 펜 — 학습자 답에서 틀린 부분은 빨간 줄로 긋고 바로 뒤에 고친 글자를 빨간색으로.
 * 답에서 찾지 못한(빠뜨린) 고침은 missing으로 따로.
 */
export function redPen(answer: string, fixes: SituFix[]): { pieces: PenPiece[]; missing: SituFix[] } {
  const marks: { s: number; e: number; fix: SituFix }[] = [];
  const missing: SituFix[] = [];
  const low = answer.toLowerCase();
  for (const f of fixes) {
    if (!f.wrong) {
      missing.push(f);
      continue;
    }
    let from = 0;
    let at = -1;
    // 겹치지 않는 첫 위치 (대소문자 그대로 → 무시 순)
    for (const hay of [answer, low]) {
      const needle = hay === low ? f.wrong.toLowerCase() : f.wrong;
      from = 0;
      while ((at = hay.indexOf(needle, from)) >= 0 && marks.some((m) => at < m.e && m.s < at + needle.length)) from = at + 1;
      if (at >= 0) break;
    }
    if (at < 0) missing.push(f);
    else marks.push({ s: at, e: at + f.wrong.length, fix: f });
  }
  marks.sort((a, b) => a.s - b.s);
  const pieces: PenPiece[] = [];
  let pos = 0;
  for (const m of marks) {
    if (m.s > pos) pieces.push({ text: answer.slice(pos, m.s), kind: 'same' });
    pieces.push({ text: answer.slice(m.s, m.e), kind: 'wrong' });
    if (m.fix.right) pieces.push({ text: m.fix.right, kind: 'fix' });
    pos = m.e;
  }
  if (pos < answer.length) pieces.push({ text: answer.slice(pos), kind: 'same' });
  return { pieces, missing };
}

export const VERDICT_TEXT: Record<SituVerdict, { label: string; tone: 'ok' | 'warn' | 'danger' }> = {
  great: { label: '자연스러워요', tone: 'ok' },
  ok: { label: '뜻은 통해요 · 조금 다듬기', tone: 'warn' },
  wrong: { label: '다시 써 봐요', tone: 'danger' },
};

/** 첨삭 결과 → 보관함 복습 결과 (AI 첨삭일 때만) */
export const ratingOf = (v: SituVerdict): Rating => (v === 'great' ? 'easy' : v === 'ok' ? 'hard' : 'wrong');
