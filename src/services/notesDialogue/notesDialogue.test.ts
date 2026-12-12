import { describe, expect, it } from 'vitest';
import { buildNotesDialogue, buildNotesRequest, chunkForms } from './notesDialogue';
import { blankIndexes, normalizedRanks } from '@/services/prep/blanks';
import { lineTargets } from '@/services/mistakes/practice';
import type { AiNotesDialogueRequest } from '@/types/aiApi';

/** 사용자가 준 실제 표현 모음 (일부) */
export const USER_NOTES = `[어제 배운 핵심 영어 표현 모음]
1. 퇴근하고 / 일정 관련
- after work (퇴근하고)
- go to Pilates to work out (운동하러 필라테스 가다)
- I'm going to Pilates after work. (퇴근하고 필라테스 갈 거야.)
- book a class on the app earlier (아까 어플에서 수업 예약해 두다)
2. 원어민 스토리텔링 핵심 4단계 Chunk (계획 → 직감 → 판단 → 결과)
- I was originally going to ~ / I was planning to ~ (원래는 ~하려고 했는데)
- take a rest / just chill (쉬다 / 그냥 편하게 쉬다)
- I felt like ~ (왠지 ~할 것 같아서 / ~인 것 같아서)
- get lazy (늘어지다 / 게을러지다)
- end up ~ing (결국 ~하게 되다)
- end up being a couch potato (결국 소파에 누워 뒹굴거리게 되다)
- I figured ~ (생각해 보니 ~할 것 같아서)
- skip workouts on weekends (주말에 운동을 거르다)
- a change of scenery (분위기 전환)
3. 실전 응용 문장
- I was planning to just chill today, but I knew I'd end up being a couch potato at home.
- I figured going today would be good, so I booked a class on the app earlier.`;

/** Gemini가 돌려줄 법한 결과 — 활용형(ended up going, booked a class)과 '/' 대안 표기 */
const AI = {
  title: '퇴근 후 필라테스',
  situation: '퇴근길에 친구와 통화하며 오늘 계획을 이야기한다.',
  chunks: [
    { text: 'after work', meaningKo: '퇴근하고', nuance: '일과 후 계획을 말할 때', example: { en: "Let's grab dinner after work.", ko: '퇴근하고 저녁 먹자.' } },
    { text: 'I was originally going to ~ / I was planning to ~', meaningKo: '원래는 ~하려고 했는데', nuance: '계획이 바뀐 이야기의 시작', example: { en: 'I was planning to stay home.', ko: '원래 집에 있으려고 했어.' } },
    { text: 'end up ~ing', meaningKo: '결국 ~하게 되다', nuance: '의도와 다른 결과', example: { en: 'We ended up ordering pizza.', ko: '결국 피자 시켰어.' } },
    { text: 'a change of scenery', meaningKo: '분위기 전환', nuance: '장소를 바꿔 기분 전환', example: { en: 'I need a change of scenery.', ko: '분위기 전환이 필요해.' } },
    { text: 'book a class on the app earlier', meaningKo: '아까 어플에서 수업 예약해 두다', nuance: '', example: { en: '', ko: '' } },
    { text: 'skip workouts on weekends', meaningKo: '주말에 운동을 거르다', nuance: '', example: { en: '', ko: '' } },
  ],
  lines: [
    { speaker: 'A', en: 'Hey, what are you doing after work?', ko: '야, 퇴근하고 뭐 해?', chunks: [{ text: 'after work', usedAs: 'after work' }] },
    { speaker: 'B', en: 'I was planning to just chill, but I felt like I would get lazy.', ko: '그냥 쉬려고 했는데 늘어질 것 같았어.', chunks: [{ text: 'I was originally going to ~ / I was planning to ~', usedAs: 'I was planning to' }] },
    { speaker: 'A', en: 'So what did you do?', ko: '그래서 어떻게 했어?', chunks: [] },
    { speaker: 'B', en: 'I booked a class on the app earlier. I ended up going to Pilates!', ko: '아까 어플로 수업 예약했어. 결국 필라테스 가게 됐어!', chunks: [{ text: 'end up ~ing', usedAs: 'ended up going' }, { text: 'book a class on the app earlier', usedAs: 'booked a class on the app earlier' }] },
    { speaker: 'A', en: 'Nice. Sometimes you just need a change of scenery.', ko: '좋네. 가끔은 분위기 전환이 필요하지.', chunks: [{ text: 'a change of scenery', usedAs: 'a change of scenery' }] },
    { speaker: 'B', en: 'Exactly. See you tomorrow!', ko: '맞아. 내일 봐!', chunks: [] },
  ],
  notes: '계획 → 결과 흐름으로 표현을 녹였어요.',
};

const req = buildNotesRequest(USER_NOTES, 10, '') as AiNotesDialogueRequest;

describe('표현 모음 → 대화문', () => {
  it('요청: 너무 짧거나 길면 막고, 줄 수는 범위 안으로', () => {
    expect(buildNotesRequest('hi', 10, '')).toHaveProperty('error');
    expect(buildNotesRequest('x'.repeat(6001), 10, '')).toHaveProperty('error');
    expect(req).toMatchObject({ task: 'notesdlg', lineCount: 10, situationHint: '', promptVersion: 'nd1' });
    expect((buildNotesRequest(USER_NOTES, 99, ' 카페 ') as AiNotesDialogueRequest)).toMatchObject({ lineCount: 16, situationHint: '카페' });
  });

  it('기본형 표기 → 대사에서 찾을 형태 후보', () => {
    expect(chunkForms('end up ~ing')).toEqual(['end up ~ing', 'end up']);
    expect(chunkForms('I was originally going to ~ / I was planning to ~')).toEqual(['I was originally going to ~', 'I was originally going to', 'I was planning to ~', 'I was planning to']);
    expect(chunkForms('a change of scenery.')).toEqual(['a change of scenery']);
  });

  it('AI 결과 → 기존 통합 대화문 형식 (실제 활용형을 Chunk로 표시, 대사에 없는 표현은 빼고 알림)', () => {
    const r = buildNotesDialogue(JSON.stringify(AI), req, 'req1', '2026-12-12T00:00:00.000Z');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const d = r.dialogue;
    expect(d).toMatchObject({ id: 'dlg-notes-req1', kind: 'combined', origin: 'notes', generatedBy: 'ai', title: '퇴근 후 필라테스', videoId: null, sourceDays: [] });
    expect(d.sourceNotes).toBe(req.notes);
    expect(d.chunkUsages!.map((u) => u.usedAs)).toEqual(['after work', 'I was planning to', 'ended up going', 'a change of scenery', 'booked a class on the app earlier']);
    expect(r.unused).toEqual(['skip workouts on weekends']);
    expect(d.compositionNote).toContain('skip workouts on weekends');
    const l4 = d.lines[3];
    expect(l4.segments.filter((s) => s.kind === 'key').map((s) => s.text)).toEqual(['booked a class on the app earlier.', 'ended up going']);
    expect(l4.segments.map((s) => s.text).join(' ')).toBe(AI.lines[3].en);
    expect(l4.korean).toBe(AI.lines[3].ko);
  });

  it('5단계 암기 빈칸: 2단계는 핵심 Chunk 단어만 / 틀림 표시는 Chunk 전체', () => {
    const r = buildNotesDialogue(JSON.stringify(AI), req, 'req1', '2026-12-12T00:00:00.000Z');
    if (!r.ok) throw new Error(r.error);
    const d = r.dialogue;
    const l2 = d.lines[1];
    const blanks = blankIndexes(normalizedRanks(d.blankPlan!, l2.id), l2.id, 2, 0);
    // "I was planning to" = 0~3번째 단어
    expect([...blanks].sort((a, b) => a - b)).toEqual([0, 1, 2, 3]);
    const targets = lineTargets(d, l2);
    expect(targets.find((t) => t.kind === 'chunk')).toMatchObject({ text: 'I was originally going to ~ / I was planning to ~', usedAs: 'I was planning to', meaningKo: '원래는 ~하려고 했는데' });
  });

  it('잘못된 결과는 저장하지 않음', () => {
    expect(buildNotesDialogue('not json', req, 'r', 'x').ok).toBe(false);
    expect(buildNotesDialogue(JSON.stringify({ ...AI, lines: AI.lines.slice(0, 1) }), req, 'r', 'x').ok).toBe(false);
    expect(buildNotesDialogue(JSON.stringify({ ...AI, chunks: [{ text: 'nowhere to be found', meaningKo: '', nuance: '', example: { en: '', ko: '' } }] }), req, 'r', 'x').ok).toBe(false);
  });
});
