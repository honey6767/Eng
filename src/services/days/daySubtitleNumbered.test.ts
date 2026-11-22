import { describe, expect, it } from 'vitest';
import type { StudyDatabase } from '@/db/database';
import { createContentStore } from '@/repositories/contentStore';
import { createExtractionStore } from '@/repositories/extractionStore';
import { createTestRepos } from '@/test/helpers';
import type { AiClient, AiTransportResult } from '@/services/integrations/aiClient';
import type { AiDayPackRequest, AiTaskRequest } from '@/types/aiApi';
import type { Expression, KeySentence, LearningItem, Transcript, TranscriptSegment } from '@/types/models';
import { DEFAULT_AI_CAPS, handleAiExtract } from '../../../server/ai/extractHandler';
import { memoryLedgerStore } from '../../../server/ai/ledger';
import { createMockGemini } from '../../../server/ai/mockGemini';
import { createPrepController } from '@/services/prep/prepController';
import { buildDayUserRequest, containsVerbatim } from '@/services/prep/packService';
import { addKeySentence } from '@/services/keySentenceService';
import { includedDaySentences, numberedSentenceId, originalCandidatesOf, subtitleCandidatesOf, withSubtitleCandidates } from './daySeries';
import { dayUserRecordOf, dayViewOf } from './dayView';
import { DAY11_TRANSCRIPT_SEGMENTS, FIXTURE_NUMBERED } from './day11Transcript.fixture';

/**
 * Day 1~100 핵심 문장 = 영상 자막에 번호와 함께 나온 문장 전체 (AI 없이 자막에서 추출).
 * 주요 표현의 Chunk(could use 등)는 Day 핵심 문장·재료·개수에 들어가지 않는다.
 * 자막 번호 문장은 화면에만 계산해 보여 주고, 'Day 자료 만들기' 결과를 저장할 때 그 자료에 쓰인 문장만 핵심 문장으로 추가한다 (기존 기록은 그대로).
 */

const T = '2026-11-16T12:00:00.000Z';
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

function setup(db: StudyDatabase) {
  const gemini = createMockGemini();
  const ledger = memoryLedgerStore();
  const sent: AiTaskRequest[] = [];
  const client: AiClient = {
    async extract(key, body): Promise<AiTransportResult> {
      sent.push(body);
      const r = await handleAiExtract({ idempotencyKey: key, body }, { store: ledger, gemini, caps: { ...DEFAULT_AI_CAPS, minGapMs: 0 }, now: () => Date.parse(T) });
      return { kind: 'response', httpStatus: r.status, body: r.body };
    },
  };
  const store = createContentStore(db);
  const pc = createPrepController({ store, extraction: createExtractionStore(db), client, now: () => new Date(T), newId: uuid, sleep: async () => {}, pollMs: 1, extractPollMs: 1, withLock: async (fn) => (await fn(), true) });
  return { pc, sent, store };
}

/** 자체 제작 예문 (실제 영상 문장이 아님) — fixture의 번호 문장 */
const NUMBERED = FIXTURE_NUMBERED;

const seg = (startSec: number, text: string): TranscriptSegment => ({ startSec, endSec: startSec + 3, text });

async function seedVideo(db: StudyDatabase, id: string, day: number, yt: string, segments: TranscriptSegment[] | null) {
  await db.videos.add({ id, createdAt: T, updatedAt: T, playlistId: null, youtubeVideoId: yt, title: `[Day ${day}] could use`, url: null, thumbnailUrl: null, durationSec: 300, orderIndex: 0, randomOrderKey: 0.1, status: 'new', completedAt: null, sources: [{ kind: 'manual', addedAt: T }], channelTitle: null, captionCheck: null, metadataSource: 'manual' });
  if (segments) {
    const t: Transcript = { id: `tr-${id}`, createdAt: T, updatedAt: T, videoId: id, source: 'ai_transcription', status: 'success', rawText: '', segments };
    await db.transcripts.add(t);
  }
}

/** 주요 표현: AI가 뽑은 짧은 표현(Chunk) — Day 핵심 문장이 아니다 */
const CHUNKS = ['could use', 'could seriously use', 'could go for', 'could really go for', 'could seriously go for'];
async function seedChunks(db: StudyDatabase, videoId: string) {
  const exprs: Expression[] = CHUNKS.map((text, i) => ({ id: `ex-${videoId}-${i}`, createdAt: T, updatedAt: T, normalizedKey: text, text, meaningKo: '~했으면 좋겠다', sourceRefs: [{ videoId }], isFavorite: false, isMarkedDifficult: false, origin: 'ai_extracted' }));
  const items: LearningItem[] = exprs.map((e, i) => ({
    id: `li-${videoId}-${i}`, createdAt: T, updatedAt: T, expressionId: e.id, videoId, sourceType: 'day', dayNumber: null, kind: i === 0 ? 'key' : 'chunk', dialogueId: null,
    sourceText: NUMBERED[i], timestampSec: 105, onScreen: false, origin: 'ai_extracted', status: 'confirmed', extractionDraftId: null, legacyKeySentenceId: null,
  }));
  await db.expressions.bulkAdd(exprs);
  await db.learningItems.bulkAdd(items);
  return items;
}

const lineText = (l: { segments: { text: string }[] }) => l.segments.map((s) => s.text).join(' ');
const CHUNK_ONLY = /^could (seriously |really )?(use|go for)$/i;

describe('Day 10: 자막의 번호 문장으로 직접 입력 없이 Day 자료', () => {
  it('자막 번호 문장 5개가 화면 재료가 되고(저장 전), 요청에도 5개 전체가 그대로 — Chunk(could use 등)는 섞이지 않음', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'd10', 10, 'dayTenSub01', DAY11_TRANSCRIPT_SEGMENTS);
    const chunkItems = await seedChunks(db, 'd10');
    const stored = await db.keySentences.where('videoId').equals('d10').toArray();
    expect(stored).toEqual([]);
    const transcript = (await db.transcripts.get('tr-d10'))!;
    const material = withSubtitleCandidates('d10', stored, transcript);
    const cands = originalCandidatesOf(material);
    expect(cands.map((c) => [c.aiNumber, c.english])).toEqual(NUMBERED.map((t, i) => [i + 1, t]));
    expect(cands.every((c) => c.origin === 'ai_extracted' && c.numberSource === 'transcript')).toBe(true);
    // 같은 자막이면 같은 id (뺀 문장 기록이 이어지게)
    expect(cands[0].id).toBe(numberedSentenceId('d10', 1, NUMBERED[0]));
    expect(subtitleCandidatesOf('d10', stored, transcript).map((c) => c.id)).toEqual(cands.map((c) => c.id));
    // 화면 계산만 — DB에는 아무것도 쓰지 않았다
    expect(await db.keySentences.count()).toBe(0);

    const { pc, sent } = setup(db);
    expect(await pc.makeDay('d10')).toBe(true);
    await pc.start();
    const body = sent.find((b) => b.task === 'daypack') as AiDayPackRequest;
    expect(body.sentences.map((s) => s.text)).toEqual(NUMBERED);
    expect(body.sentences.some((s) => CHUNK_ONLY.test(s.text))).toBe(false);

    // 저장: 자료에 쓰인 번호 문장 5개만 핵심 문장으로 추가 (번호 그대로), 대화 줄에 원문 그대로 연결
    const after = (await db.keySentences.where('videoId').equals('d10').toArray()).sort((a, b) => a.aiNumber! - b.aiNumber!);
    expect(after.map((s) => [s.id, s.aiNumber, s.english, s.numberSource, s.origin])).toEqual(cands.map((c) => [c.id, c.aiNumber, c.english, 'transcript', 'ai_extracted']));
    expect(new Set(after.map((s) => s.order)).size).toBe(5);
    const d = (await db.dialogues.where('videoId').equals('d10').first())!;
    for (const s of after) {
      const line = d.lines.find((l) => l.sourceSentenceId === s.id);
      expect(line, s.english).toBeTruthy();
      expect(containsVerbatim(lineText(line!), s.english)).toBe(true);
    }
    // 주요 표현 Chunk 기록은 그대로
    for (const it of chunkItems) expect(await db.learningItems.get(it.id)).toEqual(it);
    // 저장 뒤에는 저장된 문장이 쓰이고 같은 문장이 다시 후보로 생기지 않는다
    expect(subtitleCandidatesOf('d10', after, transcript)).toEqual([]);
  });

  it('번호 문장을 빼면 요청에서 빠지고, 사용자가 넣은 문장은 함께 쓴다 (같은 문장은 한 번만)', async () => {
    const { db, repos } = createTestRepos();
    await seedVideo(db, 'd10', 10, 'dayTenSub02', DAY11_TRANSCRIPT_SEGMENTS);
    const { pc, sent, store } = setup(db);
    const id3 = numberedSentenceId('d10', 3, NUMBERED[2]);
    expect(await store.setDayExcluded('d10', id3, true)).toBe('ok');
    // 아직 저장 전인 번호 문장도 뺄 수 있고, 문장 레코드는 만들지 않는다
    expect(await db.keySentences.count()).toBe(0);
    await addKeySentence(repos, 'd10', { english: 'Honestly, I could use a long vacation.', origin: 'manual' }, { day: true });
    await addKeySentence(repos, 'd10', { english: NUMBERED[0], origin: 'transcript' }, { day: true });
    await pc.makeDay('d10');
    await pc.start();
    const body = sent.find((b) => b.task === 'daypack') as AiDayPackRequest;
    expect(body.sentences.map((s) => s.text)).toEqual([NUMBERED[0], NUMBERED[1], NUMBERED[3], NUMBERED[4], 'Honestly, I could use a long vacation.']);
    // 뺀 3번은 저장하지 않는다 (뺀 문장 기록은 그대로)
    expect(await db.keySentences.get(id3)).toBeUndefined();
    expect((await store.getDayExcluded('d10')).has(id3)).toBe(true);
  });

  it('20개 제한은 자막 번호 문장까지 세고, 자막에 번호 목록이 없으면 지금처럼 직접 넣은 문장만', async () => {
    const { db, repos } = createTestRepos();
    const many = Array.from({ length: 19 }, (_, i) => seg(i * 4, `${i + 1}. Example sentence number ${i + 1} is here.`));
    await seedVideo(db, 'd20', 20, 'dayTwenty01', many);
    await addKeySentence(repos, 'd20', { english: 'One more of my own sentence.', origin: 'manual' }, { day: true });
    await expect(addKeySentence(repos, 'd20', { english: 'This one is over the limit.', origin: 'manual' }, { day: true })).rejects.toThrow(/20개/);

    await seedVideo(db, 'd30', 30, 'dayThirty01', [seg(0, 'Hi guys, welcome back.'), seg(5, "Today's expression is could use.")]);
    const t = (await db.transcripts.get('tr-d30'))!;
    expect(subtitleCandidatesOf('d30', [], t)).toEqual([]);
  });
});

describe('Day 11: 저장된 영상 원문 문장이 있으면 그대로 (기준 화면 유지)', () => {
  it('예전 AI 번호 문장 1~5가 저장돼 있으면 자막 번호 문장을 더하지 않고, 요청·연결은 저장된 문장 그대로', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'd11', 11, 'dayEleven01', DAY11_TRANSCRIPT_SEGMENTS);
    const stored: KeySentence[] = NUMBERED.map((english, i) => ({
      id: `ks-ai-old-${i + 1}`, createdAt: T, updatedAt: T, videoId: 'd11', order: i + 1, english: english.replace('short walk', 'Short Walk'), korean: '뜻', expressionIds: [], situation: '', timestampSec: 105 + i * 4,
      status: 'not_started', correctCount: 0, wrongCount: 0, origin: 'ai_extracted', aiNumber: i + 1, contentRequestId: 'old',
    }));
    await db.keySentences.bulkAdd(stored);
    await seedChunks(db, 'd11');
    const transcript = (await db.transcripts.get('tr-d11'))!;
    expect(subtitleCandidatesOf('d11', stored, transcript)).toEqual([]);
    const { pc, sent } = setup(db);
    await pc.makeDay('d11');
    await pc.start();
    const body = sent.find((b) => b.task === 'daypack') as AiDayPackRequest;
    expect(body.sentences.map((s) => s.text)).toEqual(stored.map((s) => s.english));
    const after = await db.keySentences.where('videoId').equals('d11').toArray();
    expect(after).toHaveLength(5);
    for (const s of stored) expect(await db.keySentences.get(s.id)).toEqual(s);
    const d = (await db.dialogues.where('videoId').equals('d11').first())!;
    expect(new Set(d.lines.map((l) => l.sourceSentenceId).filter(Boolean))).toEqual(new Set(stored.map((s) => s.id)));
  });
});

describe('Day 2: 기존 자료(문장 2개)와 학습·복습 기록 보존', () => {
  it('자막 번호 문장 5개를 보여 주되 기존 자료는 다시 만들거나 덮어쓰지 않고, 기존 자료의 번호·연결도 그대로', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'd2', 2, 'dayTwoSub01', DAY11_TRANSCRIPT_SEGMENTS);
    await seedChunks(db, 'd2');
    // 사용자가 넣은 문장 2개 (그중 하나는 자막 번호 문장과 같은 글자) — 학습 기록 있음
    const user: KeySentence[] = [
      { id: 'u1', createdAt: T, updatedAt: T, videoId: 'd2', order: 1, english: NUMBERED[1], korean: '', expressionIds: [], situation: '', timestampSec: null, status: 'learning', correctCount: 3, wrongCount: 1, origin: 'transcript' },
      { id: 'u2', createdAt: T, updatedAt: T, videoId: 'd2', order: 2, english: 'I could use a hand with these boxes.', korean: '', expressionIds: [], situation: '', timestampSec: null, status: 'not_started', correctCount: 0, wrongCount: 0, origin: 'manual' },
    ];
    await db.keySentences.bulkAdd(user);
    await db.reviewStates.add({ id: 'sentence:u1', createdAt: T, updatedAt: T, itemType: 'sentence', itemId: 'u1' } as never);
    const dlg = {
      id: 'dlg-day-req2', createdAt: T, updatedAt: T, kind: 'original' as const, videoId: 'd2', sourceVideoIds: [], orderInVideo: 1, title: 'Day 2', situation: '', expressionIds: [], generatedBy: 'ai' as const, isFavorite: false,
      lines: [
        { speaker: 'A' as const, segments: [{ kind: 'connector' as const, text: NUMBERED[1] }], korean: '', sourceSentenceId: 'u1' },
        { speaker: 'B' as const, segments: [{ kind: 'connector' as const, text: 'I could use a hand with these boxes.' }], korean: '', sourceSentenceId: 'u2' },
      ],
    };
    await db.dialogues.add(dlg as never);
    const { pc, store } = setup(db);
    await store.putTask('dayuser:d2', { requestId: 'req2', body: { task: 'daypack', sentences: [{ number: 1, text: NUMBERED[1] }, { number: 2, text: 'I could use a hand with these boxes.' }] } as never, status: 'applied', startedAt: T, updatedAt: T, resultText: null, error: null });
    const snapshot = async () => ({
      ks: await db.keySentences.toArray(), dl: await db.dialogues.toArray(), li: await db.learningItems.toArray(), rv: await db.reviewStates.toArray(), meta: await db.appMeta.toArray(),
    });
    const before = await snapshot();

    // 화면: 자막 번호 문장 5개(저장 전) + 기존 자료는 요청 때 번호 그대로 사용자 문장 2개에 연결
    const transcript = (await db.transcripts.get('tr-d2'))!;
    const material = withSubtitleCandidates('d2', user, transcript);
    const record = dayUserRecordOf(await store.getTask('dayuser:d2'));
    const view = dayViewOf(material, await db.learningItems.where('videoId').equals('d2').toArray(), [dlg as never], record);
    expect(view.mode).toBe('user');
    expect([...view.numbering.entries()]).toEqual([['u1', 1], ['u2', 2]]);
    // 기존 저장 자료의 문장 수(2)와 새 Day 자료 재료 수(번호 문장 5 + 직접 넣은 문장 1 = 6)는 따로 — 서로 대체하지 않는다
    expect(view.savedSentenceCount).toBe(2);
    expect(includedDaySentences(material, new Set())).toHaveLength(6);
    expect(view.candidates.map((c) => c.english)).toEqual(NUMBERED);
    // 예전 AI 참고 목록에 자막 번호 문장을 넣지 않는다 · Chunk는 핵심 문장이 아니다
    expect(view.aiSentences).toEqual([]);
    expect(includedDaySentences(material, new Set()).some((s) => CHUNK_ONLY.test(s.english))).toBe(false);

    // 'Day 자료 만들기'는 이미 자료가 있어 동작하지 않고, 아무것도 바뀌지 않는다
    expect(await pc.makeDay('d2')).toBe(false);
    await pc.start();
    expect(await snapshot()).toEqual(before);
    // 빼기는 새로 만들 자료의 재료에만 영향: 뺀 문장 기록만 바뀌고, 기존 자료의 문장·대화문·기록과 화면 번호는 그대로
    expect(await store.setDayExcluded('d2', 'u1', true)).toBe('ok');
    const afterEx = await snapshot();
    expect({ ...afterEx, meta: afterEx.meta.filter((m) => m.key !== 'dayExclusions') }).toEqual({ ...before, meta: before.meta.filter((m) => m.key !== 'dayExclusions') });
    const view2 = dayViewOf(material, await db.learningItems.where('videoId').equals('d2').toArray(), [dlg as never], record, await store.getDayExcluded('d2'));
    expect([...view2.numbering.entries()]).toEqual([['u1', 1], ['u2', 2]]);
  });
});

describe('일반 영상은 그대로', () => {
  it('Day가 아닌 영상의 요청 재료에는 자막 번호 문장을 넣지 않는다 (buildDayUserRequest는 받은 문장만)', () => {
    const video = { id: 'g', title: '일반 영상', youtubeVideoId: 'generalVi01' } as never;
    const req = buildDayUserRequest(video, undefined, [], new Set());
    expect(req.sentences).toEqual([]);
  });
});

describe('기존 저장 자료 수와 새 Day 자료 재료 수 구분', () => {
  const sent = (id: string, english: string, extra: Partial<KeySentence> = {}): KeySentence => ({
    id, createdAt: T, updatedAt: T, videoId: 'v', order: 1, english, korean: '', expressionIds: [], situation: '', timestampSec: null, status: 'not_started', correctCount: 0, wrongCount: 0, origin: 'manual', ...extra,
  });
  it('자료가 없으면 null (화면은 지금 재료 수만), 요청 기록 없는 예전 자료는 자료가 실제로 연결한 문장 수', () => {
    const a = sent('a', NUMBERED[0], { origin: 'ai_extracted', aiNumber: 1 });
    const b = sent('b', NUMBERED[1], { origin: 'ai_extracted', aiNumber: 2 });
    const c = sent('c', 'One more of my own sentences here.');
    expect(dayViewOf([a, b, c], [], [], null).savedSentenceCount).toBeNull();
    const old = { id: 'dlg-day-old', createdAt: T, updatedAt: T, kind: 'original' as const, videoId: 'v', sourceVideoIds: [], orderInVideo: 1, title: '예전', situation: '', expressionIds: [], generatedBy: 'ai' as const, isFavorite: false, lines: [{ speaker: 'A', segments: [], korean: '', sourceSentenceId: 'a' }, { speaker: 'B', segments: [], korean: '', sourceSentenceId: 'a' }, { speaker: 'A', segments: [], korean: '', sourceSentenceId: 'gone' }] };
    const v = dayViewOf([a, b, c], [], [old as never], null);
    // 연결된 문장 a 1개 (같은 문장 두 줄은 한 번, 지워진 문장은 세지 않음) — 지금 재료 수(3)와 다름
    expect(v.savedSentenceCount).toBe(1);
    expect(includedDaySentences([a, b, c], new Set())).toHaveLength(3);
  });
});

describe('모호한 번호 목록·확인 필요 문장 처리 (자동으로 확정하지 않음)', () => {
  it('확인 필요 문장은 후보에 표시만 하고(저장 안 함), 모호한 목록은 후보를 만들지 않는다', async () => {
    const { materializeSubtitleCandidates } = await import('./daySeries');
    const tr = (segments: TranscriptSegment[]) => ({ segments, rawText: '', updatedAt: T });
    // [1] 지시문이 뒤따르는 끊긴 번호 문장: 합치지 않고 확인 필요
    const cands = subtitleCandidatesOf('v', [], tr([seg(0, '1. I could use a break'), seg(2, 'Now repeat after me.'), seg(4, '2. We could use a hand.'), seg(6, '3. They could use more time.')]));
    expect(cands.map((c) => [c.english, !!c.numberReview])).toEqual([['I could use a break', true], ['We could use a hand.', false], ['They could use more time.', false]]);
    // 저장할 때는 확인 필요 표시를 남기지 않음
    const saved = materializeSubtitleCandidates(cands, [], T);
    expect(saved.every((s) => !('numberReview' in s))).toBe(true);
    // [3]·[4] 모호한 목록(Chunk 목록만 / 문장 목록 둘)은 후보 0개 — 직접 고르기
    expect(subtitleCandidatesOf('v', [], tr([seg(0, '1. Could use'), seg(2, '2. Could really use'), seg(4, '3. Could seriously use')]))).toEqual([]);
    expect(subtitleCandidatesOf('v', [], tr([seg(0, '1. Thank you so much for watching.'), seg(2, '2. Please subscribe.'), ...NUMBERED.map((s, i) => seg(10 + i, `${i + 1}. ${s}`))]))).toEqual([]);
    // [5] 기존 fixture(Day 11 구조)는 그대로 5개, 확인 필요 없음
    const normal = subtitleCandidatesOf('v', [], tr(DAY11_TRANSCRIPT_SEGMENTS));
    expect(normal.map((c) => c.english)).toEqual(NUMBERED);
    expect(normal.some((c) => c.numberReview)).toBe(false);
  });
});

describe('확인 필요 문장: 기본 제외 → 사용자가 확인하면 포함', () => {
  const REVIEW_SUBS = [seg(0, "Today's expression is could use."), seg(3, '1. I could use a break'), seg(5, 'Now repeat after me.'), seg(7, '2. We could use a hand.'), seg(9, '3. They could use more time.')];
  const BREAK = 'I could use a break';

  it('기본: 확인 필요 문장은 재료·개수·요청에서 빠지고, 화면 후보에는 원문과 함께 남는다', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'r1', 41, 'dayRevw0001', REVIEW_SUBS);
    const tr = (await db.transcripts.get('tr-r1'))!;
    const material = withSubtitleCandidates('r1', [], tr);
    // 후보(원문·Chunk 탭)에는 그대로 보인다 — 원문 전체, 확인 필요 표시
    expect(originalCandidatesOf(material).map((c) => [c.english, !!c.numberReview])).toEqual([[BREAK, true], ['We could use a hand.', false], ['They could use more time.', false]]);
    // 재료에서는 빠진다
    expect(includedDaySentences(material, new Set()).map((s) => s.english)).toEqual(['We could use a hand.', 'They could use more time.']);
    const { pc, sent, store } = setup(db);
    await pc.makeDay('r1');
    await pc.start();
    const body = sent.find((b) => b.task === 'daypack') as AiDayPackRequest;
    expect(body.sentences.map((s) => s.text)).toEqual(['We could use a hand.', 'They could use more time.']);
    expect(body.sentences.some((s) => s.text.includes('could use a break'))).toBe(false);
    // 확인하지 않은 문장은 저장하지도 않는다 · 뺀 문장 기록은 그대로(비어 있음)
    expect((await db.keySentences.where('videoId').equals('r1').toArray()).some((s) => s.english === BREAK)).toBe(false);
    expect((await store.getDayExcluded('r1')).size).toBe(0);
  });

  it('사용자가 확인하고 넣으면 재료·요청에 원문 그대로 들어가고, 저장된 문장도 축약·변형 없이 (확인 표시는 저장 안 함)', async () => {
    const { db } = createTestRepos();
    await seedVideo(db, 'r2', 42, 'dayRevw0002', REVIEW_SUBS);
    const { pc, sent, store } = setup(db);
    const id = numberedSentenceId('r2', 1, BREAK);
    const exclBefore = await db.appMeta.get('dayExclusions');
    expect(await pc.setDayReviewConfirmed('r2', id, true)).toBe('ok');
    // 문장 레코드는 만들지 않고 확인 기록만 · 뺀 문장 기록은 그대로
    expect(await db.keySentences.count()).toBe(0);
    expect(await db.appMeta.get('dayExclusions')).toEqual(exclBefore);
    expect([...(await store.getDayReviewConfirmed('r2'))]).toEqual([id]);
    const tr = (await db.transcripts.get('tr-r2'))!;
    const material = withSubtitleCandidates('r2', [], tr, await store.getDayReviewConfirmed('r2'));
    expect(includedDaySentences(material, new Set()).map((s) => s.english)).toEqual([BREAK, 'We could use a hand.', 'They could use more time.']);
    expect(material.find((s) => s.id === id)).toMatchObject({ numberReviewConfirmed: true });
    await pc.makeDay('r2');
    await pc.start();
    const body = sent.find((b) => b.task === 'daypack') as AiDayPackRequest;
    expect(body.sentences.map((s) => s.text)).toEqual([BREAK, 'We could use a hand.', 'They could use more time.']);
    const savedRow = (await db.keySentences.get(id))!;
    expect(savedRow.english).toBe(BREAK);
    expect('numberReview' in savedRow || 'numberReviewConfirmed' in savedRow).toBe(false);
    const d = (await db.dialogues.where('videoId').equals('r2').first())!;
    const line = d.lines.find((l) => l.sourceSentenceId === id)!;
    expect(containsVerbatim(lineText(line), BREAK)).toBe(true);
  });

  it('확인 취소하면 다시 제외 · 확인 필요가 아닌 문장이나 자료가 있는 영상은 바꾸지 않음 · 20개 제한은 확인한 문장만 셈', async () => {
    const { db, repos } = createTestRepos();
    await seedVideo(db, 'r3', 43, 'dayRevw0003', REVIEW_SUBS);
    const { pc, store } = setup(db);
    const id = numberedSentenceId('r3', 1, BREAK);
    expect(await pc.setDayReviewConfirmed('r3', id, true)).toBe('ok');
    expect(await pc.setDayReviewConfirmed('r3', id, false)).toBe('ok');
    expect((await store.getDayReviewConfirmed('r3')).size).toBe(0);
    expect(await store.setDayReviewConfirmed('r3', numberedSentenceId('r3', 2, 'We could use a hand.'), true)).toBe('not_user_sentence');
    expect(await store.setDayReviewConfirmed('r3', 'ks-num-nothing', true)).toBe('not_found');
    // 20개 제한: 확인 전 문장은 세지 않음 (번호 문장 2 + 직접 18 = 20) → 확인하면 21이 되므로 더 넣을 수 없음
    for (let i = 0; i < 17; i++) await addKeySentence(repos, 'r3', { english: `My own sentence number ${i + 1}.`, origin: 'manual' }, { day: true });
    await addKeySentence(repos, 'r3', { english: 'My own sentence number 18.', origin: 'manual' }, { day: true });
    await store.setDayReviewConfirmed('r3', id, true);
    await expect(addKeySentence(repos, 'r3', { english: 'One more sentence here.', origin: 'manual' }, { day: true })).rejects.toThrow(/20개/);
    // Day 자료가 이미 있어도 확인·취소는 된다 (새로 만들 자료의 재료에만 영향) — 대화문은 그대로
    const dlg = { id: 'dlg-day-x', createdAt: T, updatedAt: T, kind: 'original', videoId: 'r3', sourceVideoIds: [], orderInVideo: 1, title: 'x', situation: '', lines: [], expressionIds: [], generatedBy: 'ai', isFavorite: false };
    await db.dialogues.add(dlg as never);
    expect(await store.setDayReviewConfirmed('r3', id, false)).toBe('ok');
    expect(await db.dialogues.get('dlg-day-x')).toEqual(dlg);
  });
});
