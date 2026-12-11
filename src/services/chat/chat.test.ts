import { describe, expect, it } from 'vitest';
import type { ReviewItem } from '@/repositories/reviewItemStore';
import type { ChatMessage, ChatSession } from '@/repositories/chatStore';
import type { Dialogue, StudyLog } from '@/types/models';
import { createReviewState } from '@/services/scheduler';
import { appendTurn, buildChatRequest, CHAT_OPENERS, isFinished, localReply, openerFor, parseChatReply, rewardOf, todayChunks, totals, usedIn } from './chat';

const NOW = new Date('2026-12-11T10:00:00');
const item = (id: string, p: Partial<ReviewItem> = {}): ReviewItem => ({
  id: `ri|${id}`, sentence: `Sentence ${id} here.`, meaning: `뜻 ${id}`, coreChunk: '', chunks: [], focus: '', sourceDay: 1, dialogueId: 'd1', dialogueTitle: 'D', lineIds: ['l1'],
  wrongCount: 0, isBookmarked: true, masteryLevel: 0, nextReviewDate: '2026-12-20T00:00:00.000Z', review: createReviewState('sentence', id), sources: { bookmarkIds: [], mistakeIds: [] },
  lastWrongAt: null, masteredAt: null, removedAt: null, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z', ...p,
});
const log = (p: Partial<StudyLog>): StudyLog => ({ id: Math.random().toString(36), timestamp: '2026-12-11T09:00:00.000Z', date: '2026-12-11', activity: 'sentence_review', itemType: 'sentence', itemId: '', isReview: true, ...p }) as StudyLog;

describe('오늘의 표현', () => {
  it('오늘 복습한 문장 → 오늘 외운 대화문 → 복습할 차례 → 최근 저장 순 · 같은 표현은 한 번 · 최대 5개', () => {
    const items = [
      item('a', { coreChunk: 'could use' }),
      item('b', { coreChunk: 'Could use' }),
      item('c', { coreChunk: 'no big deal', nextReviewDate: '2026-12-10T00:00:00.000Z', wrongCount: 3 }),
      item('d', { sentence: 'How about pizza tonight?', createdAt: '2026-12-09T00:00:00.000Z' }),
      item('e', { coreChunk: 'hang out', createdAt: '2026-12-08T00:00:00.000Z' }),
      item('f', { coreChunk: 'old one', createdAt: '2026-11-01T00:00:00.000Z' }),
      item('x', { coreChunk: 'removed', removedAt: 'z' }),
    ];
    const dialogues = [{ id: 'dl', chunkUsages: [{ text: 'run out of', kind: 'core' }, { text: 'extra bit', kind: 'extra' }, { text: 'go grab' }] }] as unknown as Dialogue[];
    const logs = [log({ itemId: 'ri|a' }), log({ itemId: 'ri|b' }), log({ activity: 'dialogue_step', itemType: 'dialogue', itemId: 'dl' }), log({ itemId: 'ri|x' })];
    const out = todayChunks({ items, logs, dialogues }, NOW);
    expect(out).toEqual([
      { text: 'could use', source: 'today_review' },
      { text: 'run out of', source: 'today_dialogue' },
      { text: 'go grab', source: 'today_dialogue' },
      { text: 'no big deal', source: 'due' },
      { text: 'How about', source: 'recent' },
    ]);
  });

  it('아무것도 없으면 빈 목록', () => {
    expect(todayChunks({ items: [], logs: [], dialogues: [] }, NOW)).toEqual([]);
  });
});

describe('수다 요청·대답', () => {
  const s: ChatSession = { id: 's1', date: '2026-12-11', chunks: ['could use', 'run out of'], messages: [{ id: 'm0', role: 'friend', text: 'Hi!', at: '' }], used: [], maxTurns: 3, finishedAt: null, createdAt: '', updatedAt: '' };

  it('요청: 지금까지 대화 · 이번 차례(1부터) · 앞뒤 공백 제거', () => {
    expect(buildChatRequest(s, '  I could use coffee. ')).toEqual({ task: 'chat', chunks: ['could use', 'run out of'], history: [{ role: 'friend', text: 'Hi!' }], message: 'I could use coffee.', turn: 1, maxTurns: 3, promptVersion: 'ch1' });
  });

  it('대답 검사: 쓴 표현은 배지 목록 것만 + 앱이 확인한 것 · 고친 문장이 같으면 비움 · 영어 대답 없으면 null', () => {
    const r = parseChatReply(JSON.stringify({ reply_en: 'Nice!', reply_ko: '좋아!', used_chunks: ['Could use', 'made up'], natural: 'great', corrected: 'I could use coffee. We ran out of milk!', tip_ko: '좋아요' }), s.chunks, 'I could use coffee. We ran out of milk.');
    expect(r).toEqual({ en: 'Nice!', ko: '좋아!', feedback: { used: ['could use', 'run out of'], natural: 'great', corrected: '', tipKo: '좋아요', ai: true } });
    expect(parseChatReply('{oops', s.chunks, 'x')).toBeNull();
    expect(parseChatReply(JSON.stringify({ reply_en: '' }), s.chunks, 'x')).toBeNull();
    expect(parseChatReply(JSON.stringify({ reply_en: 'Ok', natural: 'weird' }), s.chunks, 'x')!.feedback.natural).toBeNull();
  });

  it('앱 확인: 쓴 표현 · 활용형 허용', () => {
    expect(usedIn('We ran out of coffee', s.chunks)).toEqual(['run out of']);
  });

  it('차례 덧붙이기: 배지 ✓ 누적 · 마지막 차례면 끝 · 보상(⭐ 개수, 모두 쓰면 🏆) · 누적 기록', () => {
    const me = (t: string, used: string[]): ChatMessage => ({ id: t, role: 'me', text: t, at: 't', feedback: { used, natural: null, corrected: '', tipKo: '', ai: false } });
    const fr: ChatMessage = { id: 'f', role: 'friend', text: 'ok', at: 't' };
    let x = appendTurn(s, me('a', ['could use']), fr, 't1');
    expect(x.used).toEqual(['could use']);
    expect(isFinished(x)).toBe(false);
    x = appendTurn(x, me('b', ['could use']), fr, 't2');
    expect(rewardOf(x)).toEqual({ stars: 1, total: 2, trophy: false });
    x = appendTurn(x, me('c', ['run out of']), fr, 't3');
    expect(x.finishedAt).toBe('t3');
    expect(isFinished(x)).toBe(true);
    expect(rewardOf(x)).toEqual({ stars: 2, total: 2, trophy: true });
    expect(totals([x, s])).toEqual({ chats: 1, stars: 2, trophies: 1 });
  });

  it('AI 없이 대답: 안 쓴 표현 권하기 · 마지막엔 마무리 · 첫 인사는 앱 기본 대사 중 하나', () => {
    expect(localReply(1, 3, ['run out of']).tip).toContain('run out of');
    expect(localReply(3, 3, ['run out of'])).toMatchObject({ tip: '' });
    expect(localReply(3, 3, []).en).toContain('Talk to you tomorrow');
    expect(CHAT_OPENERS).toContainEqual(openerFor('2026-12-11|abc'));
  });
});
