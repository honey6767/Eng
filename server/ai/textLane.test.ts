import { describe, expect, it, vi } from 'vitest';
import { handleAiExtract, parseCaps, readUsage, type AiCaps } from './extractHandler.ts';
import { memoryLedgerStore, pacificDate } from './ledger.ts';
import { createMockGemini } from './mockGemini.ts';
import { createGeminiClient, DEFAULT_TEXT_MODELS, isModelUnavailable, parseTextModels } from './gemini.ts';
import { buildGameCheckPrompt, buildGamePrompt, isTextLaneTask, validateTaskRequest } from './tasks.ts';

const KEY = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = Date.parse('2026-12-09T12:00:00Z');
const caps: AiCaps = { dailyVideoSec: 3600, dailyRequests: 5, maxVideoSec: 1800, dailyTextRequests: 3, textMinGapMs: 0, textModel: 'gemini-4-hydrogen' };

const game = (tag = '') => ({
  task: 'game',
  items: [
    { ref: 'ri|a', en: `Are you up for a movie tonight?${tag}`, ko: '오늘 밤 영화 볼래?', chunk: 'Are you up for ~?' },
    { ref: 'ri|b', en: 'I could use a little break.', ko: '좀 쉬고 싶어.', chunk: 'could use' },
  ],
  focusRef: 'ri|a',
  bossRefs: ['ri|a', 'ri|b'],
  promptVersion: 'gm1',
  origin: 'user',
});
const slot = { task: 'gamecheck', mode: 'slot', chunk: 'Are you up for ~?', answers: [{ ko: '볼링 칠래?', answer: 'Are you up for bowling?' }, { ko: '산책할래?', answer: '' }], promptVersion: 'gc1', origin: 'user' };
const boss = { task: 'gamecheck', mode: 'boss', opener: 'What are you up to?', openerKo: '뭐 해?', chunks: ['could use', 'Are you up for ~?'], answer: 'I could use a break. Are you up for coffee?', promptVersion: 'gc1', origin: 'user' };

describe('복습 게임 작업 검사', () => {
  it('game: 문장 1~6개 · ref 중복 없음 · focusRef/bossRefs는 보낸 ref 안에서', () => {
    expect(validateTaskRequest(game())).toMatchObject({ task: 'game', focusRef: 'ri|a', bossRefs: ['ri|a', 'ri|b'] });
    expect(validateTaskRequest({ ...game(), focusRef: 'ri|zz' })).toBeNull();
    expect(validateTaskRequest({ ...game(), bossRefs: [] })).toBeNull();
    expect(validateTaskRequest({ ...game(), bossRefs: ['ri|a', 'ri|a'] })).toBeNull();
    expect(validateTaskRequest({ ...game(), items: [game().items[0], game().items[0]] })).toBeNull();
    expect(validateTaskRequest({ ...game(), items: Array.from({ length: 7 }, (_, i) => ({ ...game().items[0], ref: `r${i}` })), focusRef: 'r0', bossRefs: ['r0'] })).toBeNull();
    expect(isTextLaneTask(validateTaskRequest(game())!)).toBe(true);
  });

  it('gamecheck: slot(답 1~3개, 빈 답 허용) · boss(표현 1~3개, 답 필수)', () => {
    expect(validateTaskRequest(slot)).toMatchObject({ mode: 'slot', answers: [{ answer: 'Are you up for bowling?' }, { answer: '' }] });
    expect(validateTaskRequest(boss)).toMatchObject({ mode: 'boss', chunks: ['could use', 'Are you up for ~?'] });
    expect(validateTaskRequest({ ...boss, answer: '' })).toBeNull();
    expect(validateTaskRequest({ ...boss, chunks: [] })).toBeNull();
    expect(validateTaskRequest({ ...slot, mode: 'x' })).toBeNull();
  });

  it('프롬프트: 상황에는 영어 힌트 금지 · 미션 3개 · 첫마디에 정답 표현 미리 쓰지 않기', () => {
    const p = buildGamePrompt(validateTaskRequest(game()) as never);
    expect(p).toContain('situation_kr');
    expect(p).toContain('영어 단어·철자·첫 글자 힌트는 절대 넣지 않고');
    expect(p).toContain('미션 3개');
    expect(p).toContain('Are you up for ~? / could use');
    expect(buildGameCheckPrompt(validateTaskRequest(slot) as never)).toContain('(비워 둠)');
    expect(buildGameCheckPrompt(validateTaskRequest(boss) as never)).toContain('reply_en');
  });
});

describe('가벼운 텍스트 모델 몫 (영상 분석 상한과 따로)', () => {
  const setup = () => {
    const store = memoryLedgerStore();
    const g = createMockGemini();
    return { store, g, run: (k: string, b: unknown) => handleAiExtract({ idempotencyKey: k, body: b }, { store, gemini: g, caps, now: () => T }) };
  };

  it('바로 받기: 첫 요청에 결과 · 같은 내용은 다시 보내지 않음 · 영상 분석 사용량은 그대로', async () => {
    const { store, g, run } = setup();
    const r = await run(KEY(1), game());
    expect(r.body).toMatchObject({ ok: true, state: 'succeeded', model: 'gemini-4-hydrogen' });
    const pack = JSON.parse((r.body as { resultText: string }).resultText);
    expect(pack.slot_missions.missions).toHaveLength(3);
    const again = await run(KEY(2), game());
    expect(again.body.state).toBe('succeeded');
    expect(g.createCalls).toEqual(['game']);
    const u = readUsage(store, caps, T);
    expect(u.requests).toBe(0);
    expect(u.text).toEqual({ used: 1, cap: 3, model: 'gemini-4-hydrogen' });
  });

  it('하루 상한(3회)을 넘으면 Gemini를 부르지 않는다 — 영상 분석 요청은 계속 가능', async () => {
    const { store, g, run } = setup();
    await run(KEY(1), slot);
    await run(KEY(2), boss);
    await run(KEY(3), game());
    const over = await run(KEY(4), { ...boss, answer: 'I could use some sleep.' });
    expect(over.body).toMatchObject({ ok: false, code: 'daily_cap', consumed: false });
    expect((over.body as { message: string }).message).toContain('복습 게임 AI 상한(3회)');
    expect(g.createCalls).toHaveLength(3);
    const v = await run(KEY(5), { videoId: 'eNODHkrNuDA', durationSec: 60, promptVersion: 'v1', origin: 'user' });
    expect(v.body).toMatchObject({ ok: true, state: 'pending' });
    expect(readUsage(store, caps, T).requests).toBe(1);
  });

  it('가벼운 모델 한도 초과(429): 사용량 되돌린 뒤 그 몫만 오늘 막음 — 영상 분석 몫은 그대로', async () => {
    const { store, g, run } = setup();
    const r = await run(KEY(1), game('[한도]'));
    expect(r.body).toMatchObject({ ok: false, code: 'gemini_quota', consumed: false });
    const u = readUsage(store, caps, T);
    expect(u.text!.used).toBe(3);
    expect(u.requests).toBe(0);
    expect(store.getUsage(pacificDate(T)).requests).toBe(0);
    const next = await run(KEY(2), slot);
    expect(next.body).toMatchObject({ code: 'daily_cap' });
    expect(g.createCalls).toEqual(['game']);
  });

  it('요청 간격: 가벼운 모델끼리만 기다린다', async () => {
    const store = memoryLedgerStore();
    const g = createMockGemini();
    let t = T;
    const c2 = { ...caps, textMinGapMs: 13_000, minGapMs: 15_000 };
    const run = (k: string, b: unknown) => handleAiExtract({ idempotencyKey: k, body: b }, { store, gemini: g, caps: c2, now: () => t });
    expect((await run(KEY(1), slot)).body.state).toBe('succeeded');
    const wait = await run(KEY(2), boss);
    expect(wait.body).toMatchObject({ state: 'pending', interactionId: null, retryAfterSec: 13 });
    // 영상 분석은 가벼운 모델 간격과 관계없이 바로
    expect((await run(KEY(3), { videoId: 'eNODHkrNuDA', durationSec: 60, promptVersion: 'v1', origin: 'user' })).body).toMatchObject({ state: 'pending' });
    expect(g.createCalls.filter((x) => x === 'eNODHkrNuDA')).toHaveLength(1);
    t += 13_000;
    expect((await run(KEY(2), boss)).body.state).toBe('succeeded');
  });

  it('parseCaps: 기본 16회·13초, 환경 값으로 바꿀 수 있음', () => {
    expect(parseCaps({})).toMatchObject({ dailyTextRequests: 16, textMinGapMs: 13_000, textModel: 'gemini-4-hydrogen', dailyRequests: 16 });
    expect(parseCaps({ AI_TEXT_DAILY_REQUEST_CAP: '10', AI_TEXT_MIN_GAP_SEC: '20', GEMINI_TEXT_MODEL: 'gemini-3.8-flash' })).toMatchObject({ dailyTextRequests: 10, textMinGapMs: 20_000, textModel: 'gemini-3.8-flash' });
  });
});

describe('가벼운 모델 Gemini 호출', () => {
  const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const completed = { id: 'i1', status: 'completed', model: 'gemini-4-hydrogen', steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"a":1}' }] }] };

  it('바로 받기(background false) · 첫 모델 gemini-4-hydrogen · 결과까지 한 번에', async () => {
    const f = vi.fn(async () => ok(completed));
    const r = await createGeminiClient({ apiKey: 'k', fetch: f as unknown as typeof fetch }).create(validateTaskRequest(game())!);
    expect(r).toMatchObject({ kind: 'completed', text: '{"a":1}', model: 'gemini-4-hydrogen' });
    expect(f).toHaveBeenCalledTimes(1);
    const b = JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(b).toMatchObject({ model: 'gemini-4-hydrogen', background: false });
    expect(DEFAULT_TEXT_MODELS).toEqual(['gemini-4-hydrogen', 'gemini-3.8-flash']);
  });

  it('첫 모델이 없는 모델(404)이면 그때만 다음 모델 — 한도 초과(429)는 바꾸지 않음', async () => {
    const f = vi.fn(async (_u: string, init: RequestInit) => (JSON.parse(String(init.body)).model === 'gemini-4-hydrogen' ? ok({ error: { message: 'models/gemini-4-hydrogen is not found' } }, 404) : ok({ ...completed, model: 'gemini-3.8-flash' })));
    const r = await createGeminiClient({ apiKey: 'k', fetch: f as unknown as typeof fetch }).create(validateTaskRequest(slot)!);
    expect(r).toMatchObject({ kind: 'completed', model: 'gemini-3.8-flash' });
    expect(f).toHaveBeenCalledTimes(2);
    const q = vi.fn(async () => ok({ error: { message: 'quota' } }, 429));
    expect(await createGeminiClient({ apiKey: 'k', fetch: q as unknown as typeof fetch }).create(validateTaskRequest(slot)!)).toMatchObject({ kind: 'rejected', reason: 'quota' });
    expect(q).toHaveBeenCalledTimes(1);
  });

  it('바로 끝나지 않으면(진행 중) 기존처럼 조회로 이어 간다', async () => {
    const f = vi.fn(async () => ok({ id: 'i9', status: 'in_progress' }));
    expect(await createGeminiClient({ apiKey: 'k', fetch: f as unknown as typeof fetch }).create(validateTaskRequest(boss)!)).toEqual({ kind: 'created', interactionId: 'i9', status: 'in_progress' });
  });

  it('isModelUnavailable · parseTextModels', () => {
    expect(isModelUnavailable(404, null)).toBe(true);
    expect(isModelUnavailable(400, { error: { message: 'Model gemini-x is not supported' } })).toBe(true);
    expect(isModelUnavailable(400, { error: { message: 'Invalid JSON payload' } })).toBe(false);
    expect(isModelUnavailable(429, null)).toBe(false);
    expect(parseTextModels(undefined)).toEqual(['gemini-4-hydrogen', 'gemini-3.8-flash']);
    expect(parseTextModels('gemini-3.8-flash, bad model!')).toEqual(['gemini-3.8-flash']);
  });
});
