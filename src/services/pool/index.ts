import { bookmarkStore, contentStore, mistakeStore, poolStore, repos } from '@/repositories';
import type { PoolDraft } from '@/repositories/poolStore';
import { qaDeps } from '@/services/qa';
import { runAiTask, type TaskDeps } from '@/services/ai/taskRunner';
import { buildNotesDialogue, buildNotesRequest } from '@/services/notesDialogue/notesDialogue';
import { createId } from '@/utils/id';
import { buildPool, buildPoolNotes, usedInDialogue, type PoolEntry } from './pool';

export * from './pool';

export const poolDeps: TaskDeps = { store: qaDeps.store, client: qaDeps.client };
/** 내 표현 대화문 줄 수 (약 6~8줄) */
export const POOL_LINE_COUNT = 8;

/** 통합 표현 풀 (AI 호출 없음) */
export async function loadPool(): Promise<PoolEntry[]> {
  const [mine, bookmarks, expressions, mistakes, usage] = await Promise.all([poolStore.listChunks(), bookmarkStore.list(), repos.expressions.list(), mistakeStore.list(), poolStore.usage()]);
  return buildPool({ mine, bookmarks, favorites: expressions, mistakes, usage });
}

export type PoolOutcome = { ok: true; draft: PoolDraft } | { ok: false; code: string; message: string };

/**
 * 고른 표현 → 대화문 (AI 1회 · 표현 모음 → 대화문과 같은 작업 · 가벼운 모델 하루 몫에서).
 * 바로 외우기에 넣지 않고 미리 보기(이 기기의 poolDraft)로 둔다. AI를 쓸 수 없으면 대화문을 지어내지 않는다.
 */
export async function createPoolDialogue(picked: PoolEntry[], opts: { deps?: TaskDeps; onWait?: (note: string) => void; now?: () => Date } = {}): Promise<PoolOutcome> {
  if (picked.length < 1) return { ok: false, code: 'invalid_input', message: '표현을 골라 주세요.' };
  const req = buildNotesRequest(buildPoolNotes(picked), POOL_LINE_COUNT, '');
  if ('error' in req) return { ok: false, code: 'invalid_input', message: req.error };
  const deps = opts.deps ?? poolDeps;
  const out = await runAiTask(`notesdlg:${req.promptVersion}:pool:${createId()}`, () => req, deps, (p) => p.phase === 'processing' && p.note && opts.onWait?.(p.note), undefined, { origin: 'user' });
  if (!out.ok) return { ok: false, code: out.code, message: out.message };
  const at = (opts.now?.() ?? new Date()).toISOString();
  const built = buildNotesDialogue(out.text, req, out.requestId, at, { pool: picked.map((p) => p.text) });
  if (!built.ok) return { ok: false, code: 'invalid_result', message: built.error };
  const draft: PoolDraft = { dialogue: built.dialogue, picked: picked.map((p) => p.key), createdAt: at };
  await poolStore.setDraft(draft);
  return { ok: true, draft };
}

/**
 * ➕ 이 대화문으로 5단계 암기하기 — 외우기(수다 대화문 탭)에 저장하고, 대화문에 실제로 들어간 표현만 '사용함'으로 기록.
 * 대화에 못 들어간 표현은 다음에 다시 뽑힌다.
 */
export async function savePoolDialogue(draft: PoolDraft, pool: PoolEntry[]): Promise<{ dialogueId: string; used: string[] }> {
  const d = draft.dialogue;
  if (!(await repos.dialogues.get(d.id))) await contentStore.addDialogue(d);
  const picked = draft.picked.map((k) => pool.find((e) => e.key === k) ?? { key: k, text: d.sourceExpressions?.[draft.picked.indexOf(k)] ?? k });
  const used = usedInDialogue(d, picked);
  await poolStore.recordUse(picked.filter((p) => used.includes(p.key)).map((p) => ({ key: p.key, text: p.text })), d.id);
  await poolStore.setDraft(null);
  return { dialogueId: d.id, used };
}
