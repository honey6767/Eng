import type { StudyDatabase } from '@/db/database';

/**
 * 틀린 표현 보관함 — appMeta 'mistakeBox' 한 레코드에 항목별로 저장 (DB 스키마 변경 없음 · 백업·동기화에 그대로 포함)
 *
 * - 항목 id는 '대화문 + 표현'으로 정해진다 → 같은 표현을 다시 틀리면 횟수만 늘고, 두 기기에서 담아도 하나로 합쳐진다.
 * - 지우기는 표시(removedAt)만 남긴다 → 동기화로 합칠 때 지운 항목이 되살아나지 않는다.
 * - 동기화 합치기 규칙: 항목별로 updatedAt이 늦은 쪽 (services/sync/merge.ts)
 */

export const MISTAKE_BOX_KEY = 'mistakeBox';

export type MistakeKind = 'chunk' | 'phrase' | 'word' | 'line';
export type MistakeSource = 'memorize' | 'composition';

export interface MistakeItem {
  id: string;
  kind: MistakeKind;
  /** 학습형 (Chunk 기본형·표현·단어·줄 전체) */
  text: string;
  /** 대화문 속 실제 형태 */
  usedAs: string;
  meaningKo: string;
  /** 틀린 표현이 들어 있는 대화문 줄 */
  sentenceEn: string;
  sentenceKo: string;
  dialogueId: string;
  dialogueTitle: string;
  lineId: string;
  learningItemId: string | null;
  /** 틀린 곳: 암기 단계 번호들 · 영작 */
  steps: number[];
  fromComposition: boolean;
  wrongCount: number;
  /** 실전 영작에서 연속으로 맞힌 횟수 (틀리면 0) */
  rightStreak: number;
  lastWrongAt: string;
  lastPracticedAt: string | null;
  /** '다 외웠어요' — 보관함 목록에서 '외운 표현'으로 */
  resolvedAt: string | null;
  /** 지움 표시 */
  removedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MistakeBox {
  version: 1;
  items: Record<string, MistakeItem>;
}

export type MistakeInput = Pick<MistakeItem, 'kind' | 'text' | 'usedAs' | 'meaningKo' | 'sentenceEn' | 'sentenceKo' | 'dialogueId' | 'dialogueTitle' | 'lineId' | 'learningItemId'>;

/** 영어 비교용 키 (소문자·따옴표 통일·단어만) */
export const normKey = (s: string) =>
  (s.toLowerCase().replace(/’/g, "'").match(/[a-z0-9]+(?:'[a-z]+)*/g) ?? []).join(' ');

export const mistakeIdOf = (dialogueId: string, kind: MistakeKind, text: string) => `${dialogueId}|${kind === 'line' ? 'line' : 'x'}|${normKey(text)}`;

export interface MistakeStore {
  list(): Promise<MistakeItem[]>;
  get(id: string): Promise<MistakeItem | null>;
  /** 틀림 기록 — 이전 값(없으면 null)을 돌려준다 (같은 화면에서 표시를 취소할 때 되돌리기용) */
  addWrong(input: MistakeInput, where: { step?: number; composition?: boolean }): Promise<{ id: string; previous: MistakeItem | null }>;
  /** 방금 한 틀림 기록 되돌리기 */
  revert(id: string, previous: MistakeItem | null): Promise<void>;
  /** 실전 영작 결과 (맞힘) */
  recordRight(id: string): Promise<void>;
  setResolved(id: string, resolved: boolean): Promise<void>;
  remove(id: string): Promise<void>;
}

export function createMistakeStore(db: StudyDatabase, now: () => Date = () => new Date()): MistakeStore {
  const read = async (): Promise<MistakeBox> => {
    const v = (await db.appMeta.get(MISTAKE_BOX_KEY))?.value as Partial<MistakeBox> | undefined;
    return { version: 1, items: { ...(v?.items ?? {}) } };
  };
  const update = (fn: (box: MistakeBox, t: string) => void) =>
    db.transaction('rw', db.appMeta, async () => {
      const box = await read();
      fn(box, now().toISOString());
      await db.appMeta.put({ key: MISTAKE_BOX_KEY, value: box });
    });
  const patch = (id: string, fn: (it: MistakeItem, t: string) => Partial<MistakeItem>) =>
    update((box, t) => {
      const it = box.items[id];
      if (it) box.items[id] = { ...it, ...fn(it, t), updatedAt: t };
    });

  return {
    async list() {
      const box = await read();
      return Object.values(box.items)
        .filter((i) => !i.removedAt)
        .sort((a, b) => b.lastWrongAt.localeCompare(a.lastWrongAt));
    },
    async get(id) {
      const it = (await read()).items[id];
      return it && !it.removedAt ? it : null;
    },
    async addWrong(input, where) {
      const id = mistakeIdOf(input.dialogueId, input.kind, input.text);
      let previous: MistakeItem | null = null;
      await update((box, t) => {
        const cur = box.items[id];
        previous = cur ? { ...cur } : null;
        const live = cur && !cur.removedAt ? cur : null;
        box.items[id] = {
          ...input,
          id,
          steps: [...new Set([...(live?.steps ?? []), ...(where.step ? [where.step] : [])])].sort(),
          fromComposition: !!(live?.fromComposition || where.composition),
          wrongCount: (live?.wrongCount ?? 0) + 1,
          rightStreak: 0,
          lastWrongAt: t,
          lastPracticedAt: where.composition ? t : (live?.lastPracticedAt ?? null),
          resolvedAt: null,
          removedAt: null,
          createdAt: live?.createdAt ?? t,
          updatedAt: t,
        };
      });
      return { id, previous };
    },
    revert: (id, previous) =>
      update((box, t) => {
        if (previous) box.items[id] = { ...previous, updatedAt: t };
        else if (box.items[id]) box.items[id] = { ...box.items[id], removedAt: t, updatedAt: t };
      }),
    recordRight: (id) => patch(id, (it, t) => ({ rightStreak: it.rightStreak + 1, lastPracticedAt: t })),
    setResolved: (id, resolved) => patch(id, (_it, t) => ({ resolvedAt: resolved ? t : null, rightStreak: resolved ? _it.rightStreak : 0 })),
    remove: (id) => patch(id, (_it, t) => ({ removedAt: t })),
  };
}

/** 실전 영작 문제를 만들 자료 (읽기만) — 대화문과 그 대화문이 쓴 Chunk의 학습 항목 */
export async function readPracticeSources(db: StudyDatabase, dialogueIds: string[]) {
  const dialogues = (await db.dialogues.bulkGet([...new Set(dialogueIds)])).filter((d): d is NonNullable<typeof d> => !!d);
  const itemIds = [...new Set(dialogues.flatMap((d) => (d.chunkUsages ?? []).map((u) => u.learningItemId)))];
  const learningItems = (await db.learningItems.bulkGet(itemIds)).filter((x): x is NonNullable<typeof x> => !!x);
  return { dialogues, learningItems };
}
