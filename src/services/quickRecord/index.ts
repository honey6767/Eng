import { useSyncExternalStore } from 'react';
import { qaDeps } from '@/services/qa';
import { runAiTask, type TaskDeps } from '@/services/ai/taskRunner';
import { hashKey } from '@/services/reviewGame/game';
import { createId } from '@/utils/id';
import { toDateKey } from '@/utils/date';
import { addMemo, buildKoPracticeRequest, buildMemoEnRequest, parseKoPractice, parseMemoEn, pendingMemos, type KoMemo, type PracticeItem } from './quickRecord';

export * from './quickRecord';

export const quickRecordDeps: TaskDeps = { store: qaDeps.store, client: qaDeps.client };

/** 한국어 메모 임시 목록 — 이 기기 localStorage에만 (학습 DB·동기화·백업 대상 아님) */
const MEMO_KEY = 'mes:koMemos';
const PRACTICE_KEY = 'mes:koPractice';
const EVT = 'mes:koMemos-changed';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 저장 공간이 없으면 이번 화면에서만 */
  }
}

let cache: KoMemo[] | null = null;
export function listMemos(): KoMemo[] {
  if (!cache) {
    const v = read<unknown>(MEMO_KEY, []);
    cache = Array.isArray(v) ? (v.filter((m) => m && typeof m.id === 'string' && typeof m.ko === 'string') as KoMemo[]) : [];
  }
  return cache;
}
function saveMemos(list: KoMemo[]) {
  cache = list;
  write(MEMO_KEY, list);
  window.dispatchEvent(new Event(EVT));
}
function subscribe(cb: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === MEMO_KEY) {
      cache = null;
      cb();
    }
  };
  window.addEventListener(EVT, cb);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(EVT, cb);
    window.removeEventListener('storage', onStorage);
  };
}
/** 메모 목록 (다른 탭·창에서 바뀌어도 따라감) */
export const useMemos = () => useSyncExternalStore(subscribe, listMemos, listMemos);

export function addKoMemo(ko: string) {
  const r = addMemo(listMemos(), ko, createId(), new Date().toISOString());
  if (r.added) saveMemos(r.list);
  return r;
}
export const removeKoMemo = (id: string) => saveMemos(listMemos().filter((m) => m.id !== id));
export const updateKoMemo = (id: string, patch: Partial<Pick<KoMemo, 'en' | 'ko' | 'savedAt'>>) => saveMemos(listMemos().map((m) => (m.id === id ? { ...m, ...patch } : m)));
/** 저장한 메모 정리 (목록에서 빼기) */
export const clearSavedMemos = () => saveMemos(listMemos().filter((m) => !m.savedAt));

/** ✨ 모아 둔 말 한 번에 영어로 (AI 1회) — 아직 안 바꾼 메모(최대 10개)만 */
export async function translateMemos(opts: { deps?: TaskDeps; onWait?: (note: string) => void } = {}): Promise<{ ok: true; count: number } | { ok: false; message: string }> {
  const todo = pendingMemos(listMemos());
  if (!todo.length) return { ok: false, message: '영어로 바꿀 새 메모가 없어요.' };
  const req = buildMemoEnRequest(todo);
  const key = `memoen:${req.promptVersion}:${hashKey(req.memos)}`;
  const deps = opts.deps ?? quickRecordDeps;
  const retryFailed = (await deps.store.getTask(key))?.status === 'failed';
  const out = await runAiTask(key, () => req, deps, (p) => p.phase === 'processing' && p.note && opts.onWait?.(p.note), undefined, { origin: 'user', retryFailed });
  if (!out.ok) return { ok: false, message: out.message };
  const got = parseMemoEn(out.text, todo);
  if (!got.size) return { ok: false, message: 'AI 답을 읽지 못했어요. 잠시 뒤 다시 눌러 주세요.' };
  saveMemos(listMemos().map((m) => (got.has(m.id) ? { ...m, ...got.get(m.id)! } : m)));
  return { ok: true, count: got.size };
}

/** 연습 모드 예문 — 오늘 뽑은 것은 이 기기에 남겨 두고(다시 열어도 그대로), 새로 뽑을 때만 AI 1회 */
export interface PracticeSet {
  date: string;
  chunks: { en: string; ko: string }[];
  round: number;
  items: PracticeItem[];
}
export const loadPracticeSet = (now = new Date()): PracticeSet | null => {
  const v = read<PracticeSet | null>(PRACTICE_KEY, null);
  return v && v.date === toDateKey(now) && Array.isArray(v.items) ? v : null;
};
export async function drawKoPractice(chunks: { en: string; ko: string }[], context: string, round: number, opts: { deps?: TaskDeps; onWait?: (note: string) => void; now?: Date } = {}): Promise<{ ok: true; set: PracticeSet } | { ok: false; message: string }> {
  const req = buildKoPracticeRequest(chunks, context, round);
  const key = `kopractice:${req.promptVersion}:${toDateKey(opts.now ?? new Date())}:${hashKey([req.context, ...req.chunks.map((c) => c.en)])}:${req.round}`;
  const deps = opts.deps ?? quickRecordDeps;
  const retryFailed = (await deps.store.getTask(key))?.status === 'failed';
  const out = await runAiTask(key, () => req, deps, (p) => p.phase === 'processing' && p.note && opts.onWait?.(p.note), undefined, { origin: 'user', retryFailed });
  if (!out.ok) return { ok: false, message: out.message };
  const items = parseKoPractice(out.text);
  if (!items.length) return { ok: false, message: 'AI 답을 읽지 못했어요. 잠시 뒤 다시 눌러 주세요.' };
  const set: PracticeSet = { date: toDateKey(opts.now ?? new Date()), chunks: req.chunks, round: req.round, items };
  write(PRACTICE_KEY, set);
  return { ok: true, set };
}
