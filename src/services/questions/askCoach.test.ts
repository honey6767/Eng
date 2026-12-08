import { afterEach, describe, expect, it } from 'vitest';
import type { AiClient, AiTransportResult } from '@/services/integrations/aiClient';
import { handleAiExtract, type AiCaps } from '../../../server/ai/extractHandler';
import { memoryLedgerStore } from '../../../server/ai/ledger';
import { createMockGemini } from '../../../server/ai/mockGemini';
import { StudyDatabase } from '@/db/database';
import { QaDatabase } from '@/services/qa/qaDb';
import { createQaStore } from '@/services/qa/qaService';
import { createQuestionStore, questionsForBookmark, QUESTIONS_KEY } from '@/repositories/questionStore';
import { SYNCED_META_KEYS } from '@/services/sync/engine';
import { mergeRecords } from '@/services/sync/merge';
import { askAboutSentence, buildAskRequest, parseAnswer, type AskContext } from './askCoach';

const T = '2026-12-08T10:00:00.000Z';
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const dbs: { delete(): Promise<void> }[] = [];
afterEach(async () => {
  for (const d of dbs.splice(0)) await d.delete();
});

const ctx: AskContext = { sentenceEn: 'I could really use a coffee.', sentenceKo: '커피가 정말 필요해.', contextEn: 'A: Long day? / B: I could really use a coffee.', dialogueId: 'd1', dialogueTitle: '카페', lineIds: ['l2'] };

async function setup(caps: AiCaps = { dailyVideoSec: 6 * 3600, dailyRequests: 20, maxVideoSec: 1800 }) {
  const db = new StudyDatabase(`ask-${++seq}`);
  await db.open();
  const qa = new QaDatabase(`ask-qa-${++seq}`);
  dbs.push(db, qa);
  const gemini = createMockGemini();
  const ledger = memoryLedgerStore();
  const sent: Record<string, unknown>[] = [];
  const client: AiClient = {
    async extract(key, body): Promise<AiTransportResult> {
      sent.push(body as never);
      const r = await handleAiExtract({ idempotencyKey: key, body }, { store: ledger, gemini, caps: { ...caps, minGapMs: 0 }, now: () => Date.parse(T) });
      return { kind: 'response', httpStatus: r.status, body: r.body };
    },
  };
  const questions = createQuestionStore(db, () => new Date(T));
  const deps = { store: createQaStore(qa), client, now: () => new Date(T), newId: uuid, sleep: async () => {}, pollMs: 1, questions };
  return { db, gemini, sent, questions, deps };
}

describe('문장 질문 (AI에게 물어보기)', () => {
  it('보낼 때 1회 요청 → 답·내 문장 판정·다른 표현 저장, 같은 질문은 다시 요청하지 않음', async () => {
    const { gemini, sent, questions, deps } = await setup();
    const r = await askAboutSentence(deps, ctx, "I'm dying for a coffee라고 해도 원어민이 많이 써요?");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.reused).toBe(false);
    expect(sent[0]).toMatchObject({ task: 'ask', origin: 'user', sentenceEn: ctx.sentenceEn, contextEn: ctx.contextEn });
    expect(r.question).toMatchObject({ sentenceKey: 'bm|i could really use a coffee', mine: { en: "I'm dying for a coffee", verdict: 'common' }, saved: false, dialogueId: 'd1', lineIds: ['l2'] });
    // 원래 문장과 같은 '다른 표현'은 빠진다
    expect(r.question.alternatives.map((a) => a.en)).toEqual(['I could go for a coffee.']);
    const again = await askAboutSentence(deps, ctx, "  I'm dying for a coffee라고 해도   원어민이 많이 써요? ");
    expect(again).toMatchObject({ ok: true, reused: true });
    expect(gemini.createCalls).toEqual(['ask']);
    expect(await questions.list()).toHaveLength(1);
  });

  it('서버 하루 상한이면 멈추고 알린다 (저장 없음) · 빈 질문은 보내지 않음', async () => {
    const { gemini, questions, deps } = await setup({ dailyVideoSec: 3600, dailyRequests: 0, maxVideoSec: 1800 });
    expect(await askAboutSentence(deps, ctx, '이 문장 어떤 느낌이에요?')).toMatchObject({ ok: false, code: 'daily_cap' });
    expect(await askAboutSentence(deps, ctx, ' ')).toMatchObject({ ok: false, code: 'empty' });
    expect(gemini.createCalls).toEqual([]);
    expect(await questions.list()).toEqual([]);
  });

  it('북마크·지우기 · 북마크 문장과 연결 · 동기화 대상', async () => {
    const { questions, deps } = await setup();
    const r = await askAboutSentence(deps, ctx, '이 문장 어떤 느낌이에요?');
    if (!r.ok) throw new Error(r.message);
    expect(r.question.mine).toBeNull();
    expect((await questions.setSaved(r.question.id, true))?.saved).toBe(true);
    const all = await questions.list();
    // 같은 줄(전체) 북마크 · 같은 대화문의 그 줄 일부 북마크 둘 다 연결, 다른 줄은 아님
    expect(questionsForBookmark(all, { id: 'bm|i could really use a coffee', dialogueId: null, lineIds: [] })).toHaveLength(1);
    expect(questionsForBookmark(all, { id: 'bm|could really use', dialogueId: 'd1', lineIds: ['l2'] })).toHaveLength(1);
    expect(questionsForBookmark(all, { id: 'bm|x', dialogueId: 'd1', lineIds: ['l3'] })).toHaveLength(0);
    await questions.remove(r.question.id);
    expect(await questions.list()).toEqual([]);
    expect(SYNCED_META_KEYS.has(QUESTIONS_KEY)).toBe(true);
    const box = (items: Record<string, { updatedAt: string }>) => ({ key: QUESTIONS_KEY, value: { version: 1, items } });
    expect(mergeRecords('appMeta', box({ a: { updatedAt: T } }), box({ b: { updatedAt: T } }))).toEqual(box({ a: { updatedAt: T }, b: { updatedAt: T } }));
  });

  it('결과 검사: 답 없으면 실패 · 판정값 정리 · 영어 없는 내 문장은 없음 · 다른 표현 최대 3', () => {
    expect(parseAnswer('nope', ctx.sentenceEn)).toBeNull();
    expect(parseAnswer(JSON.stringify({ answerKo: ' ', mine: {}, alternatives: [] }), ctx.sentenceEn)).toBeNull();
    const alts = ['A one.', 'B two.', 'A one.', 'C three.', 'D four.', '없음'].map((en) => ({ en, ko: '뜻', noteKo: '' }));
    expect(parseAnswer(JSON.stringify({ answerKo: '답', mine: { en: 'I wanna coffee', verdict: 'weird', noteKo: 'n' }, alternatives: [{ en: 'i wanna coffee', ko: '', noteKo: '' }, ...alts] }), ctx.sentenceEn)).toEqual({
      answerKo: '답',
      mine: { en: 'I wanna coffee', verdict: 'ok', noteKo: 'n' },
      alternatives: [{ en: 'A one.', ko: '뜻', noteKo: '' }, { en: 'B two.', ko: '뜻', noteKo: '' }, { en: 'C three.', ko: '뜻', noteKo: '' }],
    });
    expect(parseAnswer(JSON.stringify({ answerKo: '답', mine: { en: '', verdict: 'ok', noteKo: '' }, alternatives: [] }), ctx.sentenceEn)?.mine).toBeNull();
    expect(buildAskRequest({ ...ctx, contextEn: 'x'.repeat(2000) }, 'q?').contextEn).toHaveLength(1200);
  });
});
