import { describe, expect, it } from 'vitest';
import { buildDrillCheckRequest, buildDrillSetRequest, contextLines, dialogueChunks, localGrade, localTurnCheck, localTurns, missionTags, parseDrillCheck, parseDrillSet, planTurns, ratingOfGrade, scoreOf } from './drill';
import type { DrillSession } from '@/repositories/drillStore';
import type { DrillTurnSpec } from '@/types/aiApi';

const CH = ['go to Pilates', 'end up ~ing'];

const session = (answers: string[], turns = localTurns(planTurns(CH, 'seed-1'))): DrillSession => ({
  id: 's1', date: '2026-12-12', source: { kind: 'dialogue', id: 'd1', title: '퇴근 후 필라테스' },
  chunks: CH.map((t) => ({ text: t, meaningKo: '' })), topicKo: '', turns, aiMissions: false, answers, grade: null, finishedAt: null, createdAt: 'x', updatedAt: 'x',
});

describe('마무리 훈련 · 미션 정하기', () => {
  it('4턴: 대답 → 질문 → 대답 → 연결고리, Part 1 시제는 겹치지 않음, Chunk 번갈아', () => {
    for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const t = planTurns(CH, seed);
      expect(t.map((x) => x.role)).toEqual(['answer', 'ask', 'answer', 'connect']);
      expect(new Set(t.slice(0, 3).map((x) => x.tense)).size).toBe(3);
      expect(['yesno', 'wh']).toContain(t[1].form);
      expect(['statement', 'negative']).toContain(t[0].form);
      expect(t[2].form).not.toBe(t[0].form);
      expect(['statement', 'negative']).toContain(t[2].form);
      expect(t[3].structure && t[3].connector).toBeTruthy();
      expect(t.map((x) => x.chunk)).toEqual([CH[0], CH[1], CH[0], CH[0]]);
    }
    expect(planTurns(CH, 'same')).toEqual(planTurns(CH, 'same'));
    expect(planTurns(['only one'], 'x').every((t) => t.chunk === 'only one')).toBe(true);
  });

  it('미션 이름표 · 앱 기본 미션 (AI 없이)', () => {
    expect(missionTags({ role: 'answer', chunk: 'x', tense: 'past', form: 'negative' })).toEqual(['과거', '부정문']);
    const c = missionTags({ role: 'connect', chunk: 'x', structure: 'S+N', connector: 'because' })[0];
    expect(c).toContain('because');
    expect(c).toContain('부정문');
    const lt = localTurns(planTurns(CH, 'k'));
    expect(lt).toHaveLength(4);
    expect(lt.every((t) => t.friendEn && t.hintKo && t.modelEn === '')).toBe(true);
    expect(lt[3].hintKo).toContain(lt[3].connector!.split('/')[0]);
  });
});

describe('오늘 대화문에서 Chunk 고르기', () => {
  const d = {
    chunkUsages: [
      { text: 'after work', usedAs: 'after work', kind: 'core', meaningInContext: '퇴근하고' },
      { text: 'a change of scenery', usedAs: 'a change of scenery', kind: 'extra', meaningInContext: '기분 전환' },
      { text: 'end up ~ing', usedAs: 'ended up staying', kind: 'core', meaningInContext: '결국 ~하게 되다' },
    ],
    lines: [{ segments: [{ kind: 'key', text: 'I ended up staying home.' }], korean: '결국 집에 있었어.' }],
  } as never;
  it('틀린 표현 → 핵심 → 추가 순', () => {
    expect(dialogueChunks(d).map((c) => c.text)).toEqual(['after work', 'end up ~ing', 'a change of scenery']);
    expect(dialogueChunks(d, ['ended up staying']).map((c) => c.text)[0]).toBe('end up ~ing');
    expect(dialogueChunks(d)[0].meaningKo).toBe('퇴근하고');
  });
  it('Chunk 정보가 없으면 핵심 문장 부분', () => {
    expect(dialogueChunks({ chunkUsages: [], lines: (d as { lines: unknown }).lines } as never).map((c) => c.text)).toEqual(['I ended up staying home.']);
  });
  it('AI에게 보낼 문장: 고른 Chunk가 든 줄만', () => {
    expect(contextLines([{ en: 'I ended up staying home.', ko: '결국 집에 있었어.' }, { en: 'Hi.', ko: '안녕' }], ['end up ~ing'])).toEqual(['I ended up staying home. — 결국 집에 있었어.']);
  });
});

describe('AI 미션 세트 · 채점 읽기', () => {
  const specs = planTurns(CH, 'p');
  const set = { topicKo: '퇴근 후 계획', turns: specs.map((_, i) => ({ friendEn: `Friend ${i}?`, friendKo: `친구 ${i}`, hintKo: `힌트 ${i}`, modelEn: `Model ${i}.` })) };
  it('세트 요청 · 읽기 (모자라거나 빈 칸이면 null)', () => {
    const req = buildDrillSetRequest([{ text: CH[0], meaningKo: '' }], ['ctx'], specs);
    expect(req).toMatchObject({ task: 'drillset', promptVersion: 'dr1', context: ['ctx'] });
    const p = parseDrillSet(JSON.stringify(set), specs)!;
    expect(p.topicKo).toBe('퇴근 후 계획');
    expect(p.turns[3]).toMatchObject({ role: 'connect', friendEn: 'Friend 3?', modelEn: 'Model 3.' });
    expect(parseDrillSet(JSON.stringify({ ...set, turns: set.turns.slice(0, 3) }), specs)).toBeNull();
    expect(parseDrillSet(JSON.stringify({ ...set, turns: set.turns.map((t, i) => (i === 1 ? { ...t, hintKo: '' } : t)) }), specs)).toBeNull();
    expect(parseDrillSet('nope', specs)).toBeNull();
  });
  it('채점 요청 · 읽기 · 점수 · 복습 기록', () => {
    const s = session(['I went to Pilates.', 'Did you end up going?', '', 'x']);
    const req = buildDrillCheckRequest(s);
    expect(req.turns).toHaveLength(4);
    expect(req.turns[2].answer).toBe('');
    expect(req.chunks).toEqual(CH);
    const res = (ok: boolean) => ({ usedChunk: ok, missionOk: ok, natural: ok ? 'great' : 'awkward', corrected: 'C', native: 'N', noteKo: '좋아요' });
    const g = parseDrillCheck(JSON.stringify({ results: [res(true), res(true), res(true), res(false)], summaryKo: '잘했어요' }), s, 'now')!;
    expect(g.ai).toBe(true);
    expect(scoreOf(g)).toBe(3);
    expect(ratingOfGrade(g)).toBe('easy');
    expect(g.results[0].local.usedChunk).toBe(true);
    expect(parseDrillCheck(JSON.stringify({ results: [res(true)], summaryKo: '' }), s, 'now')).toBeNull();
    const bad = parseDrillCheck(JSON.stringify({ results: [res(false), res(false), res(true), res(true)], summaryKo: '' }), s, 'now')!;
    expect(ratingOfGrade(bad)).toBe('hard');
    expect(ratingOfGrade({ ...bad, results: bad.results.map((r) => ({ ...r, usedChunk: false })) })).toBe('wrong');
  });
});

describe('앱이 직접 확인 (AI 없이)', () => {
  const t = (p: Partial<DrillTurnSpec>): DrillTurnSpec => ({ role: 'answer', chunk: 'go to Pilates', tense: 'past', form: 'statement', ...p });
  it('Chunk · 문장 형태 · 미래/조동사', () => {
    expect(localTurnCheck(t({}), 'I went to Pilates yesterday.')).toMatchObject({ usedChunk: true, form: true, tense: null, connector: null });
    expect(localTurnCheck(t({ form: 'negative' }), "I didn't go to Pilates.")).toMatchObject({ usedChunk: true, form: true });
    expect(localTurnCheck(t({ form: 'negative' }), 'I went to Pilates.').form).toBe(false);
    expect(localTurnCheck(t({ role: 'ask', form: 'wh', tense: 'future' }), 'When will you go to Pilates?')).toMatchObject({ form: true, tense: true });
    expect(localTurnCheck(t({ role: 'ask', form: 'yesno', tense: 'future' }), 'When will you go to Pilates?').form).toBe(false);
    expect(localTurnCheck(t({ role: 'ask', form: 'yesno', tense: 'modal' }), 'Can you go to Pilates with me?')).toMatchObject({ form: true, tense: true });
    expect(localTurnCheck(t({ tense: 'future' }), 'I went to Pilates.').tense).toBe(false);
    expect(localTurnCheck(t({}), 'I stayed home.').usedChunk).toBe(false);
  });
  it('연결고리 · 문장 조합 구조', () => {
    const c = t({ role: 'connect', tense: undefined, form: undefined, structure: 'S+N', connector: 'because' });
    expect(localTurnCheck(c, "I'm going to Pilates today because I don't work out on weekends.")).toMatchObject({ usedChunk: true, connector: true, form: true });
    expect(localTurnCheck(c, "I'm going to Pilates today, so I'm happy.")).toMatchObject({ connector: false, form: false });
    const q = { ...c, structure: 'Q+S' as const, connector: 'before/after' as const };
    expect(localTurnCheck(q, 'Do you want to go to Pilates after we eat?').connector).toBe(true);
    expect(localTurnCheck({ ...c, connector: 'although/even though' }, 'Even though I was tired, I went to Pilates.').connector).toBe(true);
  });
  it('AI 채점 없이: 앱 확인 + 모범 답', () => {
    const turns = localTurns(planTurns(CH, 'z')).map((x) => ({ ...x, modelEn: 'M' }));
    const g = localGrade(session(['I went to Pilates.', '', '', ''], turns), 'now');
    expect(g.ai).toBe(false);
    expect(g.results).toHaveLength(4);
    expect(g.results[0].native).toBe('M');
    expect(g.results[1].usedChunk).toBe(false);
    expect(g.results.every((r) => r.natural === null)).toBe(true);
  });
});
