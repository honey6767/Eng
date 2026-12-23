import type { StudyDatabase } from '@/db/database';
import type { Dialogue } from '@/types/models';
import { normKey } from './mistakeStore';

/**
 * 내 표현 풀 — 오늘의 수다 › 🧩 내 표현으로 (DB 스키마 변경 없음)
 *
 * - appMeta 'myChunks': 내가 직접 적은 표현 (영어 필수 · 한국어 뜻 선택). 백업·동기화 포함.
 * - appMeta 'poolUsage': 표현별로 대화문에 몇 번 썼는지 · 마지막으로 쓴 날. 백업·동기화 포함.
 * - appMeta 'poolDraft': 만들었지만 아직 외우기에 저장하지 않은 대화문 (이 기기에만, 동기화 안 함).
 *
 * 항목 id는 영어 비교 키로 정해진다 → 같은 표현을 다시 적으면 하나로, 두 기기에서 적어도 하나로 합쳐진다.
 * 지우기는 표시(removedAt)만 남긴다 → 동기화로 합칠 때 되살아나지 않는다. 합치기 규칙: 항목별로 updatedAt이 늦은 쪽.
 */
export const MY_CHUNKS_KEY = 'myChunks';
export const POOL_USAGE_KEY = 'poolUsage';
export const POOL_DRAFT_KEY = 'poolDraft';
export const MY_CHUNK_MAX = 120;
export const MY_CHUNK_KO_MAX = 120;

export interface MyChunk {
  id: string;
  en: string;
  ko: string;
  removedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PoolUsage {
  /** 표현 비교 키 (normKey) */
  id: string;
  text: string;
  count: number;
  lastUsedAt: string;
  /** 이 표현으로 만든 대화문 (최근 10개) */
  dialogueIds: string[];
  updatedAt: string;
}

export interface PoolDraft {
  dialogue: Dialogue;
  /** 고른 표현 (비교 키) */
  picked: string[];
  createdAt: string;
}

export const myChunkIdOf = (en: string) => `mc|${normKey(en)}`;

type Box<T> = { version: 1; items: Record<string, T> };

export interface PoolStore {
  listChunks(): Promise<MyChunk[]>;
  /** 추가 — 이미 있으면 'exists' (지운 표현을 다시 적으면 되살림) */
  addChunk(en: string, ko: string): Promise<{ ok: true; chunk: MyChunk; revived: boolean } | { ok: false; reason: 'empty' | 'too_long' | 'exists' }>;
  removeChunk(id: string): Promise<void>;
  /**
   * 고치기 — 영어가 바뀌면 새 비교 키로 옮긴다 (처음 모은 날은 그대로).
   * 고친 영어가 이미 있는 다른 표현과 같으면 하나로 합친다 (merged: 그 표현은 두고, 뜻이 비었으면 채움).
   */
  editChunk(id: string, en: string, ko: string): Promise<{ ok: true; chunk: MyChunk; merged: boolean } | { ok: false; reason: 'empty' | 'too_long' | 'missing' }>;
  usage(): Promise<Record<string, PoolUsage>>;
  /** 대화문 하나에 쓴 표현들 기록 (횟수 +1 · 마지막 사용일) */
  recordUse(entries: { key: string; text: string }[], dialogueId: string): Promise<void>;
  getDraft(): Promise<PoolDraft | null>;
  setDraft(d: PoolDraft | null): Promise<void>;
}

export function createPoolStore(db: StudyDatabase, now: () => Date = () => new Date()): PoolStore {
  const read = async <T,>(key: string): Promise<Box<T>> => ({ version: 1, items: { ...(((await db.appMeta.get(key))?.value as Partial<Box<T>> | undefined)?.items ?? {}) } });
  const update = <T,>(key: string, fn: (box: Box<T>, t: string) => void) =>
    db.transaction('rw', db.appMeta, async () => {
      const box = await read<T>(key);
      fn(box, now().toISOString());
      await db.appMeta.put({ key, value: box });
    });

  return {
    listChunks: async () =>
      Object.values((await read<MyChunk>(MY_CHUNKS_KEY)).items)
        .filter((c) => !c.removedAt)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    addChunk: async (enRaw, koRaw) => {
      const en = enRaw.replace(/\s+/g, ' ').trim();
      const ko = koRaw.replace(/\s+/g, ' ').trim().slice(0, MY_CHUNK_KO_MAX);
      if (!normKey(en)) return { ok: false, reason: 'empty' };
      if (en.length > MY_CHUNK_MAX) return { ok: false, reason: 'too_long' };
      const id = myChunkIdOf(en);
      let out: { ok: true; chunk: MyChunk; revived: boolean } | { ok: false; reason: 'exists' } = { ok: false, reason: 'exists' };
      await update<MyChunk>(MY_CHUNKS_KEY, (box, t) => {
        const cur = box.items[id];
        if (cur && !cur.removedAt) return;
        const chunk: MyChunk = { id, en, ko, removedAt: null, createdAt: cur?.createdAt ?? t, updatedAt: t };
        box.items[id] = chunk;
        out = { ok: true, chunk, revived: !!cur };
      });
      return out;
    },
    removeChunk: (id) =>
      update<MyChunk>(MY_CHUNKS_KEY, (box, t) => {
        const cur = box.items[id];
        if (cur && !cur.removedAt) box.items[id] = { ...cur, removedAt: t, updatedAt: t };
      }),
    editChunk: async (id, enRaw, koRaw) => {
      const en = enRaw.replace(/\s+/g, ' ').trim();
      const ko = koRaw.replace(/\s+/g, ' ').trim().slice(0, MY_CHUNK_KO_MAX);
      if (!normKey(en)) return { ok: false, reason: 'empty' };
      if (en.length > MY_CHUNK_MAX) return { ok: false, reason: 'too_long' };
      let out: { ok: true; chunk: MyChunk; merged: boolean } | { ok: false; reason: 'missing' } = { ok: false, reason: 'missing' };
      await update<MyChunk>(MY_CHUNKS_KEY, (box, t) => {
        const cur = box.items[id];
        if (!cur || cur.removedAt) return;
        const nid = myChunkIdOf(en);
        if (nid === id) {
          box.items[id] = { ...cur, en, ko, updatedAt: t };
          out = { ok: true, chunk: box.items[id], merged: false };
          return;
        }
        const other = box.items[nid];
        box.items[id] = { ...cur, removedAt: t, updatedAt: t };
        if (other && !other.removedAt) {
          box.items[nid] = { ...other, ko: other.ko || ko, updatedAt: t };
          out = { ok: true, chunk: box.items[nid], merged: true };
        } else {
          box.items[nid] = { id: nid, en, ko, removedAt: null, createdAt: cur.createdAt, updatedAt: t };
          out = { ok: true, chunk: box.items[nid], merged: false };
        }
      });
      return out;
    },
    usage: async () => (await read<PoolUsage>(POOL_USAGE_KEY)).items,
    recordUse: (entries, dialogueId) =>
      update<PoolUsage>(POOL_USAGE_KEY, (box, t) => {
        for (const e of entries) {
          const cur = box.items[e.key];
          if (cur?.dialogueIds.includes(dialogueId)) continue;
          box.items[e.key] = { id: e.key, text: e.text, count: (cur?.count ?? 0) + 1, lastUsedAt: t, dialogueIds: [dialogueId, ...(cur?.dialogueIds ?? [])].slice(0, 10), updatedAt: t };
        }
      }),
    getDraft: async () => ((await db.appMeta.get(POOL_DRAFT_KEY))?.value as PoolDraft | undefined) ?? null,
    setDraft: async (d) => {
      if (d) await db.appMeta.put({ key: POOL_DRAFT_KEY, value: d });
      else await db.appMeta.delete(POOL_DRAFT_KEY);
    },
  };
}
