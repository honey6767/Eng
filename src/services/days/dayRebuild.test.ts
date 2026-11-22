import { describe, expect, it } from 'vitest';
import type { StudyDatabase } from '@/db/database';
import { createContentStore } from '@/repositories/contentStore';
import { createExtractionStore } from '@/repositories/extractionStore';
import { createTestRepos } from '@/test/helpers';
import type { AiClient, AiTransportResult } from '@/services/integrations/aiClient';
import type { AiDayPackRequest, AiTaskRequest } from '@/types/aiApi';
import type { Dialogue, DialogueProgress, KeySentence, LearningItem, ReviewState } from '@/types/models';
import { DEFAULT_AI_CAPS, handleAiExtract } from '../../../server/ai/extractHandler';
import { memoryLedgerStore } from '../../../server/ai/ledger';
import { createMockGemini } from '../../../server/ai/mockGemini';
import { createPrepController } from '@/services/prep/prepController';
import { containsVerbatim } from '@/services/prep/packService';
import { dialogueReviewSchedule } from '@/services/dialogueReview';
import { buildCandidateGroups } from '@/services/dialogue/combinedDialogue';
import { normalizeExpressionKey } from '@/utils/text';
import { createBackupStore, createSnapshotStore } from '@/repositories/backupStore';
import { applyRestore, createBackup, parseBackupText, serializeBackup } from '@/services/backup/backupService';
import type { BackupFile } from '@/services/backup/backupFormat';
import { dayUserRecordsOf, dayViewOf } from './dayView';
import { withSubtitleCandidates } from './daySeries';
import { DAY11_TRANSCRIPT_SEGMENTS, FIXTURE_NUMBERED } from './day11Transcript.fixture';

/**
 * '기존 자료 보관하고 새로 만들기' (Day 1~100):
 * - 기존 Day 대화문은 지우지 않고 보관 표시(archivedAt·archivedBy·replacedById)만 붙인다 — 문장·학습 항목·암기 진도·복습 기록·요청 기록은 그대로
 * - 새 자료는 새 id로 추가만, 같은 문장은 기존 레코드에 연결 (복습 기록 공유)
 * - 다시 만들기 작업마다 새 작업 id (요청 기록 키·variant가 달라 이전 작업 결과를 다시 쓰지 않음), 같은 작업의 중복 클릭·재시도만 같은 id
 * - 보관 자료는 오늘 복습에서만 빠지고 암기 연습은 계속 (진도는 그 대화문에만), 되돌리면 같은 기록으로 이어서
 */

const T = '2026-11-16T12:00:00.000Z';
const PAST = '2026-11-15T00:00:00.000Z';
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const NUMBERED = FIXTURE_NUMBERED;
const U2 = 'I could go for a hand with these boxes.';

function setup(db: StudyDatabase, opts: { failFirstDaypack?: boolean } = {}) {
  const gemini = createMockGemini();
  const ledger = memoryLedgerStore();
  const sent: AiTaskRequest[] = [];
  let failed = false;
  const client: AiClient = {
    async extract(key, body): Promise<AiTransportResult> {
      sent.push(body);
      if (opts.failFirstDaypack && !failed && body.task === 'daypack') {
        failed = true;
        return { kind: 'response', httpStatus: 502, body: { ok: false, state: 'failed', requestId: key, code: 'gemini_failed', message: '[Gemini 상태 failed · 오류 INTERNAL] mock', consumed: true } as never };
      }
      const r = await handleAiExtract({ idempotencyKey: key, body }, { store: ledger, gemini, caps: { ...DEFAULT_AI_CAPS, minGapMs: 0 }, now: () => Date.parse(T) });
      return { kind: 'response', httpStatus: r.status, body: r.body };
    },
  };
  const store = createContentStore(db);
  const pc = createPrepController({ store, extraction: createExtractionStore(db), client, now: () => new Date(T), newId: uuid, sleep: async () => {}, pollMs: 1, extractPollMs: 1, withLock: async (fn) => (await fn(), true) });
  return { pc, sent, store, gemini };
}

const ks = (id: string, order: number, english: string, extra: Partial<KeySentence> = {}): KeySentence => ({
  id, createdAt: T, updatedAt: T, videoId: 'd2', order, english, korean: '', expressionIds: [], situation: '', timestampSec: null, status: 'not_started', correctCount: 0, wrongCount: 0, origin: 'manual', ...extra,
});

/** Day 2 형태: 사용자 문장 2개(1개는 자막 번호 문장과 같은 글자)로 만든 기존 자료 + 암기 진도 + 복습 기록 + 학습 항목 + 요청 기록 */
async function seedDay2(db: StudyDatabase) {
  await db.videos.add({ id: 'd2', createdAt: T, updatedAt: T, playlistId: null, youtubeVideoId: 'dayTwoRb001', title: '[Day 2] could go for', url: null, thumbnailUrl: null, durationSec: 300, orderIndex: 0, randomOrderKey: 0.1, status: 'in_progress', completedAt: null, sources: [{ kind: 'manual', addedAt: T }], channelTitle: null, captionCheck: null, metadataSource: 'manual' });
  await db.transcripts.add({ id: 'tr-d2', createdAt: T, updatedAt: T, videoId: 'd2', source: 'ai_transcription', status: 'success', rawText: '', segments: DAY11_TRANSCRIPT_SEGMENTS });
  const user = [ks('u1', 1, NUMBERED[1], { origin: 'transcript', status: 'learning', correctCount: 4, wrongCount: 1 }), ks('u2', 2, U2)];
  await db.keySentences.bulkAdd(user);
  const oldDialogue: Dialogue = {
    id: 'dlg-day-req2', createdAt: T, updatedAt: T, kind: 'original', videoId: 'd2', sourceVideoIds: [], orderInVideo: 1, title: '기존 Day 2 대화문', situation: '기존', expressionIds: ['ex-old'], generatedBy: 'ai', isFavorite: true, sourceDays: [2],
    lines: [
      { id: 'l1', order: 1, speaker: 'A', english: NUMBERED[1], korean: '산책 가자.', segments: [{ kind: 'connector', text: NUMBERED[1] }], sourceSentenceId: 'u1' },
      { id: 'l2', order: 2, speaker: 'B', english: U2, korean: '상자 좀.', segments: [{ kind: 'connector', text: U2 }], sourceSentenceId: 'u2' },
    ],
  } as unknown as Dialogue;
  await db.dialogues.add(oldDialogue);
  await db.expressions.add({ id: 'ex-old', createdAt: T, updatedAt: T, normalizedKey: 'could go for', text: 'could go for', meaningKo: '~가 당기다', sourceRefs: [{ videoId: 'd2' }], isFavorite: false, isMarkedDifficult: false, origin: 'ai_extracted' });
  const oldCore: LearningItem = { id: 'li-core-req2', createdAt: T, updatedAt: T, expressionId: 'ex-old', videoId: 'd2', sourceType: 'day', dayNumber: 2, kind: 'core', dialogueId: null, sourceText: NUMBERED[1], timestampSec: null, onScreen: false, origin: 'ai_extracted', status: 'confirmed', extractionDraftId: null, legacyKeySentenceId: null, sentenceId: 'u1', contentRequestId: 'req2', selected: true, chunk: { meaningInSentence: '', nuance: '', usage: '', comparison: '', examples: [], parts: ['could', 'go', 'for'] } };
  await db.learningItems.add(oldCore);
  const progress: DialogueProgress = { id: 'dlg-day-req2', dialogueId: 'dlg-day-req2', currentStep: 3, highestCompletedStep: 2, stepResults: [], memorized: false, memorizedAt: null, blankMastery: { 'l1:0': 2 }, updatedAt: T } as DialogueProgress;
  await db.dialogueProgress.add(progress);
  const review = { id: 'dialogue:dlg-day-req2', createdAt: T, updatedAt: T, itemType: 'dialogue', itemId: 'dlg-day-req2', correctCount: 2, wrongCount: 0, lastResult: 'easy', lastStudiedAt: PAST, nextReviewAt: PAST, weakness: 10, streak: 2, intervalIndex: 2, reviewCount: 2 } as unknown as ReviewState;
  const sReview = { id: 'sentence:u1', createdAt: T, updatedAt: T, itemType: 'sentence', itemId: 'u1', correctCount: 4, wrongCount: 1, lastResult: 'easy', lastStudiedAt: PAST, nextReviewAt: PAST, weakness: 20, streak: 1, intervalIndex: 1, reviewCount: 3 } as unknown as ReviewState;
  await db.reviewStates.bulkAdd([review, sReview]);
  await db.studyLogs.add({ id: 'log-1', timestamp: PAST, date: '2026-11-15', activity: 'dialogue_step', itemType: 'dialogue', itemId: 'dlg-day-req2' } as never);
  await createContentStore(db).putTask('dayuser:d2', { requestId: 'req2', body: { task: 'daypack', sentences: [{ number: 1, text: NUMBERED[1] }, { number: 2, text: U2 }] } as never, status: 'applied', startedAt: T, updatedAt: T, resultText: null, error: null });
  return { oldDialogue, user, oldCore, progress, review, sReview };
}

const snapshotOf = async (db: StudyDatabase) => ({
  sentences: await db.keySentences.toArray(),
  items: await db.learningItems.toArray(),
  dialogues: await db.dialogues.toArray(),
  progress: await db.dialogueProgress.toArray(),
  reviews: await db.reviewStates.toArray(),
  logs: await db.studyLogs.toArray(),
  expressions: await db.expressions.toArray(),
  meta: await db.appMeta.toArray(),
});
const ARCHIVE_KEYS = ['archivedAt', 'archivedBy', 'replacedById'] as const;
const withoutArchive = (d: Dialogue) => Object.fromEntries(Object.entries(d).filter(([k]) => !(ARCHIVE_KEYS as readonly string[]).includes(k)));
const lineText = (l: { segments: { text: string }[] }) => l.segments.map((s) => s.text).join(' ');
const daypacks = (sent: AiTaskRequest[]) => sent.filter((b): b is AiDayPackRequest => b.task === 'daypack');

describe('기존 자료 보관하고 새로 만들기', () => {
  it('새 번호 문장으로 새 자료를 만들고, 기존 자료는 보관 표시만 — 문장·학습 항목·암기 진도·복습 기록·요청 기록 그대로, 같은 문장은 기존 레코드에 연결', async () => {
    const { db } = createTestRepos();
    const seeded = await seedDay2(db);
    const before = await snapshotOf(db);
    const { pc, sent, store } = setup(db);
    const r = await pc.rebuildDay('d2');
    expect(r).toMatchObject({ status: 'ok', reused: false });
    const jobId = (r as { jobId: string }).jobId;
    await pc.start();

    // 요청: 번호 문장 5개 + 직접 넣은 문장(같은 문장은 한 번만), 원문 그대로 · 처음 보내는 다시 만들기라 variant 2
    const body = daypacks(sent)[0];
    expect(body.sentences.map((s) => s.text)).toEqual([...NUMBERED, U2]);
    expect(body.variant).toBe(2);

    const after = await snapshotOf(db);
    const oldNow = after.dialogues.find((d) => d.id === 'dlg-day-req2')!;
    const fresh = after.dialogues.find((d) => d.id !== 'dlg-day-req2')!;
    // 기존 대화문: 보관 표시 3개만 추가, 나머지는 그대로
    expect(withoutArchive(oldNow)).toEqual(seeded.oldDialogue);
    expect(oldNow).toMatchObject({ archivedAt: T, archivedBy: 'day_rebuild', replacedById: fresh.id });
    // 새 대화문: 새 id, 현재 자료, 원문 그대로 연결
    expect(fresh.archivedAt).toBeUndefined();
    expect(fresh.id).toBe(`dlg-day-${(await store.getTask(`dayuser:d2#job:${jobId}`))!.requestId}`);
    // 같은 문장(2번)은 기존 사용자 문장 u1에 연결 — 중복 레코드를 만들지 않음 (복습 기록 공유)
    expect(after.sentences.filter((s) => normalizeExpressionKey(s.english) === normalizeExpressionKey(NUMBERED[1]))).toHaveLength(1);
    const linked = new Set(fresh.lines.map((l) => l.sourceSentenceId).filter(Boolean));
    expect(linked.has('u1') && linked.has('u2')).toBe(true);
    for (const id of linked) {
      const s = after.sentences.find((x) => x.id === id)!;
      expect(containsVerbatim(lineText(fresh.lines.find((l) => l.sourceSentenceId === id)!), s.english)).toBe(true);
    }
    // 기존 레코드는 하나도 바뀌지 않음 (추가만)
    for (const s of before.sentences) expect(after.sentences.find((x) => x.id === s.id)).toEqual(s);
    for (const i of before.items) expect(after.items.find((x) => x.id === i.id)).toEqual(i);
    expect(after.progress).toEqual(before.progress);
    expect(after.reviews).toEqual(before.reviews);
    expect(after.logs).toEqual(before.logs);
    for (const e of before.expressions) expect(after.expressions.find((x) => x.id === e.id)).toEqual(e);
    expect(await store.getTask('dayuser:d2')).toEqual((before.meta.find((m) => m.key === 'aiTasks')!.value as Record<string, unknown>)['dayuser:d2']);
    // 새 학습 항목은 새 요청의 새 id (기존 항목에 연결하지 않음)
    const newItems = after.items.filter((i) => !before.items.some((b) => b.id === i.id));
    expect(newItems.every((i) => i.contentRequestId === fresh.id.slice('dlg-day-'.length))).toBe(true);
    // 작업 기록은 끝나면 지움
    expect((await store.getPrep()).rebuild?.d2).toBeUndefined();

    // 화면: 현재 자료 = 새 자료(번호 문장 5 + 직접 1), 보관 자료 = 기존 자료(요청 때 번호 그대로)
    const material = withSubtitleCandidates('d2', after.sentences.filter((s) => s.videoId === 'd2'), (await db.transcripts.get('tr-d2'))!);
    const view = dayViewOf(material, after.items, after.dialogues, dayUserRecordsOf(await store.listTasks('dayuser:d2'), 'd2'));
    expect(view.current?.dialogue.id).toBe(fresh.id);
    expect(view.current?.savedSentenceCount).toBe(6);
    expect(view.archived.map((a) => a.dialogue.id)).toEqual(['dlg-day-req2']);
    expect([...view.archived[0].numbering.entries()]).toEqual([['u1', 1], ['u2', 2]]);
  });

  it('보관 자료는 오늘 복습에서 빠지고(기록은 그대로) 암기 연습은 그 대화문에만 기록, 되돌리면 같은 복습 기록으로 다시 나온다', async () => {
    const { db } = createTestRepos();
    await seedDay2(db);
    const { pc, store } = setup(db);
    const dueIds = async () => dialogueReviewSchedule(await store.readReviewInput(), new Date(T)).due.map((d) => d.dialogue.id);
    expect(await dueIds()).toContain('dlg-day-req2');
    await pc.rebuildDay('d2');
    await pc.start();
    const reviewBefore = await db.reviewStates.get('dialogue:dlg-day-req2');
    expect(await dueIds()).not.toContain('dlg-day-req2');
    expect(await db.reviewStates.get('dialogue:dlg-day-req2')).toEqual(reviewBefore);
    // 보관 자료 암기 연습: 그 대화문 진도만
    const fresh = (await db.dialogues.toArray()).find((d) => d.id !== 'dlg-day-req2')!;
    await store.putDialogueProgress({ ...(await db.dialogueProgress.get('dlg-day-req2'))!, currentStep: 4, highestCompletedStep: 3 });
    expect((await db.dialogueProgress.get('dlg-day-req2'))!.highestCompletedStep).toBe(3);
    expect(await db.dialogueProgress.get(fresh.id)).toBeUndefined();
    // 되돌리기 → 기존 자료가 현재 자료, 같은 복습 기록으로 다시 일정에
    expect(await pc.restoreDay('d2', 'dlg-day-req2')).toBe('ok');
    expect(await dueIds()).toContain('dlg-day-req2');
    expect(await db.reviewStates.get('dialogue:dlg-day-req2')).toEqual(reviewBefore);
    const ds = await db.dialogues.toArray();
    expect(ds.find((d) => d.id === 'dlg-day-req2')!.archivedAt).toBeUndefined();
    expect(ds.find((d) => d.id === fresh.id)).toMatchObject({ archivedBy: 'day_rebuild', replacedById: 'dlg-day-req2' });
    // 다시 되돌려도 아무것도 지워지지 않음
    expect(await pc.restoreDay('d2', fresh.id)).toBe('ok');
    expect(await pc.restoreDay('d2', fresh.id)).toBe('already');
    expect(await db.dialogues.count()).toBe(2);
  });

  it('되돌린 뒤 같은 자료를 다시 보관하고 새로 만들면 새 작업 id — 이전 작업의 요청 기록·결과를 다시 쓰지 않고 새로 생성', async () => {
    const { db } = createTestRepos();
    await seedDay2(db);
    const { pc, store, sent, gemini } = setup(db);
    const r1 = (await pc.rebuildDay('d2')) as { status: 'ok'; jobId: string; reused: boolean };
    await pc.start();
    const new1 = (await db.dialogues.toArray()).find((d) => d.id !== 'dlg-day-req2')!;
    const job1Key = `dayuser:d2#job:${r1.jobId}`;
    expect(await pc.restoreDay('d2', 'dlg-day-req2')).toBe('ok');
    // 이전 작업이 끝나지 않은 결과(가짜)를 남겨 두어도 새 작업은 그 결과를 쓰지 않는다
    const job1Before = await store.getTask(job1Key);
    await store.putTask(job1Key, { ...job1Before!, status: 'succeeded', resultText: '{"bogus":true}' });
    const job1Planted = await store.getTask(job1Key);
    const createsBefore = gemini.createCalls.length;

    const r2 = (await pc.rebuildDay('d2')) as { status: 'ok'; jobId: string; reused: boolean };
    expect(r2.status).toBe('ok');
    expect(r2.reused).toBe(false);
    expect(r2.jobId).not.toBe(r1.jobId);
    await pc.start();
    // 새 작업: 새 요청 기록 키 · 다른 variant → 서버도 새로 생성 (예전 결과를 돌려받지 않음)
    const job2 = await store.getTask(`dayuser:d2#job:${r2.jobId}`);
    expect(job2?.status).toBe('applied');
    expect(job2!.requestId).not.toBe(job1Before!.requestId);
    // 보낸 요청(조회 포함)의 variant: 작업마다 다른 값 하나씩
    const variants = [...new Set(daypacks(sent).map((b) => b.variant))];
    expect(variants).toHaveLength(2);
    expect(variants[1]!).toBeGreaterThan(variants[0]!);
    expect(gemini.createCalls.length).toBe(createsBefore + 1);
    // 이전 작업의 기록은 건드리지 않음
    expect(await store.getTask(job1Key)).toEqual(job1Planted);
    // 자료: 기존 + 첫 번째 새 자료 + 두 번째 새 자료 (서로 다른 id), 현재 = 두 번째
    const ds = await db.dialogues.toArray();
    expect(ds).toHaveLength(3);
    const current = ds.filter((d) => !d.archivedAt);
    expect(current).toHaveLength(1);
    expect(current[0].id).not.toBe(new1.id);
    expect(current[0].id).toBe(`dlg-day-${job2!.requestId}`);
    expect(ds.find((d) => d.id === 'dlg-day-req2')!.archivedAt).toBeTruthy();
    expect(ds.find((d) => d.id === new1.id)!.archivedAt).toBeTruthy();
  });

  it('중복 클릭은 작업 하나·요청 하나, 실패 후 다시 누르면 같은 작업 id로 재시도 (실패 동안 기존 자료는 그대로 현재 자료)', async () => {
    const { db } = createTestRepos();
    await seedDay2(db);
    const before = await snapshotOf(db);
    const { pc, store, gemini } = setup(db, { failFirstDaypack: true });
    const a = (await pc.rebuildDay('d2')) as { status: 'ok'; jobId: string };
    expect(await pc.rebuildDay('d2')).toEqual({ status: 'busy' });
    await pc.start();
    // 실패: 아무것도 보관·추가하지 않음
    const failedSnap = await snapshotOf(db);
    expect(failedSnap.dialogues).toEqual(before.dialogues);
    expect(failedSnap.sentences).toEqual(before.sentences);
    expect(failedSnap.items).toEqual(before.items);
    const row = pc.getSnapshot().rows.find((x) => x.video.id === 'd2')!;
    expect(row).toMatchObject({ status: 'failed', rebuild: true, hasMaterial: true });
    // 다시 누르면 같은 작업 id
    const b = (await pc.rebuildDay('d2')) as { status: 'ok'; jobId: string; reused: boolean };
    expect(b).toMatchObject({ status: 'ok', jobId: a.jobId, reused: true });
    await pc.start();
    // 첫 시도는 Gemini 실패(가짜), 재시도에서 Gemini 생성 1회
    expect(gemini.createCalls.filter((c) => c.startsWith('daypack:'))).toHaveLength(1);
    const ds = await db.dialogues.toArray();
    expect(ds).toHaveLength(2);
    expect(ds.filter((d) => !d.archivedAt)).toHaveLength(1);
    expect((await store.getTask(`dayuser:d2#job:${a.jobId}`))?.status).toBe('applied');
  });

  it('저장 직전에 현재 자료가 바뀌었으면(되돌리기 등) 아무것도 쓰지 않음 · 되돌리기도 현재 자료가 예상과 다르면 바꾸지 않음', async () => {
    const { db } = createTestRepos();
    await seedDay2(db);
    const before = await snapshotOf(db);
    const store = createContentStore(db);
    const r = await store.applyDayRebuild('d2', 'dlg-day-other', () => { throw new Error('plan should not run'); }, T);
    expect(r).toEqual({ status: 'changed' });
    expect(await store.restoreDayMaterial('d2', 'dlg-day-req2', 'dlg-day-req2', T)).toBe('already');
    expect(await store.restoreDayMaterial('d2', 'dlg-day-nope', 'dlg-day-req2', T)).toBe('not_found');
    expect(await snapshotOf(db)).toEqual(before);
  });

  it('통합 대화문 후보에서는 보관 자료의 학습 항목을 뺀다 (항목은 그대로)', async () => {
    const { db } = createTestRepos();
    await seedDay2(db);
    const { pc, store } = setup(db);
    const ctxBefore = await store.readCombine();
    expect(buildCandidateGroups(ctxBefore).flatMap((g) => g.chunks.map((c) => c.item.id))).toContain('li-core-req2');
    await pc.rebuildDay('d2');
    await pc.start();
    const ctx = await store.readCombine();
    expect(ctx.archivedRequestIds?.has('req2')).toBe(true);
    expect(buildCandidateGroups(ctx).flatMap((g) => g.chunks.map((c) => c.item.id))).not.toContain('li-core-req2');
    expect(await db.learningItems.get('li-core-req2')).toBeTruthy();
  });
});

describe('같은 문장은 한 레코드로 (처음 만들기에도)', () => {
  it('직접 넣은 문장과 같은 번호 문장이 있으면 새 레코드를 만들지 않고 그 문장에 연결', async () => {
    const { db } = createTestRepos();
    await db.videos.add({ id: 'd9', createdAt: T, updatedAt: T, playlistId: null, youtubeVideoId: 'dayNineRb01', title: '[Day 9] could go for', url: null, thumbnailUrl: null, durationSec: 300, orderIndex: 0, randomOrderKey: 0.1, status: 'new', completedAt: null, sources: [{ kind: 'manual', addedAt: T }], channelTitle: null, captionCheck: null, metadataSource: 'manual' });
    await db.transcripts.add({ id: 'tr-d9', createdAt: T, updatedAt: T, videoId: 'd9', source: 'ai_transcription', status: 'success', rawText: '', segments: DAY11_TRANSCRIPT_SEGMENTS });
    await db.keySentences.add({ ...ks('mine', 1, NUMBERED[0], { origin: 'transcript' }), videoId: 'd9' });
    const { pc } = setup(db);
    await pc.makeDay('d9');
    await pc.start();
    const all = await db.keySentences.where('videoId').equals('d9').toArray();
    expect(all.filter((s) => normalizeExpressionKey(s.english) === normalizeExpressionKey(NUMBERED[0]))).toHaveLength(1);
    const d = (await db.dialogues.where('videoId').equals('d9').first())!;
    expect(d.lines.some((l) => l.sourceSentenceId === 'mine')).toBe(true);
    expect(all).toHaveLength(5);
  });
});

describe('백업 왕복', () => {
  it('보관 표시·두 자료·각자의 진도와 복습 기록이 백업과 복원 뒤에도 그대로', async () => {
    const { db } = createTestRepos();
    await seedDay2(db);
    const { pc } = setup(db);
    await pc.rebuildDay('d2');
    await pc.start();
    const source = await snapshotOf(db);
    const store = createBackupStore(db);
    const file = await createBackup(store);
    const parsed = parseBackupText(serializeBackup(file), store.schemaVersion());
    expect(parsed.ok).toBe(true);
    const { db: target } = createTestRepos();
    await applyRestore(createBackupStore(target), createSnapshotStore(`test-snap-rb-${Date.now()}`), (parsed as { backup: BackupFile }).backup);
    const restored = await snapshotOf(target);
    const byId = <T extends { id: string }>(xs: T[]) => [...xs].sort((a, b) => a.id.localeCompare(b.id));
    expect(byId(restored.dialogues)).toEqual(byId(source.dialogues));
    expect(restored.dialogues.find((d) => d.id === 'dlg-day-req2')).toMatchObject({ archivedBy: 'day_rebuild' });
    expect(byId(restored.progress)).toEqual(byId(source.progress));
    expect(byId(restored.reviews)).toEqual(byId(source.reviews));
    expect(byId(restored.sentences)).toEqual(byId(source.sentences));
  });
});
