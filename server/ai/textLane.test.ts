import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleAiExtract, parseCaps, readUsage, type AiCaps } from './extractHandler.ts';
import { memoryLedgerStore, pacificDate } from './ledger.ts';
import { createMockGemini } from './mockGemini.ts';
import { createGeminiClient, DEFAULT_TEXT_MODELS, isModelUnavailable, parseTextModels, pickDiscoveredModels, resetWorkingTextModel } from './gemini.ts';
import { buildMemoEnPrompt, buildKoPracticePrompt, buildChatDialoguePrompt, buildDrillSetPrompt, buildDrillCheckPrompt, buildNotesDialoguePrompt, buildSituDialoguePrompt, buildSituCheckPrompt, buildChatPrompt, buildGameCheckPrompt, buildGamePrompt, isTextLaneTask, validateTaskRequest } from './tasks.ts';
import { createBodyFor } from './gemini.ts';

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

describe('오늘의 수다 작업 검사', () => {
  const chat = (p: Record<string, unknown> = {}) => ({ task: 'chat', chunks: ['could use', 'run out of'], history: [{ role: 'friend', text: "Hey! How's your day?" }], message: 'I could use a nap.', turn: 1, maxTurns: 3, promptVersion: 'ch1', ...p });

  it('검사: 표현 1~6개 · 대화 8개 이하 · 역할은 friend/me · 차례는 1~maxTurns(최대 4)', () => {
    const r = validateTaskRequest(chat());
    expect(r).toMatchObject({ task: 'chat', turn: 1, maxTurns: 3 });
    expect(isTextLaneTask(r!)).toBe(true);
    expect(validateTaskRequest(chat({ chunks: [] }))).toBeNull();
    // 주제 대화: 표현 배지 없이 주제만 (주제 형식이 틀리면 거절)
    const t = validateTaskRequest(chat({ chunks: [], topic: { ko: '퇴근 후 뭐 할지', en: 'Any plans after work?' } }));
    expect(t).toMatchObject({ task: 'chat', chunks: [], topic: { ko: '퇴근 후 뭐 할지' } });
    expect(validateTaskRequest(chat({ chunks: [], topic: { ko: '', en: 'x' } }))).toBeNull();
    expect(validateTaskRequest(chat({ chunks: [], topic: { ko: 'x'.repeat(201), en: '' } }))).toBeNull();
    const tp = buildChatPrompt(t as never);
    expect(tp).toContain('[오늘의 주제] 퇴근 후 뭐 할지');
    expect(tp).toContain('고치거나 가르치지 않습니다');
    expect(tp).not.toContain('[오늘의 표현]');
    expect(validateTaskRequest(chat({ chunks: Array(7).fill('x') }))).toBeNull();
    expect(validateTaskRequest(chat({ history: [{ role: 'system', text: 'hi' }] }))).toBeNull();
    expect(validateTaskRequest(chat({ history: Array(9).fill({ role: 'me', text: 'hi' }) }))).toBeNull();
    expect(validateTaskRequest(chat({ turn: 4 }))).toBeNull();
    expect(validateTaskRequest(chat({ maxTurns: 5, turn: 1 }))).toBeNull();
    expect(validateTaskRequest(chat({ message: ' ' }))).toBeNull();
    expect(validateTaskRequest(chat({ message: 'x'.repeat(401) }))).toBeNull();
  });

  it('지시문: 오늘의 표현·대화·방금 한 말 · 마지막 차례면 질문 없이 마무리 · 바로 받기', () => {
    const p1 = buildChatPrompt(validateTaskRequest(chat()) as never);
    expect(p1).toContain('could use / run out of');
    expect(p1).toContain("친구: Hey! How's your day?");
    expect(p1).toContain('I could use a nap.');
    expect(p1).toContain('질문을 하나 덧붙입니다');
    const p3 = buildChatPrompt(validateTaskRequest(chat({ turn: 3 })) as never);
    expect(p3).toContain('마지막이므로 질문하지 말고');
    const body = createBodyFor('gemini-4-hydrogen', validateTaskRequest(chat())!) as { background: boolean; response_format: { schema: { required: string[] } } };
    expect(body.background).toBe(false);
    expect(body.response_format.schema.required).toEqual(['reply_en', 'reply_ko', 'used_chunks', 'natural', 'corrected', 'tip_ko']);
  });
});

describe('표현 모음 → 대화문 · 다른 상황 대화문 작업 검사', () => {
  const notes = (p: Record<string, unknown> = {}) => ({ task: 'notesdlg', notes: '- after work (퇴근하고)\n- end up ~ing (결국 ~하게 되다)', lineCount: 10, situationHint: '', promptVersion: 'nd1', ...p });
  const situ = (p: Record<string, unknown> = {}) => ({ task: 'situdlg', chunk: 'end up ~ing', meaningKo: '결국 ~하게 되다', sentence: 'I ended up going to a cafe.', avoid: [], promptVersion: 'sd1', ...p });
  const check = (p: Record<string, unknown> = {}) => ({
    task: 'situcheck', chunk: 'end up ~ing', situationKo: '이사한 친구 집', lines: [{ speaker: 'A', en: 'How was the weekend?' }, { speaker: 'B', en: '____' }], hintKo: '결국 하루 종일 상자 정리했어', modelAnswer: 'I ended up unpacking boxes all day.', answer: 'i end up unpack boxes all day', promptVersion: 'sd1', ...p,
  });

  it('notesdlg 검사: 10~6000자 · 줄 수 6~16 · 상황 200자 이하 · 가벼운 모델 · 바로 받기', () => {
    const r = validateTaskRequest(notes());
    expect(r).toMatchObject({ task: 'notesdlg', lineCount: 10 });
    expect(isTextLaneTask(r!)).toBe(true);
    expect(validateTaskRequest(notes({ notes: 'short' }))).toBeNull();
    expect(validateTaskRequest(notes({ notes: 'x'.repeat(6001) }))).toBeNull();
    expect(validateTaskRequest(notes({ lineCount: 5 }))).toBeNull();
    expect(validateTaskRequest(notes({ lineCount: 17 }))).toBeNull();
    expect(validateTaskRequest(notes({ situationHint: 'x'.repeat(201) }))).toBeNull();
    const p = buildNotesDialoguePrompt(r as never);
    expect(p).toContain('- end up ~ing (결국 ~하게 되다)');
    expect(p).toContain('메모에 있는 표현만 고릅니다');
    expect(p).toContain('약 10줄');
    expect(buildNotesDialoguePrompt(validateTaskRequest(notes({ situationHint: '카페에서' })) as never)).toContain('상황: 카페에서');
    const body = createBodyFor('gemini-4-hydrogen', r!) as { background: boolean; response_format: { schema: { required: string[] } } };
    expect(body.background).toBe(false);
    expect(body.response_format.schema.required).toEqual(['title', 'situation', 'chunks', 'lines', 'notes']);
  });

  it('situdlg/situcheck 검사·지시문', () => {
    const r = validateTaskRequest(situ({ avoid: ['카페에서 공부'] }));
    expect(r).toMatchObject({ task: 'situdlg', chunk: 'end up ~ing' });
    expect(isTextLaneTask(r!)).toBe(true);
    expect(validateTaskRequest(situ({ chunk: '' }))).toBeNull();
    expect(validateTaskRequest(situ({ avoid: Array(6).fill('x') }))).toBeNull();
    const p = buildSituDialoguePrompt(r as never);
    expect(p).toContain('전혀 다른 일상 상황');
    expect(p).toContain('카페에서 공부');
    expect(p).toContain('I ended up going to a cafe.');
    const c = validateTaskRequest(check());
    expect(c).toMatchObject({ task: 'situcheck', answer: 'i end up unpack boxes all day' });
    expect(isTextLaneTask(c!)).toBe(true);
    expect(validateTaskRequest(check({ answer: ' ' }))).toBeNull();
    expect(validateTaskRequest(check({ lines: [{ speaker: 'C', en: 'x' }, { speaker: 'A', en: 'y' }] }))).toBeNull();
    const cp = buildSituCheckPrompt(c as never);
    expect(cp).toContain('B: ____');
    expect(cp).toContain('빨간 펜');
    const body = createBodyFor('gemini-4-hydrogen', c!) as { background: boolean; response_format: { schema: { required: string[] } } };
    expect(body.background).toBe(false);
    expect(body.response_format.schema.required).toEqual(['verdict', 'usedChunk', 'corrected', 'fixes', 'better', 'commentKo']);
  });
});

describe('수다 → 원어민 대화문 (chatdlg)', () => {
  const dlg = (p: Record<string, unknown> = {}) => ({
    task: 'chatdlg', topic: { ko: '퇴근 후 뭐 할지', en: 'Any plans after work?' }, lineCount: 8, promptVersion: 'cd1',
    messages: [{ role: 'friend', text: 'Any plans after work?' }, { role: 'me', text: 'I go pilates maybe, 너무 피곤해' }, { role: 'friend', text: 'Nice!' }],
    ...p,
  });
  it('검사: 내 말이 있어야 · 메시지 2~10개 · 줄 수 6~12 · 가벼운 모델 · 바로 받기 · 결과 형식은 표현 모음과 같음', () => {
    const r = validateTaskRequest(dlg());
    expect(r).toMatchObject({ task: 'chatdlg', lineCount: 8 });
    expect(isTextLaneTask(r!)).toBe(true);
    expect(validateTaskRequest(dlg({ messages: [{ role: 'friend', text: 'a' }, { role: 'friend', text: 'b' }] }))).toBeNull();
    expect(validateTaskRequest(dlg({ messages: [{ role: 'me', text: 'a' }] }))).toBeNull();
    expect(validateTaskRequest(dlg({ messages: Array(11).fill({ role: 'me', text: 'hi' }) }))).toBeNull();
    expect(validateTaskRequest(dlg({ lineCount: 13 }))).toBeNull();
    expect(validateTaskRequest(dlg({ topic: { ko: '', en: '' } }))).toBeNull();
    const p = buildChatDialoguePrompt(r as never);
    expect(p).toContain('학습자(B): I go pilates maybe, 너무 피곤해');
    expect(p).toContain('새 사실을 지어내지 않음');
    expect(p).toContain('약 8줄');
    const body = createBodyFor('gemini-4-hydrogen', r!) as { background: boolean; response_format: { schema: { required: string[] } } };
    expect(body.background).toBe(false);
    expect(body.response_format.schema.required).toEqual(['title', 'situation', 'chunks', 'lines', 'notes']);
  });
});

describe('학습 마무리 훈련 (청크 변형 & 연결고리) 작업 검사', () => {
  const turns = [
    { role: 'answer', chunk: 'go to Pilates', tense: 'past', form: 'negative' },
    { role: 'ask', chunk: 'end up ~ing', tense: 'future', form: 'wh' },
    { role: 'answer', chunk: 'go to Pilates', tense: 'modal', form: 'statement' },
    { role: 'connect', chunk: 'go to Pilates', structure: 'S+N', connector: 'because' },
  ];
  const set = (p: Record<string, unknown> = {}) => ({ task: 'drillset', chunks: [{ text: 'go to Pilates', meaningKo: '필라테스 가다' }, { text: 'end up ~ing', meaningKo: '' }], context: ["I'm going to Pilates after work. — 퇴근하고 필라테스 가."], turns, promptVersion: 'dr1', ...p });
  const check = (p: Record<string, unknown> = {}) => ({
    task: 'drillcheck', chunks: ['go to Pilates', 'end up ~ing'], promptVersion: 'dr1',
    turns: turns.map((t, i) => ({ ...t, friendEn: `Friend ${i}`, hintKo: `힌트 ${i}`, answer: ["I didn't go to Pilates.", 'What will you end up doing?', '', "I'm going to Pilates because I don't work out on weekends."][i] })),
    ...p,
  });

  it('drillset 검사: Chunk 1~2개 · 턴 3~4개 · 미션 조합 · 가벼운 모델 · 바로 받기', () => {
    const r = validateTaskRequest(set());
    expect(r).toMatchObject({ task: 'drillset' });
    expect(isTextLaneTask(r!)).toBe(true);
    expect(validateTaskRequest(set({ chunks: [] }))).toBeNull();
    expect(validateTaskRequest(set({ chunks: Array(3).fill({ text: 'x', meaningKo: '' }) }))).toBeNull();
    expect(validateTaskRequest(set({ turns: turns.slice(0, 2) }))).toBeNull();
    expect(validateTaskRequest(set({ turns: [...turns, turns[0]] }))).toBeNull();
    // 질문하기 턴은 의문문만, 대답 턴은 의문문 불가, 연결고리 턴은 구조·연결고리 필수
    expect(validateTaskRequest(set({ turns: [turns[0], { ...turns[1], form: 'statement' }, turns[2], turns[3]] }))).toBeNull();
    expect(validateTaskRequest(set({ turns: [{ ...turns[0], form: 'wh' }, turns[1], turns[2], turns[3]] }))).toBeNull();
    expect(validateTaskRequest(set({ turns: [turns[0], turns[1], turns[2], { ...turns[3], connector: 'so' }] }))).toBeNull();
    expect(validateTaskRequest(set({ turns: [turns[0], turns[1], { ...turns[2], tense: 'perfect' }, turns[3]] }))).toBeNull();
    const p = buildDrillSetPrompt(r as never);
    expect(p).toContain('ANSWER — the learner answers the friend: past tense, negative statement');
    expect(p).toContain('ASK — the learner asks the friend a question');
    expect(p).toContain('"because"');
    expect(p).toContain('정확히 4개');
    expect(p).toContain('퇴근하고 필라테스 가.');
    const body = createBodyFor('gemini-4-hydrogen', r!) as { background: boolean; response_format: { schema: { required: string[] } } };
    expect(body.background).toBe(false);
    expect(body.response_format.schema.required).toEqual(['topicKo', 'turns']);
  });

  it('drillcheck 검사: 답이 하나라도 있어야 · 턴마다 친구 말·힌트·답 · 한 번에 채점', () => {
    const c = validateTaskRequest(check());
    expect(c).toMatchObject({ task: 'drillcheck', chunks: ['go to Pilates', 'end up ~ing'] });
    expect(isTextLaneTask(c!)).toBe(true);
    expect(validateTaskRequest(check({ turns: check().turns.map((t) => ({ ...t, answer: ' ' })) }))).toBeNull();
    expect(validateTaskRequest(check({ turns: check().turns.map((t, i) => (i === 0 ? { ...t, answer: 'x'.repeat(401) } : t)) }))).toBeNull();
    expect(validateTaskRequest(check({ chunks: [] }))).toBeNull();
    const p = buildDrillCheckPrompt(c as never);
    expect(p).toContain("학습자 답: I didn't go to Pilates.");
    expect(p).toContain('학습자 답: (비워 둠)');
    expect(p).toContain('정확히 4개');
    const body = createBodyFor('gemini-4-hydrogen', c!) as { background: boolean; response_format: { schema: { required: string[] } } };
    expect(body.background).toBe(false);
    expect(body.response_format.schema.required).toEqual(['results', 'summaryKo']);
  });

  it('가짜 Gemini: 세트·채점이 턴 수만큼 · [한도]면 429', async () => {
    const store = memoryLedgerStore();
    const g = createMockGemini();
    const run = (k: string, b: unknown) => handleAiExtract({ idempotencyKey: k, body: b }, { store, gemini: g, caps: { ...caps, dailyTextRequests: 9 }, now: () => T });
    const a = await run(KEY(71), set());
    expect(a.body).toMatchObject({ ok: true, state: 'succeeded' });
    expect(JSON.parse((a.body as { resultText: string }).resultText).turns).toHaveLength(4);
    const b = await run(KEY(72), check());
    const graded = JSON.parse((b.body as { resultText: string }).resultText);
    expect(graded.results).toHaveLength(4);
    expect(graded.results[3].missionOk).toBe(true);
    const limit = await run(KEY(73), set({ chunks: [{ text: 'go [한도]', meaningKo: '' }] }));
    expect(limit.status).toBe(429);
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
  beforeEach(() => resetWorkingTextModel());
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

  type Call = { url: string; body: Record<string, unknown> | null };
  /** 주소별 가짜 Gemini — route(url, body)가 응답을 돌려준다 */
  const fake = (route: (c: Call) => Response) => {
    const calls: Call[] = [];
    const f = vi.fn(async (u: string, init?: RequestInit) => {
      const c = { url: String(u), body: init?.body ? JSON.parse(String(init.body)) : null };
      calls.push(c);
      return route(c);
    });
    return { f: f as unknown as typeof fetch, calls };
  };
  const genOk = (text: string, modelVersion: string) => ok({ candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 }, modelVersion });
  const isI = (c: Call) => c.url.endsWith('/interactions');
  const isG = (c: Call, m: string) => c.url.endsWith(`/models/${m}:generateContent`);

  it('첫 모델이 Interactions·generateContent 모두 없는 모델(404)이면 다음 모델', async () => {
    const { f, calls } = fake((c) => (isI(c) && c.body?.model === 'gemini-3.8-flash' ? ok({ ...completed, model: 'gemini-3.8-flash' }) : ok({ error: { message: 'models/gemini-4-hydrogen is not found' } }, 404)));
    const r = await createGeminiClient({ apiKey: 'k', fetch: f }).create(validateTaskRequest(slot)!);
    expect(r).toMatchObject({ kind: 'completed', model: 'gemini-3.8-flash' });
    expect(calls.map((c) => (isI(c) ? `I:${c.body?.model}` : c.url.split('/').pop()))).toEqual(['I:gemini-4-hydrogen', 'gemini-4-hydrogen:generateContent', 'I:gemini-3.8-flash']);
  });

  it('한도 초과(429)·키 거부(403)는 다른 모델·방식으로 바꾸지 않고 바로 끝', async () => {
    for (const status of [429, 403]) {
      resetWorkingTextModel();
      const { f, calls } = fake(() => ok({ error: { message: 'x' } }, status));
      expect(await createGeminiClient({ apiKey: 'k', fetch: f }).create(validateTaskRequest(slot)!)).toMatchObject({ kind: 'rejected' });
      expect(calls).toHaveLength(1);
    }
  });

  it('일시적 서버 오류(503 과부하)면 같은 모델 다른 방식은 건너뛰고 예비 모델(gemini-3.8-flash)로 한 번', async () => {
    const { f, calls } = fake((c) => (c.body?.model === 'gemini-4-hydrogen' ? ok({ error: { code: 503, message: 'The model is overloaded.', status: 'UNAVAILABLE' } }, 503) : ok({ ...completed, model: 'gemini-3.8-flash' })));
    const r = await createGeminiClient({ apiKey: 'k', fetch: f }).create(validateTaskRequest(game())!);
    expect(r).toMatchObject({ kind: 'completed', model: 'gemini-3.8-flash' });
    expect(calls.map((c) => c.body?.model)).toEqual(['gemini-4-hydrogen', 'gemini-3.8-flash']);
  });

  it('두 모델 모두 503이면 거절(처리 안 됨 → 오늘 횟수 되돌림) · 모델 목록 찾기 없음 · 그 밖 5xx는 사용한 것으로', async () => {
    const { f, calls } = fake(() => ok({ error: { message: 'The model is overloaded.' } }, 503));
    const r = await createGeminiClient({ apiKey: 'k', fetch: f }).create(validateTaskRequest(game())!);
    expect(r).toMatchObject({ kind: 'rejected', httpStatus: 503 });
    expect((r as { message: string }).message).toContain('붐벼요');
    expect((r as { message: string }).message).toContain('gemini-3.8-flash Interactions HTTP 503');
    expect(calls).toHaveLength(2);
    resetWorkingTextModel();
    const g = fake((c) => ok({ error: { message: 'internal' } }, c.body?.model === 'gemini-4-hydrogen' ? 503 : 500));
    expect(await createGeminiClient({ apiKey: 'k', fetch: g.f }).create(validateTaskRequest(game())!)).toMatchObject({ kind: 'unknown', httpStatus: 500 });
    expect(g.calls).toHaveLength(2);
  });

  it('예문 뽑기·메모 번역(짧은 답)은 오래 기다리지 않는다: 응답 없음 → 예비 모델 한 번 · 둘 다 없으면 거절(오늘 횟수 되돌림)', async () => {
    const kp = validateTaskRequest({ task: 'kopractice', chunks: [{ en: 'grab a bite', ko: '' }], context: '', count: 3, round: 1, promptVersion: 'kp1' })!;
    const hang = (c: Call, init?: RequestInit) => new Promise<Response>((_, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('timeout'))));
    const calls: string[] = [];
    const f = (async (u: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? 'null'));
      calls.push(`${String(u).endsWith('/interactions') ? 'I' : 'G'}:${body?.model ?? ''}`);
      return body?.model === 'gemini-4-hydrogen' ? hang({ url: String(u), body }, init) : ok({ ...completed, model: 'gemini-3.8-flash' });
    }) as unknown as typeof fetch;
    const r = await createGeminiClient({ apiKey: 'k', fetch: f, textAttemptMs: 20 }).create(kp);
    expect(r).toMatchObject({ kind: 'completed', model: 'gemini-3.8-flash' });
    expect(calls).toEqual(['I:gemini-4-hydrogen', 'I:gemini-3.8-flash']);
    resetWorkingTextModel();
    const none = (async (_u: string, init?: RequestInit) => hang({ url: '', body: null }, init)) as unknown as typeof fetch;
    const r2 = await createGeminiClient({ apiKey: 'k', fetch: none, textAttemptMs: 20 }).create(kp);
    expect(r2).toMatchObject({ kind: 'rejected', httpStatus: 504 });
    expect((r2 as { message: string }).message).toContain('응답 없음');
    // 긴 답(복습 게임 등)은 예전처럼 한 번에 오래 기다리고, 응답이 없으면 그 자리에서 끝
    resetWorkingTextModel();
    let n = 0;
    const lostOnce = (async () => {
      n++;
      throw new Error('net');
    }) as unknown as typeof fetch;
    expect(await createGeminiClient({ apiKey: 'k', fetch: lostOnce, textAttemptMs: 20 }).create(validateTaskRequest(game())!)).toMatchObject({ kind: 'unknown', message: 'Gemini에 요청을 보낸 뒤 응답을 받지 못했어요.' });
    expect(n).toBe(1);
  });

  it('503으로 넘어간 뒤 통한 예비 모델을 기억해 다음 요청은 바로 예비 모델로', async () => {
    const { f, calls } = fake((c) => (c.body?.model === 'gemini-4-hydrogen' ? ok({}, 503) : ok({ ...completed, model: 'gemini-3.8-flash' })));
    const g = createGeminiClient({ apiKey: 'k', fetch: f });
    await g.create(validateTaskRequest(game())!);
    await g.create(validateTaskRequest(slot)!);
    expect(calls.map((c) => c.body?.model)).toEqual(['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.8-flash']);
  });

  it('Interactions가 이 모델을 못 쓰면(400) 같은 모델로 generateContent — 통한 방식을 기억해 다음엔 바로', async () => {
    const { f, calls } = fake((c) => (isI(c) ? ok({ error: { message: 'Model does not support the Interactions API' } }, 400) : isG(c, 'gemini-4-hydrogen') ? genOk('{"b":2}', 'gemini-4-hydrogen-001') : ok({}, 404)));
    const g = createGeminiClient({ apiKey: 'k', fetch: f });
    expect(await g.create(validateTaskRequest(game())!)).toMatchObject({ kind: 'completed', text: '{"b":2}', model: 'gemini-4-hydrogen-001', usage: { inputTokens: 10, outputTokens: 5 } });
    expect(calls).toHaveLength(2);
    const gen = calls[1].body as { contents: { parts: { text: string }[] }[]; generationConfig: Record<string, unknown> };
    expect(gen.contents[0].parts[0].text).toContain('복습 게임');
    expect(gen.generationConfig).toMatchObject({ responseMimeType: 'application/json' });
    expect(gen.generationConfig.responseJsonSchema).toBeTruthy();
    await g.create(validateTaskRequest(slot)!);
    expect(calls).toHaveLength(3);
    expect(isG(calls[2], 'gemini-4-hydrogen')).toBe(true);
  });

  it('설정한 이름이 모두 없으면 모델 목록에서 실제 이름을 찾아 한 번 더', async () => {
    const list = { models: [{ name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-4-hydrogen-preview-1210', supportedGenerationMethods: ['generateContent', 'countTokens'] }, { name: 'models/gemini-4-hydrogen-tts', supportedGenerationMethods: ['generateContent'] }] };
    const { f, calls } = fake((c) => (c.url.includes('/models?') ? ok(list) : isI(c) && c.body?.model === 'gemini-4-hydrogen-preview-1210' ? ok({ ...completed, model: 'gemini-4-hydrogen-preview-1210' }) : ok({ error: { message: 'not found' } }, 404)));
    const r = await createGeminiClient({ apiKey: 'k', fetch: f }).create(validateTaskRequest(game())!);
    expect(r).toMatchObject({ kind: 'completed', model: 'gemini-4-hydrogen-preview-1210' });
    expect(calls).toHaveLength(6);
  });

  it('끝내 안 되면 모델·방식별 HTTP 상태와 Gemini 메시지를 그대로 알린다 (한도를 쓰지 않은 거절)', async () => {
    const { f } = fake((c) => (c.url.includes('/models?') ? ok({ models: [] }) : ok({ error: { message: `bad ${isI(c) ? 'interactions' : 'generate'}` } }, isI(c) ? 400 : 404)));
    const log = vi.fn();
    const r = await createGeminiClient({ apiKey: 'k', fetch: f, log }).create(validateTaskRequest(game())!);
    expect(r).toMatchObject({ kind: 'rejected', reason: 'invalid' });
    const msg = (r as { message: string }).message;
    expect(msg).toContain('gemini-4-hydrogen Interactions HTTP 400: bad interactions');
    expect(msg).toContain('gemini-3.8-flash generateContent HTTP 404');
    expect(msg).toContain('모델 목록에 맞는 모델 없음');
    expect(msg).not.toContain('k\'');
    expect(log).toHaveBeenCalled();
  });

  it('pickDiscoveredModels: 원하는 순서·generateContent 지원·tts 등 제외', () => {
    const names = [
      { name: 'models/gemini-3.8-flash-preview', methods: ['generateContent'] },
      { name: 'models/gemini-4-hydrogen-exp', methods: ['generateContent'] },
      { name: 'models/gemini-4-hydrogen-live', methods: ['generateContent'] },
      { name: 'models/gemini-4-hydrogen-x', methods: ['countTokens'] },
    ];
    expect(pickDiscoveredModels(names, ['gemini-4-hydrogen', 'gemini-3.8-flash'], [])).toEqual(['gemini-4-hydrogen-exp', 'gemini-3.8-flash-preview']);
    expect(pickDiscoveredModels(names, ['gemini-4-hydrogen'], ['gemini-4-hydrogen-exp'])).toEqual([]);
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

describe('빠른 기록 메모 → 영어 (memoen) · 연습 모드 예문 (kopractice)', () => {
  const memo = (p: Record<string, unknown> = {}) => ({ task: 'memoen', memos: ['오늘은 여기까지 하자', '나 완전 녹초야'], promptVersion: 'me1', ...p });
  const prac = (p: Record<string, unknown> = {}) => ({ task: 'kopractice', chunks: [{ en: 'grab a bite', ko: '간단히 뭘 먹다' }], context: '저녁 메뉴 정하기', count: 3, round: 1, promptVersion: 'kp1', ...p });
  it('memoen 검사: 메모 1~10개 · 각 200자 이하 · 가벼운 모델 · 바로 받기 · 순서·개수 그대로', () => {
    const r = validateTaskRequest(memo());
    expect(r).toMatchObject({ task: 'memoen', memos: ['오늘은 여기까지 하자', '나 완전 녹초야'] });
    expect(isTextLaneTask(r!)).toBe(true);
    expect(validateTaskRequest(memo({ memos: [] }))).toBeNull();
    expect(validateTaskRequest(memo({ memos: Array(11).fill('a') }))).toBeNull();
    expect(validateTaskRequest(memo({ memos: ['x'.repeat(201)] }))).toBeNull();
    expect(validateTaskRequest(memo({ memos: ['  '] }))).toBeNull();
    const p = buildMemoEnPrompt(r as never);
    expect(p).toContain('1. 오늘은 여기까지 하자\n2. 나 완전 녹초야');
    expect(p).toContain('같은 개수 (2개)');
    const body = createBodyFor('gemini-4-hydrogen', r!) as { background: boolean; response_format: { schema: { required: string[] } } };
    expect(body.background).toBe(false);
    expect(body.response_format.schema.required).toEqual(['items']);
  });
  it('kopractice 검사: Chunk 0~2개 · 예문 3개 · round 1~50', () => {
    const r = validateTaskRequest(prac());
    expect(r).toMatchObject({ task: 'kopractice', count: 3, round: 1 });
    expect(isTextLaneTask(r!)).toBe(true);
    expect(validateTaskRequest(prac({ chunks: [] }))).toMatchObject({ chunks: [] });
    expect(validateTaskRequest(prac({ chunks: Array(3).fill({ en: 'a', ko: 'b' }) }))).toBeNull();
    expect(validateTaskRequest(prac({ count: 5 }))).toBeNull();
    expect(validateTaskRequest(prac({ round: 0 }))).toBeNull();
    expect(validateTaskRequest(prac({ context: 'x'.repeat(201) }))).toBeNull();
    const p = buildKoPracticePrompt(r as never);
    expect(p).toContain('- grab a bite (간단히 뭘 먹다)');
    expect(p).toContain('문장 3개');
    expect(buildKoPracticePrompt(validateTaskRequest(prac({ chunks: [] })) as never)).toContain('(없음 — 일상 회화');
  });
  it('가짜 Gemini: 메모 수만큼 · 예문 3개 · [한도]면 429', async () => {
    const store = memoryLedgerStore();
    const g = createMockGemini();
    const run = (k: string, b: unknown) => handleAiExtract({ idempotencyKey: k, body: b }, { store, gemini: g, caps: { ...caps, dailyTextRequests: 9 }, now: () => T });
    const a = await run(KEY(81), memo());
    expect(JSON.parse((a.body as { resultText: string }).resultText).items.map((x: { en: string }) => x.en)).toEqual(["Let's call it a day.", "I'm totally wiped out."]);
    const b = await run(KEY(82), prac());
    expect(JSON.parse((b.body as { resultText: string }).resultText).items).toHaveLength(3);
    expect((await run(KEY(83), memo({ memos: ['[한도] 테스트'] }))).status).toBe(429);
  });
});
