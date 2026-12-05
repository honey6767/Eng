import { describe, expect, it } from 'vitest';
import type { StudyDatabase } from '@/db/database';
import { createContentStore } from '@/repositories/contentStore';
import { createExtractionStore } from '@/repositories/extractionStore';
import { createTestRepos } from '@/test/helpers';
import type { AiClient, AiTransportResult } from '@/services/integrations/aiClient';
import type { AiDaySentencesRequest, AiTaskRequest } from '@/types/aiApi';
import { DEFAULT_AI_CAPS, handleAiExtract, isDayManualOnly, type AiCaps } from '../../../server/ai/extractHandler';
import { memoryLedgerStore } from '../../../server/ai/ledger';
import { createMockGemini } from '../../../server/ai/mockGemini';
import { createBodyFor } from '../../../server/ai/gemini';
import { validateTaskRequest } from '../../../server/ai/tasks';
import { validateDaySentences } from '@/services/days/daySentencesAi';
import { createPrepController } from './prepController';

/**
 * 자막이 없는 Day 1~100 영상 — Gemini가 영상에서 번호 문장만 찾는다
 * - 문장이 하나도 없는 Day 영상만, 자동 준비 몫 안에서 자동 (사용자가 누르면 먼저)
 * - 찾은 문장은 영상 원문 후보로 추가만, 대화문(daypack)은 요청하지 않는다
 */

const T = '2026-12-05T12:00:00.000Z';
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

function server(caps: AiCaps = { ...DEFAULT_AI_CAPS, minGapMs: 0 }) {
  const gemini = createMockGemini();
  const ledger = memoryLedgerStore();
  const sent: { key: string; body: AiTaskRequest & { origin?: string; retryFailed?: boolean } }[] = [];
  let before: ((body: AiTaskRequest) => Promise<void>) | null = null;
  const client: AiClient = {
    async extract(key, body): Promise<AiTransportResult> {
      sent.push({ key, body: body as never });
      if (before) await before(body);
      const r = await handleAiExtract({ idempotencyKey: key, body }, { store: ledger, gemini, caps, now: () => Date.parse(T) });
      return { kind: 'response', httpStatus: r.status, body: r.body };
    },
  };
  return { client, gemini, sent, ledger, onSend: (fn: (body: AiTaskRequest) => Promise<void>) => (before = fn) };
}

function device(db: StudyDatabase, client: AiClient, extra: { lookupDuration?: (id: string) => Promise<number | null> } = {}) {
  return createPrepController({
    store: createContentStore(db), extraction: createExtractionStore(db), client, now: () => new Date(T), newId: uuid,
    sleep: async () => {}, pollMs: 1, extractPollMs: 1, withLock: async (fn) => (await fn(), true), ...extra,
  });
}

async function seedVideo(db: StudyDatabase, id: string, yt: string, title: string, durationSec: number | null = 600) {
  await db.videos.add({ id, createdAt: T, updatedAt: T, playlistId: null, youtubeVideoId: yt, title, url: null, thumbnailUrl: null, durationSec, orderIndex: 0, randomOrderKey: 0.1, status: 'new', completedAt: null, sources: [{ kind: 'manual', addedAt: T }], channelTitle: null, captionCheck: null, metadataSource: 'manual' });
}

describe('서버: Day 번호 문장 찾기 작업', () => {
  const req = { task: 'daysentences', videoId: 'dayOne00001', durationSec: 600, title: '[Day 66] 1시 반에 도착', dayNumber: 66, promptVersion: 'ds1' };
  it('요청 검사 · 영상 주소를 보냄 · 자동 요청도 허용(대화문만 수동)', () => {
    expect(validateTaskRequest(req)).toEqual(req);
    expect(validateTaskRequest({ ...req, durationSec: 0 })).toBeNull();
    expect(validateTaskRequest({ ...req, videoId: 'bad' })).toBeNull();
    expect(validateTaskRequest({ ...req, variant: 2 })).toMatchObject({ variant: 2 });
    const body = createBodyFor('m', req as AiDaySentencesRequest) as { input: { type: string; uri?: string; text?: string }[] };
    expect(body.input[0]).toEqual({ type: 'video', uri: 'https://www.youtube.com/watch?v=dayOne00001' });
    expect(body.input[1].text).toContain('Day 66');
    expect(isDayManualOnly(req as AiDaySentencesRequest)).toBe(false);
  });

  it('영상 분량을 세고, 길이 상한을 넘으면 Gemini를 부르지 않음', async () => {
    const { client, gemini, ledger } = server();
    const r = await client.extract(uuid(), { ...req, origin: 'auto' } as never);
    expect(r).toMatchObject({ httpStatus: 202 });
    expect(ledger.getUsage('2026-12-05').videoSec).toBe(600);
    const long = await client.extract(uuid(), { ...req, videoId: 'dayLong0001', durationSec: 3 * 3600 } as never);
    expect(long).toMatchObject({ httpStatus: 413 });
    expect(gemini.createCalls).toEqual(['daysentences:dayOne00001']);
  });
});

describe('앱: 결과 검사', () => {
  it('영어 문장만, 번호·문장 중복 없이 번호순, 시각은 영상 길이 안에서만 (문장은 고치지 않음)', () => {
    const r = validateDaySentences(
      JSON.stringify({
        sentences: [
          { number: 2, text: '  Sounds   good. ', meaningKo: '좋아', timestampSec: 40 },
          { number: 1, text: 'I could use a break.', meaningKo: '쉬고 싶어', timestampSec: 9999 },
          { number: 3, text: '한국어 설명', meaningKo: '', timestampSec: 1 },
          { number: 2, text: 'Duplicate number.', meaningKo: '', timestampSec: 1 },
          { number: 4, text: 'sounds good', meaningKo: '', timestampSec: 1 },
          { number: 5, text: "I'm running late.", meaningKo: '늦었어', timestampSec: -1 },
        ],
        notes: '',
      }),
      600,
    );
    expect(r).toMatchObject({ ok: true, dropped: 3 });
    expect(r.ok && r.sentences).toEqual([
      { number: 1, text: 'I could use a break.', meaningKo: '쉬고 싶어', startSec: null },
      { number: 2, text: 'Sounds good.', meaningKo: '좋아', startSec: 40 },
      { number: 5, text: "I'm running late.", meaningKo: '늦었어', startSec: null },
    ]);
    expect(validateDaySentences('not json', 600).ok).toBe(false);
    expect(validateDaySentences('{"sentences":[],"notes":""}', 600)).toMatchObject({ ok: true, sentences: [] });
  });
});

describe('앱: 자동 대기열', () => {
  it('문장이 없는 Day 영상만 자동으로 찾고(자동 몫으로 셈), 찾은 문장은 원문 후보로 저장 — 대화문은 요청하지 않음', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'd66', 'day66video1', '[Day 66] 1시 반에 도착');
    await seedVideo(db, 'd67', 'day67video1', '[Day 67] 길이 모름', null);
    const { client, gemini, sent } = server();
    const pc = device(db, client);
    await pc.resume();
    await pc.start();
    expect(gemini.createCalls).toEqual(['daysentences:day66video1']);
    expect(sent[0].body.origin).toBe('auto');
    const saved = await db.keySentences.where('videoId').equals('d66').sortBy('order');
    expect(saved).toHaveLength(5);
    expect(saved[0]).toMatchObject({ origin: 'ai_extracted', aiNumber: 1, numberSource: 'video', english: 'I could use a little break right now.', korean: '(뜻) I could use a little break right now.', timestampSec: 30 });
    const rows = pc.getSnapshot().rows;
    expect(rows.find((r) => r.video.id === 'd66')).toMatchObject({ stage: 'dayuser', status: 'not_queued', daySentences: 5 });
    // 길이를 모르는 영상은 찾지 않고 '문장 입력 전'
    expect(rows.find((r) => r.video.id === 'd67')).toMatchObject({ stage: 'dayuser', status: 'not_queued', daySentences: 0 });
    // 다시 실행해도 다시 요청하지 않음
    await device(db, client).resume();
    await pc.start();
    expect(gemini.createCalls).toHaveLength(1);
  });

  it('길이를 모르는 영상: 서버(공식 API)로 길이만 알아내 저장한 뒤 찾음 · 알아내지 못하면 건너뜀(다시 찾기 가능)', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'd68', 'day68video1', '[Day 68] 길이 모름', null);
    await seedVideo(db, 'd99', 'day99video1', '[Day 99] 길이 모름', null);
    const { client, gemini, sent } = server();
    const looked: string[] = [];
    const pc = device(db, client, { lookupDuration: async (id) => (looked.push(id), id === 'day68video1' ? 512.4 : null) });
    await pc.resume();
    // 길이를 몰라도 찾기 대상으로 보임
    expect(pc.getSnapshot().rows.filter((r) => r.stage === 'daysentences').map((r) => r.video.id).sort()).toEqual(['d68', 'd99']);
    await pc.start();
    expect(looked.sort()).toEqual(['day68video1', 'day99video1']);
    expect((await db.videos.get('d68'))?.durationSec).toBe(512);
    expect((await db.videos.get('d99'))?.durationSec).toBeNull();
    expect(gemini.createCalls).toEqual(['daysentences:day68video1']);
    expect(sent[0].body).toMatchObject({ durationSec: 512 });
    expect(await db.keySentences.where('videoId').equals('d68').count()).toBe(5);
    const r99 = pc.getSnapshot().rows.find((r) => r.video.id === 'd99');
    expect(r99).toMatchObject({ stage: 'daysentences', status: 'skipped' });
    expect(r99?.failure?.error.code).toBe('no_duration');
  });

  it('하루 자동 몫을 다 쓰면 자동 찾기는 멈추고, 사용자가 누른 영상(지금 먼저 찾기)은 계속', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'a', 'day01video1', '[Day 1] a');
    await seedVideo(db, 'b', 'day02video1', '[Day 2] b');
    await seedVideo(db, 'c', 'day03video1', '[Day 3] c');
    const { client, gemini } = server({ ...DEFAULT_AI_CAPS, minGapMs: 0, dailyAutoRequests: 1 });
    const pc = device(db, client);
    await pc.resume();
    await pc.start();
    expect(gemini.createCalls).toEqual(['daysentences:day01video1']);
    expect(pc.getSnapshot().status).toMatchObject({ kind: 'paused', code: 'auto_cap' });
    expect(pc.getSnapshot().summary?.day).toMatchObject({ finding: 2, canMake: 1 });
    expect(await pc.makeDay('c')).toBe(true);
    await pc.start();
    expect(gemini.createCalls).toEqual(['daysentences:day01video1', 'daysentences:day03video1']);
  });

  it('번호 문장이 없다고 하면 건너뜀(자동으로 다시 보내지 않음) → 다시 찾기는 새로 생성', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'n', 'mockNoNum01', '[Day 9] 번호 없음');
    const { client, gemini, sent } = server();
    const pc = device(db, client);
    await pc.resume();
    await pc.start();
    const row = pc.getSnapshot().rows.find((r) => r.video.id === 'n');
    expect(row).toMatchObject({ stage: 'daysentences', status: 'skipped' });
    expect(row?.failure?.error.code).toBe('no_sentences');
    expect(pc.getSnapshot().summary?.day).toMatchObject({ noSentences: 1, findFailed: 1, finding: 0 });
    await device(db, client).resume();
    expect(gemini.createCalls).toHaveLength(1);
    expect(await pc.makeDay('n')).toBe(true);
    await pc.start();
    expect(gemini.createCalls).toHaveLength(2);
    const retry = sent.filter((x) => x.body.task === 'daysentences').at(-1)!.body as AiDaySentencesRequest & { origin?: string };
    expect(retry).toMatchObject({ variant: 2, origin: 'user' });
  });

  it('요청을 보낸 사이 사용자가 문장을 넣었으면 찾은 문장을 저장하지 않음 (기존 문장 그대로)', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'm', 'day12video1', '[Day 12] m');
    const { client, onSend } = server();
    onSend(async () => {
      if (await db.keySentences.count()) return;
      await db.keySentences.add({ id: 'mine', createdAt: T, updatedAt: T, videoId: 'm', order: 1, english: 'My own sentence.', korean: '', expressionIds: [], situation: '', timestampSec: null, status: 'not_started', correctCount: 0, wrongCount: 0, origin: 'manual' });
    });
    const pc = device(db, client);
    await pc.resume();
    await pc.start();
    expect((await db.keySentences.toArray()).map((s) => s.id)).toEqual(['mine']);
    expect(pc.getSnapshot().rows.find((r) => r.video.id === 'm')).toMatchObject({ stage: 'dayuser', daySentences: 1 });
  });

  it('Gemini 처리 실패는 그 영상만 실패로 두고 대기열을 멈춘다 (다시 찾기로 재시도)', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'f', 'mockFail001', '[Day 4] f');
    const { client, gemini } = server();
    const pc = device(db, client);
    await pc.resume();
    await pc.start();
    expect(pc.getSnapshot().rows.find((r) => r.video.id === 'f')).toMatchObject({ stage: 'daysentences', status: 'failed' });
    expect(pc.getSnapshot().status).toMatchObject({ kind: 'paused', code: 'stopped' });
    expect(gemini.createCalls).toHaveLength(1);
  });
});
