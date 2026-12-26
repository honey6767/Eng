import type { DialogueProgress, ReviewState, StepResult } from '@/types/models';
import type { SyncTable } from '@/types/syncApi';

/**
 * 두 기기가 같은 레코드를 동시에 바꿨을 때 합치는 규칙 (지우기보다 남기기를 우선 — 기록을 잃지 않게)
 *
 * - 한쪽만 지웠으면: 남아 있는 쪽을 쓴다.
 * - 대화문 진도: 단계 기록은 합치고, 완료 단계·암기 여부는 더 많이 한 쪽으로.
 * - 복습 상태: 더 최근에 공부한 쪽.
 * - 틀린 표현 보관함(appMeta 'mistakeBox')·북마크 문장('reviewBookmarks')·문장 질문('sentenceQuestions')·통합 복습 보관함('reviewItems')·오늘의 수다('chatSessions')·다른 상황 대화문('situPractices')·마무리 훈련('drillSessions')·내 청크('myChunks')·표현 풀 사용 기록('poolUsage')·바로 말하기 기록('speakStats'): 항목별로 더 최근에 바뀐 쪽.
 * - 그 밖: updatedAt이 더 늦은 쪽, 같거나 없으면 서버 쪽.
 */
type Rec = Record<string, unknown>;

const time = (v: unknown) => {
  const n = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(n) ? n : -Infinity;
};

export function mergeRecords(table: SyncTable, local: Rec | null, server: Rec | null): Rec | null {
  if (!local) return server;
  if (!server) return local;
  if (table === 'dialogueProgress') return mergeProgress(local as unknown as DialogueProgress, server as unknown as DialogueProgress) as unknown as Rec;
  if (table === 'reviewStates') return pickReview(local as unknown as ReviewState, server as unknown as ReviewState) as unknown as Rec;
  if (table === 'appMeta' && (local.key === 'mistakeBox' || local.key === 'reviewBookmarks' || local.key === 'bookmarkExamples' || local.key === 'sentenceQuestions' || local.key === 'reviewItems' || local.key === 'chatSessions' || local.key === 'situPractices' || local.key === 'drillSessions' || local.key === 'myChunks' || local.key === 'poolUsage' || local.key === 'speakStats')) return { key: local.key, value: mergeItemMap(local.value, server.value) };
  if (table === 'appMeta') return server;
  return time(local.updatedAt) > time(server.updatedAt) ? local : server;
}

function mergeProgress(a: DialogueProgress, b: DialogueProgress): DialogueProgress {
  const newer = time(a.updatedAt) > time(b.updatedAt) ? a : b;
  const seen = new Set<string>();
  const steps: StepResult[] = [];
  for (const r of [...(a.stepResults ?? []), ...(b.stepResults ?? [])]) {
    const k = `${r.step}|${r.completedAt}|${r.rating}`;
    if (seen.has(k)) continue;
    seen.add(k);
    steps.push(r);
  }
  steps.sort((x, y) => time(x.completedAt) - time(y.completedAt));
  const memorizedAt = [a.memorizedAt, b.memorizedAt].filter((x): x is string => !!x).sort()[0] ?? null;
  return {
    ...newer,
    stepResults: steps,
    highestCompletedStep: Math.max(a.highestCompletedStep ?? 0, b.highestCompletedStep ?? 0) as DialogueProgress['highestCompletedStep'],
    memorized: !!(a.memorized || b.memorized),
    memorizedAt: a.memorized || b.memorized ? memorizedAt : null,
    blankMastery: { ...(a.blankMastery ?? {}), ...(b.blankMastery ?? {}), ...(newer.blankMastery ?? {}) },
  };
}

function pickReview(a: ReviewState, b: ReviewState): ReviewState {
  const ta = time(a.lastStudiedAt);
  const tb = time(b.lastStudiedAt);
  if (ta !== tb) return ta > tb ? a : b;
  return (a.reviewCount ?? 0) > (b.reviewCount ?? 0) ? a : b;
}

/** { version, items: { id: { updatedAt, ... } } } — 항목별로 더 늦게 바뀐 쪽 */
function mergeItemMap(a: unknown, b: unknown): unknown {
  const ia = ((a as { items?: Record<string, Rec> } | null)?.items ?? {}) as Record<string, Rec>;
  const ib = ((b as { items?: Record<string, Rec> } | null)?.items ?? {}) as Record<string, Rec>;
  const items: Record<string, Rec> = { ...ia };
  for (const [id, v] of Object.entries(ib)) {
    const cur = items[id];
    items[id] = !cur || time(v.updatedAt) >= time(cur.updatedAt) ? v : cur;
  }
  return { ...((b as Rec | null) ?? {}), items };
}
