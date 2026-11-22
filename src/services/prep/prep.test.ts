import { describe, expect, it } from 'vitest';
import type { StudyDatabase } from '@/db/database';
import { createContentStore } from '@/repositories/contentStore';
import { createExtractionStore } from '@/repositories/extractionStore';
import { createTestRepos } from '@/test/helpers';
import type { AiClient, AiTransportResult } from '@/services/integrations/aiClient';
import { handleAiExtract, type AiCaps } from '../../../server/ai/extractHandler';
import { memoryLedgerStore } from '../../../server/ai/ledger';
import { createMockGemini } from '../../../server/ai/mockGemini';
import { createPrepController } from './prepController';
import { buildBlankPlan } from './packService';

const T = '2026-11-16T12:00:00.000Z';
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

/** 서버 하나(장부 + 가짜 Gemini)를 여러 기기가 같이 쓴다 */
function server(caps: AiCaps = { dailyVideoSec: 6 * 3600, dailyRequests: 20, maxVideoSec: 1800 }, clock = () => Date.parse(T)) {
  const gemini = createMockGemini();
  const ledger = memoryLedgerStore();
  const sent: { key: string; task: string; retryFailed?: boolean; origin?: string }[] = [];
  const client: AiClient = {
    async extract(key, body): Promise<AiTransportResult> {
      sent.push({ key, task: body.task ?? 'extract', retryFailed: body.retryFailed, origin: body.origin });
      const r = await handleAiExtract({ idempotencyKey: key, body }, { store: ledger, gemini, caps, now: clock });
      return { kind: 'response', httpStatus: r.status, body: r.body };
    },
  };
  return { client, gemini, sent };
}

function device(db: StudyDatabase, client: AiClient, now = () => new Date(T)) {
  return createPrepController({
    store: createContentStore(db), extraction: createExtractionStore(db), client, now, newId: uuid,
    sleep: async () => {}, pollMs: 1, extractPollMs: 1, withLock: async (fn) => (await fn(), true),
  });
}

async function seedVideo(db: StudyDatabase, id: string, yt: string, title: string, opts: { transcript?: string[]; status?: 'new' | 'in_progress'; order?: number } = {}) {
  await db.videos.add({ id, createdAt: T, updatedAt: T, playlistId: null, youtubeVideoId: yt, title, url: null, thumbnailUrl: null, durationSec: 300, orderIndex: opts.order ?? 0, randomOrderKey: 0.1, status: opts.status ?? 'new', completedAt: null, sources: [{ kind: 'manual', addedAt: T }], channelTitle: null, captionCheck: null, metadataSource: 'manual' });
  if (opts.transcript) await db.transcripts.add({ id: `tr-${id}`, createdAt: T, updatedAt: T, videoId: id, source: 'manual_paste', status: 'success', rawText: opts.transcript.join('\n'), segments: opts.transcript.map((text, i) => ({ startSec: i * 10, endSec: i * 10 + 9, text })), format: 'timestamped' });
}

const DAY11 = ['Welcome to Day 11.', '1. I could seriously use a little break after this hike.', '2. We could use some extra hands.', '3. You look sleepy. You could use some quiet time.', '4. I could really use a snack.', 'See you!'];

describe('학습 자료 자동 생성 대기열', () => {
  it('새 영상 등록 → 자동 대기열 → 자막(AI) → 문장·Chunk·공통 Chunk·Day 대화문·빈칸 자료 저장', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'v1', 'eNODHkrNuDA', '[Day 111] 필요해');
    const { client, gemini } = server();
    const pc = device(db, client);
    await pc.enqueue(['v1']);
    await pc.start();
    expect(gemini.createCalls).toEqual(['eNODHkrNuDA', 'pack:eNODHkrNuDA']);
    const d = (await db.dialogues.where('videoId').equals('v1').toArray())[0];
    // Day 101 이상은 일반 영상 (Day 1~100은 자동 준비 대상이 아님 — 아래 'Day 1~100' 테스트)
    expect(d).toMatchObject({ kind: 'original', generatedBy: 'ai' });
    expect(d.sourceDays ?? []).toEqual([]);
    expect(d.lines.every((l) => l.korean)).toBe(true);
    expect(Object.keys(d.blankPlan!.lines)).toHaveLength(d.lines.length);
    expect(await db.learningItems.where('kind').equals('core').count()).toBe(1);
    expect(pc.getSnapshot().summary).toMatchObject({ ready: 1, queued: 0 });
  });

  it('공통 Chunk could … use: could seriously use · could really use도 같은 Chunk로 연결, 대화 속 여러 번 표시, 원문 출처 연결', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'v1', 'eNODHkrNuDA', '[Day 111] 필요해', { transcript: DAY11 });
    const { client } = server();
    const pc = device(db, client);
    await pc.enqueue(['v1']);
    await pc.start();
    const core = (await db.learningItems.where('kind').equals('core').toArray())[0];
    expect(core.chunk?.parts).toEqual(['could', 'use']);
    // 일반 영상: 가짜 Gemini가 맥락으로 문장을 고른다 (Day 영상처럼 번호로 고르지 않음)
    expect(core.occurrences!.map((o) => o.surface)).toEqual(['could seriously use', 'could use', 'could use']);
    const d = (await db.dialogues.where('videoId').equals('v1').toArray())[0];
    const marked = d.lines.flatMap((l) => l.segments).filter((s) => s.kind === 'key' && s.learningItemId === core.id).map((s) => s.text.toLowerCase());
    expect(marked.filter((t) => t === 'could').length).toBeGreaterThanOrEqual(3);
    expect(d.chunkUsages![0]).toMatchObject({ text: 'could … use', learningItemId: core.id });
    const ks = await db.keySentences.where('videoId').equals('v1').toArray();
    expect(d.lines.filter((l) => l.sourceSentenceId).every((l) => ks.some((s) => s.id === l.sourceSentenceId))).toBe(true);
    expect(d.lines.filter((l) => l.sourceSentenceId).length).toBeGreaterThanOrEqual(3);
    // 빈칸 자료: 핵심 Chunk 단어는 1순위
    const first = d.lines.find((l) => /seriously/.test(l.segments.map((s) => s.text).join(' ')))!;
    expect(d.blankPlan!.lines[first.id].filter((r) => r === 1)).toHaveLength(2); // could, use (seriously는 아님)
  });

  it('누락분만: 문장이 이미 있으면 daypack만 (기존 문장·Chunk는 그대로), 대화문까지 있으면 요청 없음', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'v1', 'eNODHkrNuDA', '[Day 111] 필요해', { transcript: DAY11 });
    await db.keySentences.add({ id: 'ks-old-1', createdAt: T, updatedAt: T, videoId: 'v1', order: 1, english: 'I could seriously use a little break after this hike.', korean: '기존', expressionIds: [], situation: '', timestampSec: 10, status: 'learning', correctCount: 2, wrongCount: 0, origin: 'ai_extracted', aiNumber: 1, selected: true });
    await db.keySentences.add({ id: 'ks-old-2', createdAt: T, updatedAt: T, videoId: 'v1', order: 2, english: 'We could use some extra hands.', korean: '기존2', expressionIds: [], situation: '', timestampSec: 20, status: 'not_started', correctCount: 0, wrongCount: 0, origin: 'ai_extracted', aiNumber: 2 });
    const before = await db.keySentences.toArray();
    const { client, gemini, sent } = server();
    const pc = device(db, client);
    await pc.enqueue(['v1']);
    await pc.start();
    expect(gemini.createCalls).toEqual(['daypack:eNODHkrNuDA']);
    expect(sent.find((s) => s.task === 'daypack')).toBeTruthy();
    expect(await db.keySentences.toArray()).toEqual(before); // 원문 문장 그대로, 새로 만들지 않음
    const d = (await db.dialogues.where('videoId').equals('v1').toArray())[0];
    expect(d.lines.filter((l) => l.sourceSentenceId).map((l) => l.sourceSentenceId)).toEqual(['ks-old-1', 'ks-old-2']);
    await pc.enqueue(['v1']);
    await pc.start();
    expect(gemini.createCalls).toHaveLength(1);
  });

  it('기존 영상은 수동 시작 전에는 처리하지 않고, 시작하면 Day 번호 순으로 차례로', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'd12', 'bbbbbbbbbbb', '[Day 112] b', { transcript: ['1. That sounds like a plan.'], order: 0 });
    await seedVideo(db, 'd2', 'ccccccccccc', '[Day 102] a', { transcript: ['1. I could use a break.'], order: 1 });
    await seedVideo(db, 'g1', 'ddddddddddd', 'Small talk', { transcript: ['It was no big deal.'], order: 2 });
    const { client, gemini } = server();
    const pc = device(db, client);
    await pc.resume();
    expect(gemini.createCalls).toHaveLength(0);
    expect(pc.getSnapshot().summary).toMatchObject({ notQueued: 3 });
    await pc.startAll();
    await pc.start();
    expect(gemini.createCalls).toEqual(['pack:ccccccccccc', 'pack:bbbbbbbbbbb', 'pack:ddddddddddd']);
    expect(pc.getSnapshot().summary).toMatchObject({ ready: 3 });
  });

  it('하루 상한에 닿으면 멈추고, 초기화 시각 뒤 다시 열면 이어서', async () => {
    const { db } = createTestRepos();
    for (let i = 1; i <= 3; i++) await seedVideo(db, `d${i}`, `vid0000000${i}`, `[Day 10${i}] x`, { transcript: [`1. I could use a break ${i}.`] });
    let t = Date.parse(T);
    const { client, gemini } = server({ dailyVideoSec: 6 * 3600, dailyRequests: 2, maxVideoSec: 1800 }, () => t);
    const pc = device(db, client, () => new Date(t));
    await pc.startAll();
    await pc.start();
    expect(gemini.createCalls).toHaveLength(2);
    const snap = pc.getSnapshot();
    expect(snap.status).toMatchObject({ kind: 'paused', code: 'daily_cap' });
    expect(snap.summary).toMatchObject({ ready: 2, queued: 1, failed: 0 });
    await pc.resume(); // 같은 날 다시 열어도 멈춤 유지
    expect(gemini.createCalls).toHaveLength(2);
    t = Date.parse((snap.status as { until: string }).until) + 60_000;
    const pc2 = device(db, client, () => new Date(t)); // 다음 날 앱을 다시 엶
    await pc2.resume();
    await pc2.start();
    expect(gemini.createCalls).toHaveLength(3);
    expect(pc2.getSnapshot().summary).toMatchObject({ ready: 3 });
  });

  it('Gemini 처리 실패: 그 영상만 실패(자동 재시도 없음) + 대기열 멈춤(앱을 다시 열어도 유지) → 이어서 만들기로 나머지 진행, 실패만 다시 시도 (첫 요청에만 retryFailed)', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'bad', 'mockFail001', '[Day 101] bad', { transcript: ['1. I could use a break.'] });
    await seedVideo(db, 'ok', 'okokokokoko', '[Day 102] ok', { transcript: ['1. I could use a break.'] });
    const { client, gemini, sent } = server();
    const pc = device(db, client);
    await pc.startAll();
    await pc.start();
    expect(pc.getSnapshot().summary).toMatchObject({ ready: 0, failed: 1, queued: 1 });
    expect(pc.getSnapshot().status).toMatchObject({ kind: 'paused', code: 'stopped' });
    const fail = pc.getSnapshot().rows.find((r) => r.video.id === 'bad')!;
    expect(fail.failure).toMatchObject({ stage: 'pack', error: { code: 'gemini_failed', httpStatus: 502 } });
    // 앱을 다시 열어도 멈춘 그대로 (다음 영상을 보내지 않음)
    await pc.resume();
    await pc.start();
    expect(gemini.createCalls).toEqual(['pack:mockFail001']);
    // 이어서 만들기: 나머지 영상만 (실패한 영상은 다시 보내지 않음)
    await pc.continueQueue();
    await pc.start();
    expect(gemini.createCalls).toEqual(['pack:mockFail001', 'pack:okokokokoko']);
    expect(pc.getSnapshot().summary).toMatchObject({ ready: 1, failed: 1 });
    // 결과를 모르는 실패(consumed)는 그냥 다시 열어도 재생성하지 않음
    await pc.resume();
    expect(gemini.createCalls.filter((c) => c.startsWith('pack:mockFail'))).toHaveLength(1);
    await pc.retryFailed();
    await pc.start();
    expect(gemini.createCalls.filter((c) => c.startsWith('pack:mockFail'))).toHaveLength(2);
    const packSends = sent.filter((s) => s.task === 'pack' && s.key !== sent.find((x) => x.task === 'pack')!.key);
    expect(packSends.filter((s) => s.retryFailed).length).toBe(1);
  });

  it('자동 준비 몫(실제 요청 수 기준): 다 쓰면 자동 영상만 멈추고, 사용자가 넣은 영상은 계속 — 초기화 뒤 자동 영상 이어서', async () => {
    const { db } = createTestRepos();
    for (let i = 1; i <= 3; i++) await seedVideo(db, `a${i}`, `autoVid000${i}`, `[Day 10${i}] auto`, { transcript: [`1. I could use a break ${i}.`] });
    await seedVideo(db, 'm1', 'manualVid01', '[Day 109] manual', { transcript: ['1. I could use some help.'] });
    let t = Date.parse(T);
    const { client, gemini, sent } = server({ dailyVideoSec: 6 * 3600, dailyRequests: 10, maxVideoSec: 1800, dailyAutoRequests: 2 }, () => t);
    const pc = device(db, client, () => new Date(t));
    await pc.startAll(); // 기존 영상 자동 준비
    await pc.start();
    expect(gemini.createCalls).toEqual(['pack:autoVid0001', 'pack:autoVid0002']);
    expect(pc.getSnapshot().status).toMatchObject({ kind: 'paused', code: 'auto_cap' });
    expect(sent.filter((s) => s.task === 'pack').every((s) => s.origin === 'auto')).toBe(true);
    // 사용자가 '이 영상 자료 만들기'를 누른 영상은 자동 몫과 상관없이 진행
    await pc.enqueue(['m1'], { manual: true });
    await pc.start();
    expect(gemini.createCalls).toEqual(['pack:autoVid0001', 'pack:autoVid0002', 'pack:manualVid01']);
    expect(pc.getSnapshot().rows.find((r) => r.video.id === 'm1')?.status).toBe('ready');
    expect(pc.getSnapshot().rows.find((r) => r.video.id === 'a3')?.status).toBe('queued');
    // 초기화 뒤 자동 영상 이어서
    t = Date.parse((pc.getSnapshot().state?.autoPausedUntil ?? '')) + 60_000;
    const pc2 = device(db, client, () => new Date(t));
    await pc2.resume();
    await pc2.start();
    expect(gemini.createCalls.at(-1)).toBe('pack:autoVid0003');
    expect(pc2.getSnapshot().summary).toMatchObject({ ready: 4 });
  });

  it('자막 단계에서 자동 몫을 다 써도: 그 영상은 사용자가 누르면 바로 자막부터 진행 (초기화 시각까지 묶이지 않음)', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'h1', 'hasTrans001', '[Day 101] has', { transcript: ['1. I could use a break.'] });
    await seedVideo(db, 'n2', 'noTrans0002', '[Day 102] none');
    const { client, gemini } = server({ dailyVideoSec: 6 * 3600, dailyRequests: 10, maxVideoSec: 1800, dailyAutoRequests: 1 });
    const pc = device(db, client);
    await pc.startAll();
    await pc.start();
    expect(gemini.createCalls).toEqual(['pack:hasTrans001']); // n2 자막 요청은 auto_cap (Gemini 호출 없음)
    expect(pc.getSnapshot().status).toMatchObject({ kind: 'paused', code: 'auto_cap' });
    await pc.enqueue(['n2'], { manual: true });
    await pc.start();
    expect(gemini.createCalls).toEqual(['pack:hasTrans001', 'noTrans0002', 'pack:noTrans0002']);
    expect(pc.getSnapshot().rows.find((r) => r.video.id === 'n2')?.status).toBe('ready');
  });

  it('Google 한도 초과로 보류: 대기열 멈춤 → 초기화 뒤 그 영상을 먼저 1번만 이어서 → 또 보류되면 실패로 두고 더 보내지 않음', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'q', 'mockExhaus1', '[Day 101] quota', { transcript: ['1. I could use a break.'] });
    await seedVideo(db, 'o', 'otherVideo1', '[Day 102] other', { transcript: ['1. I could use a break.'] });
    let t = Date.parse(T);
    const { client, gemini } = server({ dailyVideoSec: 6 * 3600, dailyRequests: 10, maxVideoSec: 1800 }, () => t);
    const pc = device(db, client, () => new Date(t));
    await pc.startAll();
    await pc.start();
    expect(gemini.createCalls).toEqual(['pack:mockExhaus1']);
    let snap = pc.getSnapshot();
    expect(snap.status).toMatchObject({ kind: 'paused', code: 'gemini_quota' });
    expect(snap.state?.held).toEqual({ q: 1 });
    expect(snap.rows.find((r) => r.video.id === 'q')?.status).toBe('queued'); // 보류 (실패 아님)
    // 같은 날 다시 열어도 보내지 않음
    await pc.resume();
    await pc.start();
    expect(gemini.createCalls).toHaveLength(1);
    // 초기화 뒤: 보류된 영상을 먼저 1번 이어서 (가짜 Gemini는 또 한도 초과)
    t = Date.parse((snap.status as { until: string }).until) + 60_000;
    const pc2 = device(db, client, () => new Date(t));
    await pc2.resume();
    await pc2.start();
    expect(gemini.createCalls).toEqual(['pack:mockExhaus1', 'pack:mockExhaus1']);
    snap = pc2.getSnapshot();
    expect(snap.rows.find((r) => r.video.id === 'q')).toMatchObject({ status: 'failed', failure: { error: { code: 'gemini_quota' } } });
    expect(snap.state?.held).toEqual({});
    // 다음 초기화 뒤: 실패로 둔 영상은 보내지 않고 다른 영상만
    t = Date.parse((snap.status as { until: string }).until) + 60_000;
    const pc3 = device(db, client, () => new Date(t));
    await pc3.resume();
    await pc3.start();
    expect(gemini.createCalls).toEqual(['pack:mockExhaus1', 'pack:mockExhaus1', 'pack:otherVideo1']);
  });

  it('자막 단계 실패 뒤 자막을 직접 넣으면: 실패로 막히지 않고 버튼 대기(Gemini 자동 요청 없음) → 버튼을 눌러야 다음 단계 요청', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'nf', 'mockFail002', '그냥 영상');
    const { client, gemini } = server();
    const pc = device(db, client);
    await pc.startAll();
    await pc.start();
    let row = pc.getSnapshot().rows.find((r) => r.video.id === 'nf')!;
    expect(row).toMatchObject({ status: 'failed', stage: 'transcript' });
    expect(row.failure?.error.message).toMatch(/^\[Gemini 상태 failed · 오류 INTERNAL\/13 · 생성 후 \d+초/);
    const before = gemini.createCalls.length;
    // 사용자가 자막 탭에서 직접 입력
    await db.transcripts.add({ id: 'tr-nf', createdAt: T, updatedAt: T, videoId: 'nf', source: 'manual_paste', status: 'success', rawText: 'x', segments: [{ startSec: 0, endSec: 9, text: 'I could really use a long vacation this year.' }], format: 'timestamped' });
    await pc.refresh();
    row = pc.getSnapshot().rows.find((r) => r.video.id === 'nf')!;
    expect(row).toMatchObject({ status: 'not_queued', stage: 'pack', failure: null });
    expect(pc.getSnapshot().summary).toMatchObject({ failed: 0, notQueued: 1 });
    // '전체 시작' 상태에서 앱을 다시 열어도, '실패만 다시 시도'를 눌러도 자동으로 요청하지 않음
    await pc.resume();
    await pc.retryFailed();
    await pc.start();
    expect(gemini.createCalls.length).toBe(before);
    expect((await db.appMeta.get('prepState'))?.value).toMatchObject({ videos: { nf: { stage: 'transcript' } } }); // 기록은 지우지 않음
    // '이 영상 자료 만들기'를 누르면 그때 다음 단계(문장·Chunk) 요청 1번
    await pc.enqueue(['nf']);
    await pc.start();
    expect(gemini.createCalls.slice(before)).toEqual(['pack:mockFail002']);
    row = pc.getSnapshot().rows.find((r) => r.video.id === 'nf')!;
    expect(row).toMatchObject({ status: 'failed', stage: 'pack' }); // 가짜 Gemini가 이 영상은 실패시킴 — 새 단계의 실패는 그대로 실패로 표시
  });

  it('자막 단계가 아닌 실패(문장·Chunk 등)는 그대로 실패로 남는다', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'bad', 'mockFail003', '[Day 101] bad', { transcript: ['1. I could use a break.'] });
    const { client } = server();
    const pc = device(db, client);
    await pc.startAll();
    await pc.start();
    expect(pc.getSnapshot().rows.find((r) => r.video.id === 'bad')).toMatchObject({ status: 'failed', stage: 'pack', failure: { stage: 'pack' } });
  });

  it('여러 기기: 다른 기기가 같은 영상을 처리해도 Gemini 생성은 1번 (서버 보관 결과 재사용), 학습 기록은 기기별', async () => {
    const A = createTestRepos().db;
    const B = createTestRepos().db;
    for (const db of [A, B]) await seedVideo(db, 'v1', 'eNODHkrNuDA', '[Day 111] 필요해', { transcript: DAY11 });
    const { client, gemini } = server();
    const pa = device(A, client);
    const pb = device(B, client);
    await Promise.all([pa.enqueue(['v1']), pb.enqueue(['v1'])]);
    await Promise.all([pa.start(), pb.start()]);
    expect(gemini.createCalls).toEqual(['pack:eNODHkrNuDA']);
    expect(await A.dialogues.count()).toBe(1);
    expect(await B.dialogues.count()).toBe(1);
    // 선택 표시는 기기별 (공유하지 않음)
    const ka = (await A.keySentences.toArray())[0];
    await createContentStore(A).setSentenceSelected(ka.id, true);
    expect((await B.keySentences.toArray()).some((s) => s.selected)).toBe(false);
  });

  it('앱이 닫혀 중단돼도 같은 요청 식별자로 이어서 확인 (새로 생성하지 않음)', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'v1', 'eNODHkrNuDA', '[Day 111] 필요해', { transcript: DAY11 });
    const { client, gemini, sent } = server();
    // 첫 기기 세션: 요청을 보낸 직후 앱이 닫힘 (조회 전에 멈춤)
    const ac = new AbortController();
    const pc = createPrepController({
      store: createContentStore(db), extraction: createExtractionStore(db), client, now: () => new Date(T), newId: uuid, pollMs: 1, extractPollMs: 1,
      sleep: async () => ac.abort(), withLock: async (fn) => (await fn(), true),
    });
    await pc.enqueue(['v1']);
    await pc.start();
    const firstKey = sent[0].key;
    expect(gemini.createCalls).toHaveLength(1);
    // 다시 열기
    const pc2 = device(db, client);
    await pc2.resume();
    await pc2.start();
    expect(gemini.createCalls).toHaveLength(1);
    expect(new Set(sent.map((s) => s.key))).toEqual(new Set([firstKey]));
    expect(await db.dialogues.count()).toBe(1);
  });

  it('빈칸 자료: 핵심 Chunk=1, 추가 표현=2, 주요 단어=3, 나머지=4 (예전 형식은 1·2·3)', () => {
    const line = { id: 'l1', order: 1, speaker: 'A' as const, korean: '', segments: [{ kind: 'connector' as const, text: 'I' }, { kind: 'key' as const, text: 'could', learningItemId: 'c' }, { kind: 'connector' as const, text: 'really' }, { kind: 'key' as const, text: 'use', learningItemId: 'c' }, { kind: 'connector' as const, text: 'a' }, { kind: 'key' as const, text: 'big coffee', learningItemId: 'x' }] };
    expect(buildBlankPlan([line], new Set(['c']))).toEqual({ version: 2, lines: { l1: [4, 1, 4, 1, 4, 2, 2] } });
    expect(buildBlankPlan([line]).lines.l1).toEqual([3, 1, 3, 1, 3, 1, 1]);
  });
});

import { blankIndexes, normalizedRanks } from './blanks';
describe('빈칸 단계', () => {
  // version 2: 1 핵심 Chunk · 2 추가 덩어리 표현 · 3 주요 단어 · 4 나머지
  const ranks = [4, 1, 4, 1, 2, 3, 3, 3, 4, 4];
  it('2단계 핵심 Chunk만, 3단계 추가 표현 → 주요 단어까지 비율만큼, 4단계 대부분, 5단계 전부, 같은 줄은 항상 같은 자리', () => {
    expect([...blankIndexes(ranks, 'l', 1, 30)]).toEqual([]);
    expect([...blankIndexes(ranks, 'l', 2, 30)].sort()).toEqual([1, 3]);
    const s3 = blankIndexes(ranks, 'l', 3, 30);
    expect([...s3].sort()).toEqual([1, 3, 4]); // 추가 표현이 주요 단어보다 먼저
    expect(blankIndexes(ranks, 'l', 3, 100).size).toBe(6); // 나머지 단어는 3단계에서 가리지 않음
    expect(blankIndexes(ranks, 'l', 4, 70).size).toBe(7);
    expect(blankIndexes(ranks, 'l', 5, 0).size).toBe(10);
    expect([...blankIndexes(ranks, 'l', 4, 70)]).toEqual([...blankIndexes(ranks, 'l', 4, 70)]);
  });
  it('예전(version 1) 빈칸 자료도 같은 기준으로 읽음', () => {
    expect(normalizedRanks({ version: 1, lines: { l: [3, 1, 2] } }, 'l')).toEqual([4, 1, 3]);
    expect(normalizedRanks({ version: 2, lines: { l: [4, 1, 2] } }, 'l')).toEqual([4, 1, 2]);
  });
});

import { classifyChunks, commonPattern, rolesByItem } from './chunkRoles';
import { matchParts } from '@/utils/chunkMatch';
import { buildDayPackRequest, validateDayPack, validatePack } from './packService';
import { buildDayPackPrompt, buildPackPrompt } from '../../../server/ai/tasks';

describe('핵심 Chunk(강사가 가르친 표현)와 추가 덩어리 표현(AI가 찾은 표현) 분리', () => {
  const sentences = [
    { number: 1, text: 'I could seriously use a little break after this hike.' },
    { number: 2, text: "I barely ate anything today. I could really use a snack." },
  ];
  const core = { text: 'could use', parts: ['could', 'use'], meaningKo: '~이 있으면 좋겠다', nuance: 'need보다 부드럽게', usage: '', comparison: '', examples: [], sentenceNumbers: [1, 2], taughtEvidence: '오늘 배울 표현은 could use예요' };
  const dialogue = { title: 't', situation: 's', lines: [{ speaker: 'A', en: 'I could really use a snack.', ko: '간식 좀 먹고 싶다.', sourceSentenceNumber: 2, chunkTexts: ['could use'] }, { speaker: 'B', en: 'You need to eat something.', ko: '뭐라도 먹어야 해.', sourceSentenceNumber: 0, chunkTexts: ['eat something'] }], chunkNotes: [] };

  it('pack: 핵심 Chunk의 활용형(could seriously use 등)은 추가 표현에서 빠지고, 강의 설명이 핵심 Chunk에 남는다', () => {
    const v = validatePack(JSON.stringify({
      sentences: [
        { number: 1, text: sentences[0].text, meaningKo: '', timestampSec: 1, chunks: [{ text: 'could seriously use', parts: ['could', 'seriously', 'use'] }, { text: 'a little break' }] },
        { number: 2, text: sentences[1].text, meaningKo: '', timestampSec: 2, chunks: [{ text: 'barely ate anything' }, { text: 'could really use a snack' }] },
      ],
      coreChunks: [core], dialogue, notes: '',
    }), 300);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.content!.sentences.flatMap((s) => s.chunks.map((c) => c.text))).toEqual(['a little break', 'barely ate anything']);
    expect(v.pack.core[0].taught).toBe('오늘 배울 표현은 could use예요');
  });

  it('daypack: 추가 표현은 원문 문장에 연결하고, 활용형은 거부', () => {
    const v = validateDayPack(JSON.stringify({ coreChunks: [core], extraChunks: [{ sentenceNumber: 2, text: 'barely ate anything' }, { sentenceNumber: 1, text: 'could seriously use' }, { sentenceNumber: 1, text: 'not in sentence' }], dialogue, notes: '' }), sentences);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.pack.extras.map((x) => [x.sentenceNumber, x.chunk.text])).toEqual([[2, 'barely ate anything']]);
  });

  it('저장: 새 추가 표현은 chunkRole=extra, 대화문에서 kind=extra·빈칸 2순위, 핵심 Chunk는 kind=core·1순위', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'v1', 'eNODHkrNuDA', '[Day 111] 필요해', { transcript: ['Today\'s expression is could use.', ...sentences.map((s) => `${s.number}. ${s.text}`)] });
    const { client } = server();
    await device(db, client).enqueue(['v1']);
    await device(db, client).start();
    const items = await db.learningItems.where('videoId').equals('v1').toArray();
    const extras = items.filter((i) => i.kind === 'chunk');
    expect(extras.length).toBeGreaterThan(0);
    expect(extras.every((i) => i.chunkRole === 'extra')).toBe(true);
    const exprs = new Map((await db.expressions.toArray()).map((e) => [e.id, e.text]));
    expect(extras.some((i) => /could/.test(exprs.get(i.expressionId) ?? ''))).toBe(false); // 활용형은 추가 표현이 아님
    const coreItem = items.find((i) => i.kind === 'core')!;
    expect(coreItem.chunk?.taught).toMatch(/expression is could use/);
    const d = (await db.dialogues.where('videoId').equals('v1').toArray())[0];
    expect(d.blankPlan?.version).toBe(2);
    expect(d.chunkUsages!.find((u) => u.learningItemId === coreItem.id)?.kind).toBe('core');
  });

  it('예전 기준 자료: 저장은 그대로 두고 보여 줄 때만 활용형은 핵심 Chunk 아래, 나머지는 추가 표현', () => {
    const e = (id: string, text: string) => ({ id, text, normalizedKey: text, meaningKo: '', sourceRefs: [], isFavorite: false, isMarkedDifficult: false, createdAt: T, updatedAt: T });
    const li = (id: string, kind: 'core' | 'chunk', expressionId: string, extra: Partial<import('@/types/models').LearningItem> = {}) =>
      ({ id, kind, expressionId, videoId: 'v', sourceType: 'day', dayNumber: 11, dialogueId: null, sourceText: null, timestampSec: null, onScreen: false, origin: 'ai_extracted', status: 'confirmed', extractionDraftId: null, legacyKeySentenceId: null, createdAt: T, updatedAt: T, ...extra }) as import('@/types/models').LearningItem;
    const exprById = new Map([e('e1', 'could use'), e('e2', 'could seriously use'), e('e3', 'a little break'), e('e4', 'could use some advice on')].map((x) => [x.id, x as import('@/types/models').Expression]));
    const items = [li('c', 'core', 'e1', { chunk: { meaningInSentence: '', nuance: '', usage: '', comparison: '', examples: [], parts: ['could', 'use'] } }), li('a', 'chunk', 'e2'), li('b', 'chunk', 'e3'), li('d', 'chunk', 'e4')];
    const before = JSON.stringify(items);
    const v = classifyChunks(items, exprById);
    expect(v.variantsByCore.get('c')!.map((i) => i.id)).toEqual(['a', 'd']);
    expect(v.extras.map((i) => i.id)).toEqual(['b']);
    expect(JSON.stringify(items)).toBe(before);
    // 핵심 Chunk도, 공통 부분도 없는 예전 자료는 분류하지 않음
    expect(classifyChunks([li('b', 'chunk', 'e3')], exprById).unclassified).toHaveLength(1);
  });

  it('요청·프롬프트: daypack은 강의 자막과 자막 추출 때 찾은 핵심 표현을 근거로, 예전 Chunk 목록은 보내지 않음', () => {
    const video = { id: 'v', youtubeVideoId: 'eNODHkrNuDA', title: '[Day 11] x' } as never;
    const ks = sentences.map((s) => ({ id: `k${s.number}`, english: s.text, korean: '', order: s.number, aiNumber: s.number, origin: 'ai_extracted' })) as never;
    const items = [{ kind: 'key', expressionId: 'e1' }, { kind: 'chunk', sentenceId: 'k1', expressionId: 'e2' }] as never;
    const req = buildDayPackRequest(video, undefined, ks, items, new Map([['e1', { text: 'could use' }], ['e2', { text: 'could seriously use' }]]) as never, { status: 'success', segments: [{ startSec: 0, endSec: 1, text: '오늘 배울 표현은 could use' }], rawText: '' } as never);
    expect(req.taughtHints).toEqual(['could use']);
    expect(req.transcript).toContain('오늘 배울 표현');
    expect(req.sentences.every((s) => s.chunks.length === 0)).toBe(true);
    const dp = buildDayPackPrompt(req);
    expect(dp).toContain('강사가 영상에서 직접 소개하고 설명한');
    expect(dp).toContain('could seriously use 같은 활용형은 별도 항목으로 만들지 않습니다');
    expect(dp).toContain('추가 덩어리 표현');
    const pp = buildPackPrompt({ task: 'pack', videoId: 'eNODHkrNuDA', title: 'x', seriesKind: 'day', dayNumber: 11, transcript: 'a'.repeat(30), promptVersion: 'p2' });
    expect(pp).toContain('"추가 덩어리 표현"만 적습니다');
  });
});

describe('Day 11 실제 저장 형태: 핵심 Chunk 기록 없이 활용형 Chunk만 있는 경우 (화면에서만 추론)', () => {
  // 운영 Day 11 자료와 같은 구조를 자체 제작 문장으로 재현 (원문 문장 5개 · Chunk 9개 · 핵심 Chunk 기록 없음 — 실제 영상 문장 아님)
  const SENT = ['I could seriously use a little break after this hike.', 'We could use some help with the move.', 'You look super sleepy. You could use some quiet time.', 'I could use some advice on which laptop to get.', "I barely ate anything today. I could really use a snack."];
  const CHUNKS: [string, number][] = [['look super sleepy', 3], ['could use some advice on', 4], ['which laptop to get', 4], ['could seriously use', 1], ['a little break', 1], ["barely ate anything", 5], ['could really use a snack', 5], ['could use some quiet time', 3], ['could use some help with', 2]];
  const exprs = new Map<string, import('@/types/models').Expression>();
  const ex = (id: string, text: string, meaningKo = '') => {
    exprs.set(id, { id, text, normalizedKey: text, meaningKo, sourceRefs: [], isFavorite: false, isMarkedDifficult: false, createdAt: T, updatedAt: T } as never);
  };
  const li = (id: string, kind: 'chunk' | 'key', expressionId: string, extra: Partial<import('@/types/models').LearningItem> = {}) =>
    ({ id, kind, expressionId, videoId: 'd11', sourceType: 'day', dayNumber: 11, dialogueId: null, sourceText: null, timestampSec: null, onScreen: false, origin: 'ai_extracted', status: 'confirmed', extractionDraftId: null, legacyKeySentenceId: null, createdAt: T, updatedAt: T, ...extra }) as import('@/types/models').LearningItem;
  const chunkItems = CHUNKS.map(([t, n], i) => {
    ex(`c${i}`, t);
    return li(`li-c${i}`, 'chunk', `c${i}`, { sentenceId: `ks-${n}`, selected: t === 'could seriously use' });
  });
  ex('k1', 'could use', '~가 필요하다, ~했으면 좋겠다');
  const keyItem = li('li-key', 'key', 'k1', { sourceText: "Today's expression is could use." });
  const variantTexts = ['could use some advice on', 'could seriously use', 'could really use a snack', 'could use some quiet time', 'could use some help with'];
  const extraTexts = ['look super sleepy', 'which laptop to get', 'a little break', "barely ate anything"];
  const textsOf = (l: import('@/types/models').LearningItem[]) => l.map((i) => exprs.get(i.expressionId)!.text);

  it('자막 추출 때 찾은 강사 표현(could use)이 있으면: 그것을 핵심 Chunk로, 활용형 5개는 그 아래, 나머지 4개는 추가 표현', () => {
    const items = [...chunkItems, keyItem];
    const before = JSON.stringify(items);
    const v = classifyChunks(items, exprs);
    expect(v.cores).toHaveLength(0); // 저장된 핵심 Chunk 기록은 여전히 없음
    expect(v.inferred.map((p) => [p.basis, p.text, p.parts, p.taught])).toEqual([['key', 'could use', ['could', 'use'], "Today's expression is could use."]]);
    expect(textsOf(v.variantsByCore.get(v.inferred[0].id)!).sort()).toEqual([...variantTexts].sort());
    expect(textsOf(v.extras).sort()).toEqual([...extraTexts].sort());
    expect(v.unclassified).toHaveLength(0);
    expect(JSON.stringify(items)).toBe(before); // 저장 데이터 그대로
  });

  it('강사 표현 기록도 없으면: 여러 Chunk의 공통 부분 could use를 핵심 Chunk로 추정', () => {
    const v = classifyChunks(chunkItems, exprs);
    expect(v.inferred.map((p) => [p.basis, p.text])).toEqual([['common', 'could use']]);
    expect(textsOf(v.variantsByCore.get(v.inferred[0].id)!).sort()).toEqual([...variantTexts].sort());
    expect(textsOf(v.extras).sort()).toEqual([...extraTexts].sort());
  });

  it('원문 5문장 중 could use가 들어간 문장이 모두 활용 사례 (could seriously use · could really use 포함)', () => {
    const [p] = classifyChunks(chunkItems, exprs).inferred;
    expect(SENT.filter((s) => matchParts(s, p.parts)).length).toBe(5);
    expect(matchParts(SENT[0], p.parts)!.surface).toBe('could seriously use');
  });

  it('우연히 겹친 단어로는 추정하지 않음', () => {
    expect(commonPattern(['a little break', 'which laptop to get', 'look super sleepy'])).toBeNull();
    expect(commonPattern(['make a decision', 'make up my mind', 'take a break', 'get some rest', 'have a look'])).toBeNull();
  });

  it('통합 대화문 후보: 강사 표현 기록이 있으면 활용형은 그 기록에 포함(고름 표시도 넘김), 나머지는 추가 · AI', () => {
    const roles = rolesByItem([...chunkItems, keyItem], exprs);
    const role = (t: string) => roles.get(chunkItems[CHUNKS.findIndex(([x]) => x === t)].id)!;
    expect(role('could seriously use').variantOf?.item?.id).toBe('li-key');
    expect(role("barely ate anything").role).toBe('extra');
    // 강사 표현 기록이 없으면 활용형은 '핵심 could use 활용' 후보로 남음
    const roles2 = rolesByItem(chunkItems, exprs);
    const r2 = roles2.get(chunkItems[3].id)!;
    expect([r2.role, r2.variantOf?.basis, r2.variantOf?.item]).toEqual(['core', 'common', null]);
  });
});

describe('추가 덩어리 표현 기본형 규칙 (look super sleepy → look sleepy)', () => {
  it('정도만 강조하는 말만 빼고, 뜻이 바뀌는 말은 그대로', async () => {
    const { deriveBase, isSafeBase } = await import('@/utils/chunkBase');
    expect(deriveBase('look super sleepy')).toEqual({ base: 'look sleepy', parts: ['look', 'sleepy'], dropped: ['super'] });
    expect(deriveBase('look really happy')?.base).toBe('look happy');
    expect(deriveBase('look so familiar')?.base).toBe('look familiar');
    expect(deriveBase("barely ate anything")).toBeNull(); // much는 덩어리의 일부
    expect(deriveBase('look too sleepy')).toBeNull(); // too는 뜻이 바뀜
    expect(deriveBase('which laptop to get')).toBeNull();
    expect(isSafeBase("don't look sleepy", 'look sleepy')).toBe(false); // 부정은 빼지 않음
    expect(isSafeBase('look super sleepy', 'look sleepy')).toBe(true);
  });

  it('이전 형식(p3) AI 결과: 기본형(text)·원문 형태(surface)·pattern·swaps를 그대로 읽음, parts를 안 나눠도 원문에서 찾음', () => {
    const sentences = [{ number: 3, text: 'You look super sleepy. You could use some quiet time.' }];
    const core = { text: 'could use', parts: ['could', 'use'], meaningKo: '', nuance: '', usage: '', comparison: '', examples: [], sentenceNumbers: [3], taughtEvidence: '' };
    const dialogue = { title: 't', situation: 's', lines: [{ speaker: 'A', en: 'You look sleepy.', ko: '졸려 보여.', sourceSentenceNumber: 0, chunkTexts: [] }, { speaker: 'B', en: 'I could use some quiet time.', ko: '좀 조용히 있고 싶어.', sourceSentenceNumber: 0, chunkTexts: [] }], chunkNotes: [] };
    const v = validateDayPack(JSON.stringify({ coreChunks: [core], extraChunks: [{ sentenceNumber: 3, text: 'look sleepy', parts: ['look sleepy'], surface: 'look super sleepy', pattern: 'look + 형용사', swaps: ['look happy', 'look familiar', 'look busy', 'look sleepy'], meaningKo: '졸려 보이다' }], dialogue, notes: '' }), sentences);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.pack.extras[0].chunk).toMatchObject({ text: 'look sleepy', parts: ['look', 'sleepy'], surface: 'look super sleepy', pattern: 'look + 형용사', swaps: ['look happy', 'look familiar', 'look busy'] });
  });

  it('AI가 뜻이 바뀌게 줄이면(too 제거) 원문 형태 그대로 둠', () => {
    const v = validateDayPack(JSON.stringify({ coreChunks: [], extraChunks: [{ sentenceNumber: 1, text: 'look sleepy', parts: ['look', 'sleepy'], surface: 'look too sleepy', pattern: '', swaps: [] }], dialogue: { title: 't', situation: 's', lines: [{ speaker: 'A', en: 'a', ko: 'a', sourceSentenceNumber: 0, chunkTexts: [] }, { speaker: 'B', en: 'b', ko: 'b', sourceSentenceNumber: 0, chunkTexts: [] }], chunkNotes: [] }, notes: '' }), [{ number: 1, text: "You don't look too sleepy." }]);
    expect(v.ok && v.pack.extras.map((x) => x.chunk.text)).toEqual(['look too sleepy']);
  });

  it('예전 자료(원문 형태 look super sleepy 그대로 저장): 화면에서만 기본형 look sleepy · look + 형용사, 저장값은 그대로', async () => {
    const { extraViewOf } = await import('./chunkRoles');
    const e = { id: 'e', text: 'look super sleepy', normalizedKey: 'look super sleepy', meaningKo: '', sourceRefs: [], isFavorite: false, isMarkedDifficult: false, createdAt: T, updatedAt: T } as never;
    const item = { id: 'li', kind: 'chunk', expressionId: 'e', videoId: 'd11', chunk: { meaningInSentence: '', nuance: '', usage: '', comparison: '', examples: [], surface: 'look super sleepy' } } as never;
    const before = JSON.stringify(item);
    const v = extraViewOf(item, e);
    expect(v).toMatchObject({ base: 'look sleepy', parts: ['look', 'sleepy'], surface: 'look super sleepy', dropped: ['super'], source: 'app', patternSource: 'app' });
    expect(v.pattern?.pattern).toBe('look + 형용사');
    expect(v.pattern?.examples.map((x) => [x.en, x.ko])).toEqual([['look happy', '행복해 보이다'], ['look familiar', '낯익어 보이다'], ['look busy', '바빠 보이다']]);
    expect(JSON.stringify(item)).toBe(before);
    const sleep = extraViewOf({ ...(item as object), chunk: undefined } as never, { ...(e as object), text: "barely ate anything" } as never);
    expect([sleep.base, sleep.source]).toEqual(["barely ate anything", 'none']);
  });

  it('요청 형식: p3/dp3, 프롬프트에 기본형 규칙과 무조건 줄이지 않기 규칙', () => {
    const pp = buildPackPrompt({ task: 'pack', videoId: 'eNODHkrNuDA', title: 'x', seriesKind: 'day', dayNumber: 11, transcript: 'a'.repeat(30), promptVersion: 'p3' });
    // 서버 프롬프트(server/ai/tasks.ts) 문구 확인 — 프롬프트 예시 자체는 이번 범위 밖이라 그대로
    expect(pp).toContain('look super tired → look tired');
    expect(pp).toContain('무조건 짧게 줄이지 않습니다');
    expect(pp).toContain('pattern');
  });
});

describe('교체 패턴 (which + 명사 + to rent 등) — 기본 Chunk와 구분, 검사 통과한 것만', () => {
  const ex = (en: string, ko: string, note = '') => ({ en, ko, note });

  it('패턴 검사: 정해진 자리 이름만, 고정 부분은 기본 Chunk에 같은 순서로, 예시는 패턴에 맞고 뜻이 있어야 함', async () => {
    const { checkPattern, parsePattern } = await import('@/utils/chunkPattern');
    expect(parsePattern('which + 명사 + to rent')?.map((t) => t.slot)).toEqual([false, true, false]);
    expect(parsePattern('which + 물건 + to rent')).toBeNull(); // '물건'은 정해진 자리 이름이 아님 → 패턴 거부
    expect(checkPattern('which bike to rent', 'which + 물건 + to rent', '', [ex('which boat to rent', '어떤 보트를 빌릴지')])).toBeNull();
    expect(parsePattern('명사 + 형용사')).toBeNull(); // 고정 부분 없음
    expect(parsePattern('look + 명사 + 형용사')).toBeNull(); // 자리끼리 붙음
    expect(checkPattern('which bike to rent', 'which + 명사 + to get', '', [ex('which boat to get', '어떤 보트를 빌릴지')])).toBeNull(); // 고정 부분이 기본 Chunk에 없음
    const ok = checkPattern('which bike to rent', 'which + 명사 + to rent', '명사 자리: 빌리려는 것', [
      ex('which bike to rent', '어떤 자전거를 빌릴지'), // 기본 Chunk와 같음 → 제외
      ex('which boat to rent', '어떤 보트를 빌릴지'),
      ex('which to rent boat', '어색함'), // 패턴에 안 맞음 → 제외
      ex('which tent to rent', ''), // 뜻 없음 → 제외
      ex('which tent to rent', '어떤 텐트를 빌릴지'),
      ex('which one to rent', '어떤 것을 빌릴지'),
      ex('which cabin to rent', '어떤 오두막을 빌릴지'), // 3개 넘음 → 제외
    ]);
    expect(ok?.pattern).toBe('which + 명사 + to rent');
    expect(ok?.examples.map((x) => x.en)).toEqual(['which boat to rent', 'which tent to rent', 'which one to rent']);
    expect(checkPattern('which bike to rent', 'which + 명사 + to rent', '', [ex('which bike to rent', '어떤 자전거를 빌릴지')])).toBeNull(); // 남는 예시가 없으면 패턴도 없음
  });

  // 이 테스트와 아래 'legacy' 확인은 앱에 들어 있는 검토된 틀(chunkPattern.ts)을 검사한다 — 틀은 이미 저장된 예전 Day 11 자료의 표현을 그대로 키로 쓰므로
  // 그 표현 문자열을 그대로 써야 한다 (틀을 바꾸면 운영 Day 11 화면이 달라짐 · 이번 범위 밖)
  it('예전 Day 11 4개 표현: 화면에서만 기본 Chunk·교체 패턴·활용 예시(뜻·뜻 차이)', async () => {
    const { templatePattern } = await import('@/utils/chunkPattern');
    const which = templatePattern('which car to buy')!;
    expect([which.pattern, which.slotNote]).toEqual(['which + 명사 + to buy', '명사 자리: 사려는 물건']);
    expect(which.examples.map((x) => `${x.en} — ${x.ko}`)).toEqual(['which phone to buy — 어떤 폰을 살지', 'which laptop to buy — 어떤 노트북을 살지', 'which one to buy — 어떤 것을 살지']);
    const sleep = templatePattern("didn't get much sleep")!;
    expect(sleep.pattern).toBe("didn't get much + 불가산명사");
    expect(sleep.examples.map((x) => x.en)).toEqual(["didn't get much rest", "didn't get much exercise"]);
    expect(sleep.examples.every((x) => x.ko && x.note)).toBe(true); // 뜻이 달라지므로 뜻 차이 표시
    const cup = templatePattern('a cup of coffee')!;
    expect([cup.pattern, cup.examples.map((x) => `${x.en} — ${x.ko}`)]).toEqual(['a cup of + 명사', ['a cup of tea — 차 한 잔', 'a cup of hot chocolate — 핫초코 한 잔']]);
    expect(cup.slotNote).toContain('음료');
    expect(templatePattern('look tired')?.pattern).toBe('look + 형용사');
    // 틀에 없는 표현은 패턴 없음 (지어내지 않음)
    expect(templatePattern('could use some help')).toBeNull();
    expect(templatePattern('look after')).toBeNull();
    expect(templatePattern("didn't get much homework")).toBeNull();
    expect(templatePattern('which car to steal')).toBeNull();
  });

  it('p4 AI 결과: 검사를 통과한 활용 예시만 저장 (패턴에 안 맞거나 뜻 없는 것은 뺌), 잘못된 패턴은 저장 안 함', () => {
    const sentences = [{ number: 4, text: 'We could use some advice on which bike to rent.' }];
    const dialogue = { title: 't', situation: 's', lines: [{ speaker: 'A', en: 'a', ko: 'a', sourceSentenceNumber: 0, chunkTexts: [] }, { speaker: 'B', en: 'b', ko: 'b', sourceSentenceNumber: 0, chunkTexts: [] }], chunkNotes: [] };
    const run = (x: Record<string, unknown>) => {
      const v = validateDayPack(JSON.stringify({ coreChunks: [], extraChunks: [{ sentenceNumber: 4, text: 'which bike to rent', parts: ['which bike to rent'], surface: 'which bike to rent', meaningKo: '어떤 자전거를 빌릴지', ...x }], dialogue, notes: '' }), sentences);
      return v.ok ? v.pack.extras[0].chunk : null;
    };
    const good = run({ pattern: 'which + 명사 + to rent', slotNote: '명사 자리: 빌리려는 것', swapExamples: [ex('which boat to rent', '어떤 보트를 빌릴지'), ex('boat which to rent', '틀림'), ex('which tent to rent', '')] });
    expect(good).toMatchObject({ text: 'which bike to rent', pattern: 'which + 명사 + to rent', slotNote: '명사 자리: 빌리려는 것', swapExamples: [{ en: 'which boat to rent', ko: '어떤 보트를 빌릴지' }] });
    const bad = run({ pattern: 'which + 물건 + to borrow', slotNote: 'x', swapExamples: [ex('which boat to borrow', '어떤 폰')] });
    expect(bad).toMatchObject({ text: 'which bike to rent', pattern: '', swapExamples: [] });
  });

  it('보여 주기 순서: AI 결과(검사 통과) → 검토된 틀(예전 자료) → 이전 형식 그대로, 저장값은 바꾸지 않음', async () => {
    const { extraViewOf } = await import('./chunkRoles');
    const e = (text: string) => ({ id: 'e', text, normalizedKey: text, meaningKo: '', sourceRefs: [], isFavorite: false, isMarkedDifficult: false, createdAt: T, updatedAt: T }) as never;
    const item = (chunk: Record<string, unknown> | undefined) => ({ id: 'li', kind: 'chunk', expressionId: 'e', videoId: 'v', chunk }) as never;
    const base = { meaningInSentence: '', nuance: '', usage: '', comparison: '', examples: [] };
    const p4 = item({ ...base, pattern: 'which + 명사 + to rent', slotNote: 'n', swapExamples: [ex('which scooter to rent', '어떤 스쿠터를 빌릴지')] });
    expect(extraViewOf(p4, e('which bike to rent'))).toMatchObject({ patternSource: 'ai', pattern: { examples: [{ en: 'which scooter to rent' }] } });
    const legacy = item(undefined);
    const lv = extraViewOf(legacy, e('which car to buy')); // 검토된 틀의 키 (예전 Day 11 저장 표현)
    expect([lv.patternSource, lv.pattern?.examples.length]).toEqual(['app', 3]);
    const p3 = item({ ...base, pattern: 'get + 명사', swaps: ['get coffee'] });
    const before = JSON.stringify(p3);
    expect(extraViewOf(p3, e('get lunch'))).toMatchObject({ patternSource: 'old', oldSwaps: ['get coffee'] });
    expect(JSON.stringify(p3)).toBe(before);
    expect(extraViewOf(item(undefined), e('could use some help')).pattern).toBeNull();
  });
});

describe('대화문 누적 복습 (1·3·7·14·30일)', () => {
  const D = (iso: string) => new Date(iso);
  const dlg = (id: string, day: number | null, extra: Record<string, unknown> = {}) => ({ id, title: `대화 ${id}`, lines: [{ id: 'l1' }], sourceDays: day ? [day] : undefined, videoId: null, ...extra }) as never;
  const prog = (dialogueId: string, memorizedAt: string | null) => ({ id: dialogueId, dialogueId, memorized: !!memorizedAt, memorizedAt, currentStep: 5, highestCompletedStep: memorizedAt ? 5 : 2 }) as never;

  it('암기 완료 → 1일 뒤 → 3일 → 7일 → 14일 → 30일, 이후 늘어남', async () => {
    const { scheduleAfterMemorized, recordReview } = await import('@/services/dialogueReview');
    let now = D('2026-11-17T10:00:00');
    let s = scheduleAfterMemorized('d1', null, now)!;
    const gaps: number[] = [];
    let prev = now;
    gaps.push(Math.round((D(s.nextReviewAt!).getTime() - prev.getTime()) / 864e5));
    for (let i = 0; i < 5; i++) {
      now = D(s.nextReviewAt!);
      prev = now;
      s = recordReview('d1', s, null, 'easy', now);
      gaps.push(Math.round((D(s.nextReviewAt!).getTime() - prev.getTime()) / 864e5));
    }
    expect(gaps).toEqual([1, 3, 7, 14, 30, 60]);
    expect(scheduleAfterMemorized('d1', s, now)).toBeNull(); // 이미 일정이 있으면 새로 만들지 않음
  });

  it('헷갈림은 간격을 줄이고, 다시 외워야 하면 오늘 다시 → 처음 간격부터', async () => {
    const { scheduleAfterMemorized, recordReview, isReviewDue } = await import('@/services/dialogueReview');
    const t = D('2026-11-17T10:00:00');
    const s1 = recordReview('d', recordReview('d', scheduleAfterMemorized('d', null, t)!, null, 'easy', t), null, 'easy', t); // 7일 단계
    const hard = recordReview('d', s1, null, 'hard', t);
    expect(Math.round((D(hard.nextReviewAt!).getTime() - t.getTime()) / 864e5)).toBeLessThan(7);
    const wrong = recordReview('d', s1, null, 'wrong', t);
    expect(isReviewDue(wrong, t)).toBe(true);
    expect(wrong.intervalIndex).toBe(0);
  });

  it('홈 일정: 오늘 복습할 Day들, 지난 것 포함·밀린 날 수, 예전에 외운 대화문은 저장 없이 암기일 기준으로', async () => {
    const { dialogueReviewSchedule, todaySentence, scheduleAfterMemorized } = await import('@/services/dialogueReview');
    const now = D('2026-11-17T09:00:00');
    const s3 = { ...scheduleAfterMemorized('d3', null, D('2026-11-16T08:00:00'))! }; // 오늘 예정
    const s7 = { ...scheduleAfterMemorized('d7', null, D('2026-11-13T08:00:00'))! }; // 3일 지남
    const s12 = { ...scheduleAfterMemorized('d12', null, D('2026-11-17T08:00:00'))! }; // 내일
    const input = {
      dialogues: [dlg('d3', 3), dlg('d7', 7), dlg('d12', 12), dlg('old', 20), dlg('new', 30), dlg('combo', null, { sourceDays: [11, 12] })],
      progress: [prog('old', '2026-11-10T08:00:00'), prog('new', null), prog('combo', '2026-11-16T07:00:00')],
      reviewStates: [s3, s7, s12],
    };
    const before = JSON.stringify(input);
    const r = dialogueReviewSchedule(input, now);
    expect(r.due.map((x) => x.label)).toEqual(['Day 20', 'Day 7', 'Day 11 · Day 12', 'Day 3']);
    expect(r.due.find((x) => x.label === 'Day 7')!.overdueDays).toBe(3);
    expect(r.due.find((x) => x.label === 'Day 20')!.virtual).toBe(true); // 저장 없이 계산
    expect(r.upcoming.map((x) => x.label)).toEqual(['Day 12']);
    expect(r.due.some((x) => x.label === 'Day 30')).toBe(false); // 아직 외우지 않은 대화문은 복습 대상 아님
    expect(todaySentence(r.due)).toBe('오늘은 Day 20, Day 7, Day 11 · Day 12, Day 3를 복습할 차례입니다.');
    expect(JSON.stringify(input)).toBe(before);
  });
});

describe('누적 복습 기준 확인 (5단계 암기 완료일)', () => {
  it('완료일이 비어 있는 예전 기록도 복습 대상 · 외우지 않은 대화문은 제외 · 저장된 일정이 있으면 그것을 따름', async () => {
    const { dialogueReviewSchedule, memorizedDate } = await import('@/services/dialogueReview');
    const now = new Date('2026-11-18T09:00:00');
    const d = (id: string, day: number) => ({ id, title: id, lines: [{ id: 'l' }], sourceDays: [day] }) as never;
    const p = (id: string, memorized: boolean, memorizedAt: string | null, updatedAt: string) => ({ id, dialogueId: id, memorized, memorizedAt, updatedAt, currentStep: 5, highestCompletedStep: memorized ? 5 : 4 }) as never;
    const progress = [p('a', true, '2026-11-16T10:00:00', '2026-11-16T10:00:00'), p('b', true, null, '2026-11-10T10:00:00'), p('c', false, null, '2026-11-17T10:00:00')];
    expect(memorizedDate(progress[1] as never)).toBe('2026-11-10T10:00:00');
    const r = dialogueReviewSchedule({ dialogues: [d('a', 1), d('b', 2), d('c', 3)], progress, reviewStates: [] }, now);
    expect(r.due.map((x) => [x.label, x.dueAt.slice(0, 10)])).toEqual([['Day 2', '2026-11-11'], ['Day 1', '2026-11-17']]); // 완료일 + 1일
    expect([...r.due, ...r.upcoming].some((x) => x.label === 'Day 3')).toBe(false); // 4단계까지만 한 대화문은 아직 복습 대상 아님
  });
});
