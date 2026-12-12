import { reviewItemStore, situStore } from '@/repositories';
import type { ReviewItem } from '@/repositories/reviewItemStore';
import type { SituPractice } from '@/repositories/situStore';
import { qaDeps } from '@/services/qa';
import { runAiTask, type TaskDeps } from '@/services/ai/taskRunner';
import { createId } from '@/utils/id';
import { hashKey } from '@/services/reviewGame/game';
import { normKey } from '@/repositories/mistakeStore';
import { buildCheckRequest, buildSituRequest, chunkOfItem, localCheck, parseSituCheck, parseSituDialogue, ratingOf } from './situ';

export * from './situ';

export const situDeps: TaskDeps = { store: qaDeps.store, client: qaDeps.client };

type Err = { code: string; message: string };

/** 이 항목으로 한 연습 (최근 것 먼저) */
export async function practicesOf(itemId: string): Promise<SituPractice[]> {
  return (await situStore.list()).filter((p) => p.itemId === itemId).reverse();
}

/**
 * 새 상황 대화 만들기 (AI 요청 1회, 가벼운 텍스트 모델 하루 몫). 전에 연습한 상황은 다시 나오지 않게 알려 준다.
 * AI를 쓸 수 없으면 만들지 않는다 (앱이 지어낸 대화로 대신하지 않음).
 */
export async function startSitu(item: ReviewItem, opts: { deps?: TaskDeps; onWait?: (n: string) => void; now?: () => Date } = {}): Promise<{ ok: true; practice: SituPractice } | ({ ok: false } & Err)> {
  const chunk = chunkOfItem(item);
  const before = await practicesOf(item.id);
  const req = buildSituRequest(item, chunk, before.map((p) => p.situationKo).reverse());
  const out = await runAiTask(`situdlg:${req.promptVersion}:${item.id}:${createId()}`, () => req, opts.deps ?? situDeps, (p) => p.phase === 'processing' && p.note && opts.onWait?.(p.note), undefined, { origin: 'user' });
  if (!out.ok) return { ok: false, code: out.code, message: out.message };
  const parsed = parseSituDialogue(out.text, chunk);
  if (!parsed) return { ok: false, code: 'invalid_result', message: 'AI가 만든 대화를 읽지 못했어요. 다시 만들어 주세요.' };
  const at = (opts.now?.() ?? new Date()).toISOString();
  const practice: SituPractice = { id: createId(), itemId: item.id, chunk, meaningKo: item.meaning, sentence: item.sentence, ...parsed, checks: [], createdAt: at, updatedAt: at };
  await situStore.put(practice);
  return { ok: true, practice };
}

/**
 * 내 답 첨삭 (AI 요청 1회). AI 첨삭을 받으면 결과로 보관함 복습 기록도 남긴다(자연스러움 → 통과 · 조금 어색 → 겨우 · 틀림 → 다시).
 * AI를 쓸 수 없으면 표현을 썼는지만 앱이 확인하고 모범 답을 보여 준다 (복습 기록은 남기지 않음).
 */
export async function checkSitu(p: SituPractice, answer: string, opts: { deps?: TaskDeps; onWait?: (n: string) => void; now?: () => Date } = {}): Promise<{ practice: SituPractice; error: Err | null }> {
  const text = answer.trim();
  const req = buildCheckRequest(p, text);
  const deps = opts.deps ?? situDeps;
  const key = `situcheck:${req.promptVersion}:${p.id}:${hashKey([normKey(text)])}`;
  const retryFailed = (await deps.store.getTask(key))?.status === 'failed';
  const out = await runAiTask(key, () => req, deps, (x) => x.phase === 'processing' && x.note && opts.onWait?.(x.note), undefined, { origin: 'user', retryFailed });
  const at = (opts.now?.() ?? new Date()).toISOString();
  let error: Err | null = null;
  let check = out.ok ? parseSituCheck(out.text, text, at) : null;
  if (!out.ok) error = { code: out.code, message: out.message };
  else if (!check) error = { code: 'invalid_result', message: 'AI 첨삭을 읽지 못했어요.' };
  if (!check) check = localCheck(p, text, at);
  const next: SituPractice = { ...p, checks: [...p.checks, check], updatedAt: at };
  await situStore.put(next);
  if (check.ai && check.verdict) await reviewItemStore.rate(p.itemId, ratingOf(check.verdict)).catch(() => null);
  return { practice: next, error };
}
