import { afterEach, describe, expect, it } from 'vitest';
import { StudyDatabase } from '@/db/database';
import { createMistakeStore, mistakeIdOf, type MistakeInput, type MistakeItem } from '@/repositories/mistakeStore';
import type { Dialogue, LearningItem } from '@/types/models';
import { buildBoxPractice, buildDialoguePractice, checkAnswer, lineTargets, targetAt, toMistakeInput, wholeLineTarget } from './practice';

let n = 0;
const dbs: StudyDatabase[] = [];
async function open() {
  const db = new StudyDatabase(`mistake-test-${++n}`);
  await db.open();
  dbs.push(db);
  return db;
}
afterEach(async () => {
  for (const d of dbs.splice(0)) await d.delete();
});

/** 핵심 Chunk 2개(“could use”, “ran out of”) + ✨ 표현 1개(“no wonder”)가 있는 대화문 */
const dialogue: Dialogue = {
  id: 'd1', kind: 'combined', videoId: null, sourceVideoIds: [], orderInVideo: 1, title: 'Coffee break', situation: '', expressionIds: [], generatedBy: 'ai', isFavorite: false,
  createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
  lines: [
    { id: 'l1', order: 1, speaker: 'A', korean: '커피 한 잔이 정말 필요해.', segments: [{ kind: 'connector', text: 'I' }, { kind: 'key', text: 'could really use', learningItemId: 'li1' }, { kind: 'connector', text: 'a coffee.' }] },
    { id: 'l2', order: 2, speaker: 'B', korean: '우리 커피 다 떨어졌어. 그러니 피곤하지.', segments: [{ kind: 'connector', text: 'We' }, { kind: 'key', text: 'ran out of', learningItemId: 'li2' }, { kind: 'connector', text: 'coffee. No wonder you are tired.' }] },
  ],
  chunkUsages: [
    { learningItemId: 'li1', kind: 'core', expressionId: 'e1', text: 'could use', usedAs: 'could really use', dayNumber: 3, videoId: null, meaningInContext: '~이 필요하다', nuance: '', whyUsed: '', example: { en: 'I could use some help with this.', ko: '이거 좀 도와주면 좋겠어.' } },
    { learningItemId: 'li2', kind: 'core', expressionId: 'e2', text: 'run out of', usedAs: 'ran out of', dayNumber: 4, videoId: null, meaningInContext: '~이 다 떨어지다', nuance: '', whyUsed: '', example: { en: 'We ran out of milk again.', ko: '우리 우유가 또 떨어졌어.' } },
  ],
  phrases: [{ id: 'p1', source: 'dialogue', base: 'no wonder', category: 'reaction', meaningKo: '그러니 ~하지', nuance: '', usage: '', swapExamples: [{ en: 'No wonder he is late.', ko: '그러니 그가 늦지.' }], occurrences: [{ lineId: 'l2', usedAs: 'No wonder', start: 24, end: 33 }] }],
};
const learningItems = [
  { id: 'li1', chunk: { meaningInSentence: '', nuance: '', usage: '', comparison: '', parts: ['could', 'use'], examples: [{ en: 'You look like you could use a nap.', ko: '너 낮잠이 필요해 보여.' }] } },
  { id: 'li2', chunk: { meaningInSentence: '', nuance: '', usage: '', comparison: '', parts: ['out of'], examples: [{ en: 'The printer ran out of paper.', ko: '프린터 종이가 다 떨어졌어.' }] } },
] as unknown as LearningItem[];

describe('틀린 표현 보관함', () => {
  const input = (text: string, kind: MistakeInput['kind'] = 'chunk'): MistakeInput => ({ kind, text, usedAs: text, meaningKo: '', sentenceEn: 's', sentenceKo: 'ㅅ', dialogueId: 'd1', dialogueTitle: 'T', lineId: 'l1', learningItemId: null });

  it('같은 표현을 다시 틀리면 횟수만 늘고, 되돌리기·다 외웠어요·지우기가 동작한다', async () => {
    const db = await open();
    const store = createMistakeStore(db);
    const a = await store.addWrong(input('Could Use'), { step: 2 });
    expect(a.previous).toBeNull();
    const b = await store.addWrong(input('could use'), { step: 4 });
    expect(b.id).toBe(a.id);
    let [it] = await store.list();
    expect(it).toMatchObject({ wrongCount: 2, steps: [2, 4], fromComposition: false });
    // 방금 표시 취소 → 이전 값으로
    await store.revert(b.id, b.previous);
    [it] = await store.list();
    expect(it.wrongCount).toBe(1);
    await store.recordRight(a.id);
    await store.recordRight(a.id);
    expect((await store.get(a.id))?.rightStreak).toBe(2);
    await store.addWrong(input('could use'), { composition: true }); // 다시 틀리면 연속 정답 0
    expect(await store.get(a.id)).toMatchObject({ rightStreak: 0, fromComposition: true, wrongCount: 2 });
    await store.setResolved(a.id, true);
    expect((await store.get(a.id))?.resolvedAt).toBeTruthy();
    await store.remove(a.id);
    expect(await store.list()).toEqual([]);
    // 지운 표시는 남는다 (동기화로 되살아나지 않게)
    const raw = (await db.appMeta.get('mistakeBox'))?.value as { items: Record<string, MistakeItem> };
    expect(raw.items[a.id].removedAt).toBeTruthy();
    // 처음 담은 것을 되돌리면 지움 표시
    const c = await store.addWrong(input('ran out of'), { step: 3 });
    await store.revert(c.id, c.previous);
    expect(await store.list()).toEqual([]);
  });

  it('다른 데이터는 건드리지 않는다 (appMeta mistakeBox 한 레코드만)', async () => {
    const db = await open();
    await db.appMeta.put({ key: 'studyQueue', value: { keep: true } });
    await createMistakeStore(db).addWrong(input('x'), { step: 2 });
    expect((await db.appMeta.toArray()).map((m) => m.key).sort()).toEqual(['mistakeBox', 'studyQueue']);
    expect((await db.appMeta.get('studyQueue'))?.value).toEqual({ keep: true });
  });
});

describe('틀림 표시 단위', () => {
  it('Chunk 안 단어를 누르면 Chunk 전체, 밖이면 단어 하나, 줄 전체도 가능', () => {
    const l1 = dialogue.lines[0];
    const targets = lineTargets(dialogue, l1);
    const en = 'I could really use a coffee.';
    const really = en.indexOf('really');
    expect(targetAt(targets, en, really, really + 6)).toMatchObject({ kind: 'chunk', text: 'could use', usedAs: 'could really use', meaningKo: '~이 필요하다', learningItemId: 'li1' });
    expect(targetAt(targets, en, en.indexOf('coffee'), en.indexOf('coffee') + 6)).toMatchObject({ kind: 'word', text: 'coffee' });
    expect(toMistakeInput(dialogue, l1, wholeLineTarget(l1))).toMatchObject({ kind: 'line', text: en, sentenceKo: '커피 한 잔이 정말 필요해.' });
  });
});

describe('실전 영작 5문제', () => {
  const ctx = { dialogues: [dialogue], learningItems };
  const mistake = (text: string, wrongCount: number, extra: Partial<MistakeItem> = {}): MistakeItem => ({
    id: mistakeIdOf('d1', 'chunk', text), kind: 'chunk', text, usedAs: text, meaningKo: '', sentenceEn: '', sentenceKo: '', dialogueId: 'd1', dialogueTitle: 'Coffee break', lineId: 'l2', learningItemId: 'li2',
    steps: [3], fromComposition: false, wrongCount, rightStreak: 0, lastWrongAt: '2026-12-02T00:00:00.000Z', lastPracticedAt: null, resolvedAt: null, removedAt: null, createdAt: '', updatedAt: '', ...extra,
  });

  it('틀린 표현이 첫 문제로, 새 상황 예문을 먼저 쓰고, 5문제를 채운다 (같은 문장 중복 없음)', () => {
    const qs = buildDialoguePractice(dialogue, ctx, [mistake('run out of', 2)]);
    expect(qs).toHaveLength(5);
    expect(qs[0]).toMatchObject({ target: { text: 'run out of' }, mistakeId: mistakeIdOf('d1', 'chunk', 'run out of'), source: 'example', promptKo: '우리 우유가 또 떨어졌어.' });
    expect(new Set(qs.map((q) => q.answerEn)).size).toBe(5);
    // 틀린 표현이 다른 표현보다 많이 나온다
    expect(qs.filter((q) => q.target.text === 'run out of').length).toBeGreaterThanOrEqual(qs.filter((q) => q.target.text === 'could use').length);
  });

  it('다 외운 표현은 앞에 두지 않고, 이미 낸 문제는 다음 회차에서 뒤로 보낸다', () => {
    const first = buildDialoguePractice(dialogue, ctx, [mistake('run out of', 2, { resolvedAt: 'x' })]);
    expect(first[0].target.text).toBe('could use');
    const second = buildDialoguePractice(dialogue, ctx, [], 5, new Set(first.map((q) => q.id)));
    expect(second[0].id).not.toBe(first[0].id);
  });

  it('보관함 복습: 연속 정답이 적고 많이 틀린 순, 문제를 만들 대화문이 없으면 뺀다', () => {
    const qs = buildBoxPractice([mistake('could use', 1, { rightStreak: 1, learningItemId: 'li1', lineId: 'l1' }), mistake('run out of', 3), mistake('gone', 5, { dialogueId: 'missing' })], ctx);
    expect(qs[0].target.text).toBe('run out of');
    expect(qs.every((q) => q.input.dialogueId === 'd1')).toBe(true);
    expect(buildBoxPractice([], ctx)).toEqual([]);
  });

  it('답 확인: 표현 사용 여부(사이 단어 허용)와 모범 답 일치율', () => {
    const [q] = buildDialoguePractice(dialogue, ctx, []);
    expect(q.answerEn).toBe('I could use some help with this.');
    expect(checkAnswer(q, 'I could really use some help.')).toMatchObject({ usedTarget: true });
    expect(checkAnswer(q, 'I need some help.').usedTarget).toBe(false);
    expect(checkAnswer(q, '').usedTarget).toBeNull();
    expect(checkAnswer(q, 'I could use some help with this.').overlap).toBe(1);
    expect(checkAnswer(q, 'x').answerSpans.length).toBe(2);
  });
});
