import { afterEach, describe, expect, it } from 'vitest';
import type { AiClient, AiTransportResult } from '@/services/integrations/aiClient';
import type { Dialogue, DialogueLine } from '@/types/models';
import { handleAiExtract, type AiCaps } from '../../../server/ai/extractHandler';
import { memoryLedgerStore } from '../../../server/ai/ledger';
import { createMockGemini } from '../../../server/ai/mockGemini';
import { StudyDatabase } from '@/db/database';
import { QaDatabase } from '@/services/qa/qaDb';
import { createQaStore } from '@/services/qa/qaService';
import { BOOKMARK_EXAMPLES_KEY, createBookmarkStore, type BookmarkItem } from '@/repositories/bookmarkStore';
import { SYNCED_META_KEYS } from '@/services/sync/engine';
import { mergeRecords } from '@/services/sync/merge';
import type { PracticeQuestion } from '@/services/mistakes/practice';
import { checkMySentence, fetchMissingExamples, missingExamples, parseExamples } from './bookmarkCoach';
import { buildMixedSet, MIXED_MAX, MIXED_MIN, modeOfDay, OUTPUT_MODES, roleplayScene } from './outputModes';

const T = '2026-12-08T10:00:00.000Z';
let seq = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
const dbs: { delete(): Promise<void> }[] = [];
afterEach(async () => {
  for (const d of dbs.splice(0)) await d.delete();
});

const bm = (i: number, over: Partial<BookmarkItem> = {}): BookmarkItem => ({
  id: `bm|phrase ${i}`, text: `phrase ${i}`, contextEn: `I said phrase ${i}.`, contextKo: `뜻 ${i}`, start: 7, dialogueId: 'd1', dialogueTitle: 'T', lineIds: ['l2'], level: 1,
  review: { id: `r${i}`, itemType: 'sentence', itemId: `bm|phrase ${i}`, intervalIndex: 0, nextReviewAt: T, lastReviewedAt: null, reviewCount: 0, lapses: 0, history: [] } as never,
  removedAt: null, createdAt: `2026-12-0${(i % 7) + 1}T00:00:00.000Z`, updatedAt: T, ...over,
});

describe('오늘의 복습 방식', () => {
  it('같은 날엔 같은 방식, 3일마다 세 방식이 한 번씩', () => {
    const day = (n: number) => new Date(2026, 11, n, 9);
    expect(modeOfDay(day(8))).toBe(modeOfDay(new Date(2026, 11, 8, 23, 59)));
    // 날짜 번호(UTC 기준 일수)가 3의 배수인 날부터 3일씩 묶음
    const start = [...Array(3).keys()].map((k) => day(1 + k)).find((d) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000) % 3 === 0)!;
    for (let b = 0; b < 8; b++) {
      const modes = [0, 1, 2].map((k) => modeOfDay(new Date(start.getFullYear(), start.getMonth(), start.getDate() + b * 3 + k, 12)));
      expect(new Set(modes).size).toBe(3);
    }
    const seen = new Set(Array.from({ length: 30 }, (_, i) => modeOfDay(day(i + 1))));
    expect([...seen].sort()).toEqual([...OUTPUT_MODES].sort());
  });
});

const L = (i: number, speaker: 'A' | 'B', en: string): DialogueLine => ({ id: `l${i}`, order: i, speaker, korean: `한 ${i}`, segments: [{ kind: 'connector', text: en }] }) as DialogueLine;
const dlg = { id: 'd1', title: 'Coffee', lines: [L(1, 'A', 'You look tired.'), L(2, 'B', 'I could really use a coffee.'), L(3, 'B', 'Long day.'), L(4, 'A', 'Let me get you one.')] } as Dialogue;

describe('역할극 장면', () => {
  it('앞의 상대 대사 → 내 대사 → (내 줄들 다음) 상대의 대답', () => {
    const s = roleplayScene(dlg, { lineIds: ['l2'] })!;
    expect([s.partner?.id, s.mine.id, s.reply?.id, s.title]).toEqual(['l1', 'l2', 'l4', 'Coffee']);
    expect(roleplayScene(dlg, { lineIds: ['l3'] })!.partner?.id).toBe('l1');
    expect(roleplayScene(dlg, { lineIds: ['l1'] })).toMatchObject({ partner: null, reply: { id: 'l2' } });
    expect(roleplayScene(dlg, { lineIds: ['zz'] })).toBeNull();
    expect(roleplayScene(undefined, { lineIds: ['l2'] })).toBeNull();
    expect(roleplayScene(dlg, { lineIds: [] })).toBeNull();
  });
});

const q = (n: string): PracticeQuestion => ({ id: n, promptKo: n, answerEn: `answer ${n}`, target: { kind: 'chunk', text: n, meaningKo: '', parts: [n] }, mistakeId: null, source: 'example', input: {} as never });

describe('섞어 풀기 묶음', () => {
  it('북마크 ≤5 + 틀린 표현 ≤3 + 핵심 표현으로 8문제, 모자라면 5문제 이상, 최대 10, 같은 날엔 같은 순서', () => {
    const date = new Date(2026, 11, 8);
    const many = buildMixedSet({ dueBookmarks: [1, 2, 3].map((i) => bm(i)), mistakeQs: ['m1', 'm2', 'm3', 'm4'].map(q), chunkQs: ['c1', 'c2', 'c3', 'c4'].map(q), date });
    expect(many).toHaveLength(8);
    expect(many.filter((x) => x.kind === 'bookmark')).toHaveLength(3);
    expect(many.filter((x) => x.kind === 'practice' && x.from === 'mistake')).toHaveLength(3);
    expect(many.filter((x) => x.kind === 'practice' && x.from === 'chunk')).toHaveLength(2);
    expect(buildMixedSet({ dueBookmarks: [1, 2, 3].map((i) => bm(i)), mistakeQs: ['m1', 'm2', 'm3', 'm4'].map(q), chunkQs: ['c1', 'c2', 'c3', 'c4'].map(q), date })).toEqual(many);
    // 북마크가 많으면 10문제까지
    const lots = buildMixedSet({ dueBookmarks: Array.from({ length: 12 }, (_, i) => bm(i)), mistakeQs: ['m1'].map(q), chunkQs: ['c1', 'c2', 'c3'].map(q), date });
    expect(lots).toHaveLength(MIXED_MAX);
    // 틀린 표현이 부족하면 다른 것으로 채워 최소 5
    const few = buildMixedSet({ dueBookmarks: [], mistakeQs: [], chunkQs: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].map(q), date });
    expect(few.length).toBeGreaterThanOrEqual(MIXED_MIN);
    expect(buildMixedSet({ dueBookmarks: [bm(1)], mistakeQs: [], chunkQs: [], date })).toHaveLength(1);
  });
});

function server(caps: AiCaps = { dailyVideoSec: 6 * 3600, dailyRequests: 20, maxVideoSec: 1800 }) {
  const gemini = createMockGemini();
  const ledger = memoryLedgerStore();
  const sent: Record<string, unknown>[] = [];
  const client: AiClient = {
    async extract(key, body): Promise<AiTransportResult> {
      sent.push(body as never);
      const r = await handleAiExtract({ idempotencyKey: key, body }, { store: ledger, gemini, caps, now: () => Date.parse(T) });
      return { kind: 'response', httpStatus: r.status, body: r.body };
    },
  };
  return { client, gemini, sent, ledger };
}

async function setup(caps?: AiCaps) {
  const db = new StudyDatabase(`coach-${++seq}`);
  await db.open();
  const qa = new QaDatabase(`coach-qa-${++seq}`);
  dbs.push(db, qa);
  const s = server(caps);
  const bookmarks = createBookmarkStore(db, () => new Date(T));
  const deps = { store: createQaStore(qa), client: s.client, now: () => new Date(T), newId: uuid, sleep: async () => {}, pollMs: 1, bookmarks };
  return { db, s, bookmarks, deps };
}

describe('상황 예문 (Gemini)', () => {
  it('예문 없는 북마크를 한 번에 요청 → 2개씩 저장, 다시 눌러도 새 요청 없음 · 복습 기록은 그대로', async () => {
    const { db, s, bookmarks, deps } = await setup();
    for (const t of ['could really use a coffee', 'call it a day']) await bookmarks.add({ text: t, contextEn: `I ${t}.`, contextKo: '뜻', start: 2, dialogueId: 'd1', dialogueTitle: 'T', lineIds: ['l1'] });
    const before = JSON.stringify((await db.appMeta.get('reviewBookmarks'))?.value);
    const r = await fetchMissingExamples(deps);
    expect(r).toEqual({ ok: true, count: 2 });
    expect(s.gemini.createCalls).toEqual(['bmexamples']);
    expect(s.sent[0]).toMatchObject({ task: 'bmexamples', origin: 'user' });
    const ex = await bookmarks.examples();
    expect(Object.values(ex).map((x) => x.length)).toEqual([2, 2]);
    expect(JSON.stringify((await db.appMeta.get('reviewBookmarks'))?.value)).toBe(before);
    expect(await fetchMissingExamples(deps)).toEqual({ ok: true, count: 0 });
    expect(s.gemini.createCalls).toHaveLength(1);
  });

  it('서버 하루 상한이면 멈추고 알린다 (예문 저장 없음)', async () => {
    const { s, bookmarks, deps } = await setup({ dailyVideoSec: 3600, dailyRequests: 0, maxVideoSec: 1800 });
    await bookmarks.add({ text: 'call it a day', contextEn: 'Let us call it a day.', contextKo: '뜻', start: 7, dialogueId: null, dialogueTitle: '', lineIds: [] });
    const r = await fetchMissingExamples(deps);
    expect(r).toMatchObject({ ok: false, code: 'daily_cap' });
    expect(s.gemini.createCalls).toEqual([]);
    expect(await bookmarks.examples()).toEqual({});
  });

  it('결과 검사: 보낸 문장만, 영어·뜻 있는 것만, 최대 2개, 원래 문장과 같은 예문 제외', () => {
    const a = bm(1);
    const text = JSON.stringify({ items: [
      { ref: a.id, examples: [{ situationKo: 's', en: a.contextEn, ko: 'x' }, { situationKo: 's', en: 'One here.', ko: '하나' }, { situationKo: '', en: 'Two here.', ko: '둘' }, { situationKo: '', en: 'Three.', ko: '셋' }] },
      { ref: 'bm|unknown', examples: [{ situationKo: '', en: 'Nope.', ko: '아니' }] },
    ] });
    expect(parseExamples(text, [a])).toEqual({ [a.id]: [{ situationKo: 's', en: 'One here.', ko: '하나' }, { situationKo: '', en: 'Two here.', ko: '둘' }] });
    expect(parseExamples('not json', [a])).toEqual({});
    expect(missingExamples([bm(1), bm(2)], { [bm(1).id]: [{ situationKo: '', en: 'x', ko: 'y' }] }).map((x) => x.id)).toEqual([bm(2).id]);
  });

  it('예문도 동기화 대상 (항목별 합치기)', () => {
    expect(SYNCED_META_KEYS.has(BOOKMARK_EXAMPLES_KEY)).toBe(true);
    const box = (items: Record<string, { updatedAt: string }>) => ({ key: BOOKMARK_EXAMPLES_KEY, value: { version: 1, items } });
    expect(mergeRecords('appMeta', box({ a: { updatedAt: T } }), box({ b: { updatedAt: T } }))).toEqual(box({ a: { updatedAt: T }, b: { updatedAt: T } }));
  });
});

describe('내 문장 봐 주기 · 내 문장 평가', () => {
  it('누를 때 1회, 같은 문장은 다시 요청하지 않음', async () => {
    const { s, bookmarks, deps } = await setup();
    const { id } = await bookmarks.add({ text: 'could really use', contextEn: 'I could really use a coffee.', contextKo: '뜻', start: 2, dialogueId: null, dialogueTitle: '', lineIds: [] });
    const item = (await bookmarks.get(id))!;
    const r = await checkMySentence(deps, item, 'i could really use a nap');
    expect(r).toMatchObject({ ok: true, feedback: { natural: false, corrected: 'I could really use a nap' } });
    const again = await checkMySentence(deps, item, 'i could really use a nap');
    expect(again.ok).toBe(true);
    expect(s.gemini.createCalls).toEqual(['sentcheck']);
  });

  it('내 문장 만들기 평가는 단계를 바꾸지 않고 복습 간격만', async () => {
    const { bookmarks } = await setup();
    const { id } = await bookmarks.add({ text: 'call it a day', contextEn: 'call it a day', contextKo: '', start: 0, dialogueId: null, dialogueTitle: '', lineIds: [] });
    const it1 = await bookmarks.rate(id, 'easy', { keepLevel: true });
    expect(it1).toMatchObject({ level: 1, review: { reviewCount: 1, nextReviewAt: '2026-12-09T10:00:00.000Z' } });
    expect((await bookmarks.rate(id, 'easy'))?.level).toBe(2);
  });
});
