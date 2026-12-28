import type { StudyDatabase } from '@/db/database';
import { applySpeak, type SpeakCard, type SpeakGrade, type SpeakStat } from '@/services/speak/speak';

/**
 * 🎤 바로 말하기 기록 · 오늘의 코스 (DB 스키마 변경 없음)
 * - appMeta 'speakStats': 표현별 말하기 기록 (간격 반복). 백업·동기화 포함 — 항목별로 updatedAt이 늦은 쪽.
 * - appMeta 'courseDay': 오늘 코스에서 끝낸·건너뛴 단계 (이 기기에만, 날짜가 바뀌면 새로).
 */
export const SPEAK_STATS_KEY = 'speakStats';
export const COURSE_DAY_KEY = 'courseDay';

export type CourseStepId = 'flip' | 'review' | 'dialogue' | 'speak' | 'chat' | 'mine' | 'recall';
export interface CourseDay {
  date: string;
  marks: Partial<Record<CourseStepId, 'done' | 'skip'>>;
}

type Box<T> = { version: 1; items: Record<string, T> };

export interface SpeakStore {
  stats(): Promise<Record<string, SpeakStat>>;
  rate(card: Pick<SpeakCard, 'key' | 'chunk' | 'chunkKo' | 'promptKo' | 'answerEn'>, grade: SpeakGrade): Promise<SpeakStat>;
  course(date: string): Promise<CourseDay>;
  mark(date: string, step: CourseStepId, how: 'done' | 'skip' | null): Promise<void>;
}

export function createSpeakStore(db: StudyDatabase, now: () => Date = () => new Date()): SpeakStore {
  const read = async (): Promise<Box<SpeakStat>> => ({
    version: 1,
    items: {
      ...(((await db.appMeta.get(SPEAK_STATS_KEY))?.value as Partial<Box<SpeakStat>> | undefined)?.items ?? {}),
    },
  });
  const readCourse = async (date: string): Promise<CourseDay> => {
    const v = (await db.appMeta.get(COURSE_DAY_KEY))?.value as CourseDay | undefined;
    return v?.date === date ? { date, marks: { ...v.marks } } : { date, marks: {} };
  };
  return {
    stats: async () => (await read()).items,
    rate: (card, grade) =>
      db.transaction('rw', db.appMeta, async () => {
        const box = await read();
        const next = applySpeak(box.items[card.key], card, grade, now());
        box.items[card.key] = next;
        await db.appMeta.put({ key: SPEAK_STATS_KEY, value: box });
        return next;
      }),
    course: readCourse,
    mark: (date, step, how) =>
      db.transaction('rw', db.appMeta, async () => {
        const c = await readCourse(date);
        if (how) c.marks[step] = how;
        else delete c.marks[step];
        await db.appMeta.put({ key: COURSE_DAY_KEY, value: c });
      }),
  };
}
