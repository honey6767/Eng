import { describe, expect, it } from 'vitest';
import { applySpeak } from '@/services/speak/speak';
import { dueRecall, nextRecallDate, recallKey, studyStreak } from './recall';

const now = new Date(2026, 11, 28, 10);
const at = (d: number) => new Date(2026, 11, d, 9).toISOString();
const chunk = (id: string, created: number, ko = '뜻') => ({ id, en: `sentence ${id}`, ko, removedAt: null, createdAt: at(created) });

describe('🗣 내 문장 누적 복습', () => {
  it('오늘 저장한 것은 내일부터 · 뜻 없는 것·지운 것은 빼고 · 밀린 것 먼저, 새 것은 먼저 저장한 순', () => {
    const card = (id: string) => ({ key: recallKey(id), chunk: id, chunkKo: '', promptKo: '', answerEn: '' });
    const stats = {
      [recallKey('due-old')]: { ...applySpeak(undefined, card('due-old'), 'fast', new Date(2026, 11, 20)) }, // 12/21 기한
      [recallKey('due-new')]: { ...applySpeak(undefined, card('due-new'), 'slow', new Date(2026, 11, 26)) }, // 12/27 기한
      [recallKey('later')]: { ...applySpeak(undefined, card('later'), 'fast', new Date(2026, 11, 28, 8)) }, // 12/29
    };
    const chunks = [chunk('today', 28), chunk('b', 26), chunk('a', 25), chunk('noko', 20, ''), { ...chunk('gone', 20), removedAt: at(21) }, chunk('due-new', 10), chunk('due-old', 10), chunk('later', 10)];
    expect(dueRecall(chunks, stats, now).map((c) => c.chunkId)).toEqual(['due-old', 'due-new', 'a', 'b']);
    expect(dueRecall(chunks, stats, now).find((c) => c.chunkId === 'a')?.isNew).toBe(true);
    expect(nextRecallDate(chunks, stats, now)).toBe('2026-12-29');
  });
  it('바로 나왔어요 → 1·3·7·14·30일 · 좀 헷갈렸어요 → 내일 (단계 그대로)', () => {
    const c = { key: 'rv|x', chunk: 'x', chunkKo: '', promptKo: '', answerEn: '' };
    let s = applySpeak(undefined, c, 'fast', now);
    const days = [] as number[];
    for (let i = 0; i < 5; i++) {
      days.push(Math.round((new Date(s.nextAt).getTime() - now.getTime()) / 864e5));
      s = applySpeak(s, c, 'fast', now);
    }
    expect(days).toEqual([1, 3, 7, 14, 30]);
    const slow = applySpeak({ ...s, level: 3 }, c, 'slow', now);
    expect(slow.level).toBe(3);
    expect(Math.round((new Date(slow.nextAt).getTime() - now.getTime()) / 864e5)).toBe(1);
  });
  it('연속 공부 일수 — 오늘부터(오늘 안 했으면 어제부터) 끊기지 않은 날', () => {
    expect(studyStreak(['2026-12-28', '2026-12-27', '2026-12-26', '2026-12-24'], now)).toBe(3);
    expect(studyStreak(['2026-12-27', '2026-12-26'], now)).toBe(2);
    expect(studyStreak(['2026-12-25'], now)).toBe(0);
  });
});
