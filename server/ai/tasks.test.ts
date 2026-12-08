import { describe, expect, it } from 'vitest';
import { bodyHashSource, buildContentPrompt, buildDialoguePrompt, validateTaskRequest } from './tasks.ts';
import { createBodyFor } from './gemini.ts';
import { handleAiExtract, DEFAULT_AI_CAPS } from './extractHandler.ts';
import { memoryLedgerStore } from './ledger.ts';
import { createMockGemini } from './mockGemini.ts';

const content = { task: 'content', videoId: 'eNODHkrNuDA', title: '[Day 11] 필요해', seriesKind: 'day', dayNumber: 11, transcript: '00:10 1. I could use a little break right now.\n00:20 2. That sounds like a good idea.', promptVersion: 'c1' };
const dialogue = {
  task: 'dialogue',
  chunks: [
    { ref: 'li-1', text: 'could use', meaningKo: '~가 필요하다', day: 11, source: 'Day 11' },
    { ref: 'li-2', text: 'sounds like', meaningKo: '~인 것 같다', day: 12, source: 'Day 12' },
    { ref: 'li-3', text: 'figure out', meaningKo: '알아내다', day: 13, source: 'Day 13' },
  ],
  lineCount: 8,
  promptVersion: 'd1',
};

describe('AI 작업 요청 검사', () => {
  it('기존 자막 추출 요청은 그대로 통과하고 해시 형식도 예전과 같다', () => {
    const r = validateTaskRequest({ videoId: 'eNODHkrNuDA', durationSec: 295, promptVersion: 'v1' })!;
    expect(r).toEqual({ videoId: 'eNODHkrNuDA', durationSec: 295, promptVersion: 'v1' });
    expect(bodyHashSource(r)).toBe('eNODHkrNuDA|295|v1');
  });
  it('content·dialogue 요청 검사', () => {
    expect(validateTaskRequest(content)).toMatchObject({ task: 'content', seriesKind: 'day', dayNumber: 11 });
    expect(validateTaskRequest({ ...content, seriesKind: 'x' })).toBeNull();
    expect(validateTaskRequest({ ...content, transcript: 'short' })).toBeNull();
    expect(validateTaskRequest({ ...content, transcript: 'a'.repeat(60_001) })).toBeNull();
    expect(validateTaskRequest(dialogue)).toMatchObject({ task: 'dialogue', lineCount: 8 });
    expect(validateTaskRequest({ ...dialogue, chunks: dialogue.chunks.slice(0, 1) })).toBeNull();
    expect(validateTaskRequest({ ...dialogue, chunks: [dialogue.chunks[0], dialogue.chunks[0]] })).toBeNull();
    expect(validateTaskRequest({ ...dialogue, chunks: [{ ...dialogue.chunks[0], ref: 'bad ref!' }, dialogue.chunks[1]] })).toBeNull();
    expect(validateTaskRequest({ ...dialogue, task: 'other' })).toBeNull();
  });
  it('프롬프트: Day는 번호·원문 보존, 일반은 맥락 선별, 대화문은 학습 Chunk만 표시', () => {
    const day = buildContentPrompt(validateTaskRequest(content) as never);
    expect(day).toContain('번호와 순서 그대로');
    expect(day).toContain('개수를 채우려고 만들지 않습니다');
    expect(day).toContain('1. I could use a little break right now.');
    const gen = buildContentPrompt({ ...(validateTaskRequest(content) as object), seriesKind: 'general', dayNumber: null } as never);
    expect(gen).toContain('무조건 고르지 않습니다');
    const dl = buildDialoguePrompt(validateTaskRequest(dialogue) as never);
    expect(dl).toContain('ref=li-2 | sounds like');
    expect(dl).toContain('목록에 없는 표현을 배운 표현으로 표시하지 않습니다');
  });
  it('텍스트 작업은 영상 주소를 보내지 않는다', () => {
    const b = createBodyFor('gemini-3.6-flash', validateTaskRequest(content)!);
    expect(JSON.stringify(b.input)).not.toContain('youtube.com');
    expect(b.input).toHaveLength(1);
  });
});

describe('장부: content·dialogue도 식별자당 생성 1회, 요청 수만 센다', () => {
  it('생성 1회 → 같은 식별자로 조회 → 결과', async () => {
    const store = memoryLedgerStore();
    const g = createMockGemini();
    const deps = { store, gemini: g, caps: DEFAULT_AI_CAPS, now: () => Date.parse('2026-11-16T10:00:00Z') };
    const key = '11111111-1111-4111-8111-111111111111';
    const a = await handleAiExtract({ idempotencyKey: key, body: dialogue }, deps);
    expect(a.status).toBe(202);
    const b = await handleAiExtract({ idempotencyKey: key, body: dialogue }, deps);
    const c = b.body.state === 'succeeded' ? b : await handleAiExtract({ idempotencyKey: key, body: dialogue }, deps);
    expect(c.body.state).toBe('succeeded');
    expect(g.createCalls).toEqual(['dialogue']);
    const usage = store.getUsage('2026-11-16');
    expect(usage).toEqual({ pacificDate: '2026-11-16', videoSec: 0, requests: 1 });
    // 같은 내용이면 다른 식별자(다른 기기)여도 보관 결과를 받는다 — 생성 없음
    const other = await handleAiExtract({ idempotencyKey: '22222222-2222-4222-8222-222222222222', body: dialogue }, deps);
    expect(other.body.state).toBe('succeeded');
    expect(g.createCalls).toEqual(['dialogue']);
  });
});

describe('북마크 예문(bmexamples)·내 문장 봐 주기(sentcheck)', () => {
  const bx = { task: 'bmexamples', promptVersion: 'bx2', items: [{ ref: 'bm|could really use a coffee', text: 'could really use a coffee', contextEn: 'I could really use a coffee.', contextKo: '커피가 정말 필요해.' }] };
  const sc = { task: 'sentcheck', promptVersion: 'sc1', expression: 'could really use', meaningKo: '정말 필요해', sentence: 'i could really use a nap' };

  it('요청 검사: 개수·길이·중복 ref·빈 문장 거절, 텍스트만 보낸다', () => {
    expect(validateTaskRequest(bx)).toEqual(bx);
    expect(validateTaskRequest(sc)).toEqual(sc);
    expect(validateTaskRequest({ ...bx, items: [] })).toBeNull();
    expect(validateTaskRequest({ ...bx, items: Array.from({ length: 11 }, (_, i) => ({ ...bx.items[0], ref: `r${i}` })) })).toBeNull();
    expect(validateTaskRequest({ ...bx, items: [bx.items[0], bx.items[0]] })).toBeNull();
    expect(validateTaskRequest({ ...bx, items: [{ ...bx.items[0], text: 'x'.repeat(401) }] })).toBeNull();
    expect(validateTaskRequest({ ...bx, items: [{ ...bx.items[0], hints: ['could use'] }] })).toMatchObject({ items: [{ hints: ['could use'] }] });
    expect(validateTaskRequest({ ...bx, items: [{ ...bx.items[0], hints: Array(7).fill('x') }] })).toBeNull();
    expect(JSON.stringify(createBodyFor('gemini-x', validateTaskRequest({ ...bx, items: [{ ...bx.items[0], hints: ['could use'] }] })!))).toContain('대화문에서 배운 Chunk(참고): could use');
    expect(validateTaskRequest({ ...sc, sentence: ' ' })).toBeNull();
    expect(validateTaskRequest({ ...sc, sentence: 'x'.repeat(401) })).toBeNull();
    for (const b of [bx, sc]) {
      const body = createBodyFor('gemini-x', validateTaskRequest(b)!) as { input: { type: string }[] };
      expect(body.input.every((i) => i.type === 'text')).toBe(true);
    }
    const p = JSON.stringify(createBodyFor('gemini-x', validateTaskRequest(bx)!));
    expect(p).toContain('could really use a coffee');
    expect(p).toContain('2~3개');
  });

  it('장부: 요청 수만 세고, 같은 내용은 보관 결과 재사용 · 사용량에 따로 표시', async () => {
    const store = memoryLedgerStore();
    const g = createMockGemini();
    const deps = { store, gemini: g, caps: { ...DEFAULT_AI_CAPS, minGapMs: 0 }, now: () => Date.parse('2026-12-08T10:00:00Z') };
    for (const [i, body] of [bx, sc].entries()) {
      const key = `3333333${i}-3333-4333-8333-333333333333`;
      let r = await handleAiExtract({ idempotencyKey: key, body: { ...body, origin: 'user' } }, deps);
      for (let n = 0; n < 3 && r.body.state !== 'succeeded'; n++) r = await handleAiExtract({ idempotencyKey: key, body: { ...body, origin: 'user' } }, deps);
      expect(r.body.state).toBe('succeeded');
      const out = JSON.parse((r.body as { resultText: string }).resultText);
      if (body === bx) expect(out.items[0]).toMatchObject({ chunks: [{ text: 'could really use' }], examples: [{}, {}, {}] });
      else expect(out).toMatchObject({ natural: false, corrected: 'I could really use a nap' });
    }
    expect(g.createCalls).toEqual(['bmexamples', 'sentcheck']);
    expect(store.getUsage('2026-12-08')).toMatchObject({ videoSec: 0, requests: 2 });
    const again = await handleAiExtract({ idempotencyKey: '44444444-4444-4444-8444-444444444444', body: sc }, deps);
    expect(again.body.state).toBe('succeeded');
    expect(g.createCalls).toHaveLength(2);
    const { readUsage } = await import('./extractHandler.ts');
    expect(readUsage(store, DEFAULT_AI_CAPS, Date.parse('2026-12-08T10:00:00Z')).coach).toEqual({ used: 2 });
  });
});

describe('문장 질문(ask)', () => {
  const ak = { task: 'ask', promptVersion: 'ak1', sentenceEn: 'I could really use a coffee.', sentenceKo: '커피가 정말 필요해.', contextEn: 'A: Long day? / B: I could really use a coffee.', question: "I'm dying for a coffee라고 해도 원어민이 많이 써요?" };

  it('요청 검사: 길이·빈 질문 거절, 텍스트만 · 프롬프트에 문장·질문', () => {
    expect(validateTaskRequest(ak)).toEqual(ak);
    expect(validateTaskRequest({ ...ak, question: ' ' })).toBeNull();
    expect(validateTaskRequest({ ...ak, question: 'x'.repeat(401) })).toBeNull();
    expect(validateTaskRequest({ ...ak, sentenceEn: '' })).toBeNull();
    expect(validateTaskRequest({ ...ak, contextEn: 'x'.repeat(1201) })).toBeNull();
    expect(validateTaskRequest({ ...ak, contextEn: '' })).toMatchObject({ contextEn: '' });
    const body = createBodyFor('gemini-x', validateTaskRequest(ak)!) as { input: { type: string }[] };
    expect(body.input.every((i) => i.type === 'text')).toBe(true);
    const p = JSON.stringify(body);
    expect(p).toContain('I could really use a coffee.');
    expect(p).toContain("I'm dying for a coffee");
    expect(p).toContain('common');
  });

  it('장부: 요청 1회로 세고 같은 질문은 재사용 · 사용량 ask', async () => {
    const store = memoryLedgerStore();
    const g = createMockGemini();
    const deps = { store, gemini: g, caps: { ...DEFAULT_AI_CAPS, minGapMs: 0 }, now: () => Date.parse('2026-12-08T10:00:00Z') };
    const key = '55555555-5555-4555-8555-555555555555';
    let r = await handleAiExtract({ idempotencyKey: key, body: { ...ak, origin: 'user' } }, deps);
    for (let n = 0; n < 3 && r.body.state !== 'succeeded'; n++) r = await handleAiExtract({ idempotencyKey: key, body: { ...ak, origin: 'user' } }, deps);
    expect(r.body.state).toBe('succeeded');
    expect(JSON.parse((r.body as { resultText: string }).resultText)).toMatchObject({ mine: { en: "I'm dying for a coffee", verdict: 'common' } });
    const again = await handleAiExtract({ idempotencyKey: '66666666-6666-4666-8666-666666666666', body: ak }, deps);
    expect(again.body.state).toBe('succeeded');
    expect(g.createCalls).toEqual(['ask']);
    expect(store.getUsage('2026-12-08')).toMatchObject({ videoSec: 0, requests: 1 });
    const { readUsage } = await import('./extractHandler.ts');
    expect(readUsage(store, DEFAULT_AI_CAPS, Date.parse('2026-12-08T10:00:00Z')).ask).toEqual({ used: 1 });
  });
});
