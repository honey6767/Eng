import { AI_ASK_PROMPT_VERSION, ASK_LIMITS, type AiAskRequest } from '@/types/aiApi';
import { normKey } from '@/repositories/mistakeStore';
import { sameQuestion, type AskAlternative, type AskMine, type AskVerdict, type QuestionStore, type SentenceQuestion } from '@/repositories/questionStore';
import { runAiTask, markApplied, type TaskDeps, type TaskProgress } from '@/services/ai/taskRunner';

/**
 * 문장에 대해 AI에게 묻기 — Gemini(서버 키, 무료 한도 안)로
 * - 사용자가 질문을 보낼 때만 1회 요청. 같은 줄에 같은 질문은 저장된 답을 다시 보여 준다(새 요청 없음).
 * - 서버 하루 상한·무료 한도에 걸리면 그대로 멈추고 알린다 (자동 재시도 없음, 유료 전환 없음).
 */

export type AskDeps = TaskDeps & { questions: Pick<QuestionStore, 'list' | 'add'> };

export interface AskContext {
  sentenceEn: string;
  sentenceKo: string;
  /** 앞뒤 줄 (예: "A: … / B: …") */
  contextEn: string;
  dialogueId: string | null;
  dialogueTitle: string;
  lineIds: string[];
}

/** 질문 고르기 버튼 — 누르면 입력칸에 채워 준다 (보내기 전에 고칠 수 있음) */
export const ASK_TEMPLATES: { label: string; text: string; caret?: boolean }[] = [
  { label: '이렇게 말해도 돼요?', text: '“”라고 말해도 돼요? 원어민도 많이 써요?', caret: true },
  { label: '어떤 느낌이에요?', text: '이 문장은 어떤 느낌·상황에서 써요?' },
  { label: '비슷한 다른 표현', text: '같은 상황에서 원어민이 자주 쓰는 다른 표현도 알려 주세요.' },
  { label: '왜 이렇게 써요?', text: '여기서 왜 이 단어(표현)를 썼어요?' },
];

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export function buildAskRequest(ctx: AskContext, question: string): AiAskRequest {
  const L = ASK_LIMITS;
  return {
    task: 'ask',
    sentenceEn: ctx.sentenceEn.replace(/\s+/g, ' ').trim().slice(0, L.sentenceChars),
    sentenceKo: ctx.sentenceKo.trim().slice(0, L.koChars),
    contextEn: ctx.contextEn.trim().slice(0, L.contextChars),
    question: question.replace(/\s+/g, ' ').trim().slice(0, L.questionChars),
    promptVersion: AI_ASK_PROMPT_VERSION,
  };
}

/** Gemini 결과 검사 — 답이 없으면 실패 · 내 문장은 영어가 있을 때만 · 다른 표현은 원래 문장·내 문장과 다른 것만(최대 3) */
export function parseAnswer(text: string, sentenceEn: string): Pick<SentenceQuestion, 'answerKo' | 'mine' | 'alternatives'> | null {
  let r: Record<string, unknown>;
  try {
    r = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  const answerKo = clean(r?.answerKo, 1200);
  if (!answerKo) return null;
  const m = (r.mine ?? {}) as Record<string, unknown>;
  const verdict: AskVerdict = m.verdict === 'common' || m.verdict === 'awkward' ? m.verdict : 'ok';
  const mineEn = clean(m.en, 300);
  const mine: AskMine | null = /[A-Za-z]{2,}/.test(mineEn) ? { en: mineEn, verdict, noteKo: clean(m.noteKo, 300) } : null;
  const seen = new Set([normKey(sentenceEn), ...(mine ? [normKey(mine.en)] : [])]);
  const alternatives: AskAlternative[] = [];
  for (const a of (Array.isArray(r.alternatives) ? r.alternatives : []) as Record<string, unknown>[]) {
    const alt = { en: clean(a?.en, 300), ko: clean(a?.ko, 300), noteKo: clean(a?.noteKo, 200) };
    if (!/[A-Za-z]{2,}/.test(alt.en) || seen.has(normKey(alt.en))) continue;
    seen.add(normKey(alt.en));
    alternatives.push(alt);
    if (alternatives.length >= 3) break;
  }
  return { answerKo, mine, alternatives };
}

export type AskOutcome = { ok: true; question: SentenceQuestion; reused: boolean } | { ok: false; code: string; message: string };

export async function askAboutSentence(deps: AskDeps, ctx: AskContext, question: string, onProgress: (p: TaskProgress) => void = () => {}): Promise<AskOutcome> {
  const body = buildAskRequest(ctx, question);
  if (body.question.length < 2) return { ok: false, code: 'empty', message: '질문을 적어 주세요.' };
  const before = (await deps.questions.list()).find((q) => sameQuestion(q, body.sentenceEn, body.question));
  if (before) return { ok: true, question: before, reused: true };
  const key = `ask:${hash(`${normKey(body.sentenceEn)}\n${normKey(body.question)}`)}`;
  const retryFailed = (await deps.store.getTask(key))?.status === 'failed';
  const out = await runAiTask(key, () => body, deps, onProgress, undefined, { origin: 'user', retryFailed });
  if (!out.ok) return { ok: false, code: out.code, message: out.message };
  const parsed = parseAnswer(out.text, body.sentenceEn);
  if (!parsed) return { ok: false, code: 'invalid_result', message: 'AI 답을 읽지 못했어요. 질문을 조금 바꿔서 다시 보내 주세요.' };
  const saved = await deps.questions.add({ ...parsed, sentenceEn: body.sentenceEn, sentenceKo: ctx.sentenceKo, dialogueId: ctx.dialogueId, dialogueTitle: ctx.dialogueTitle, lineIds: ctx.lineIds, question: body.question, requestId: out.requestId }, key);
  await markApplied(deps.store, key);
  return { ok: true, question: saved, reused: false };
}

function hash(s: string): string {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return `${(h >>> 0).toString(36)}-${s.length}`;
}

export const VERDICT_LABEL: Record<AskVerdict, string> = { common: '원어민이 많이 써요', ok: '써도 돼요 · 느낌이 조금 달라요', awkward: '어색해요' };
