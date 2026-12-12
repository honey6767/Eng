import { drillStore, mistakeStore, repos, reviewItemStore } from '@/repositories';
import type { DrillSession } from '@/repositories/drillStore';
import { qaDeps } from '@/services/qa';
import { runAiTask, type TaskDeps } from '@/services/ai/taskRunner';
import { createId } from '@/utils/id';
import { toDateKey } from '@/utils/date';
import { chunkOfItem } from '@/services/situ/situ';
import { buildDrillCheckRequest, buildDrillSetRequest, contextLines, dialogueChunks, localGrade, localTurns, parseDrillCheck, parseDrillSet, planTurns, ratingOfGrade, type DrillChunk } from './drill';

export * from './drill';

export const drillDeps: TaskDeps = { store: qaDeps.store, client: qaDeps.client };

type Err = { code: string; message: string };

export interface DrillSource {
  kind: 'dialogue' | 'item';
  id: string;
  title: string;
  /** 고를 수 있는 Chunk (앞에서 2개가 기본 선택) */
  candidates: DrillChunk[];
  /** AI에게 보여 줄 오늘 문장 (고른 Chunk에 맞춰 다시 거름) */
  lines: { en: string; ko: string }[];
}

/** 훈련 재료 — 대화문(5단계 완료 화면) 또는 보관함 항목(복습 탭) */
export async function loadDrillSource(q: { dialogue?: string | null; item?: string | null }): Promise<DrillSource | null> {
  if (q.dialogue) {
    const d = await repos.dialogues.get(q.dialogue);
    if (!d) return null;
    const wrong = (await mistakeStore.list()).filter((m) => m.dialogueId === d.id && !m.removedAt && !m.resolvedAt).map((m) => m.text);
    return { kind: 'dialogue', id: d.id, title: d.title, candidates: dialogueChunks(d, wrong), lines: d.lines.map((l) => ({ en: l.segments.map((s) => s.text).join(' '), ko: l.korean })) };
  }
  if (q.item) {
    const it = await reviewItemStore.get(q.item);
    if (!it) return null;
    const texts = [...new Set([chunkOfItem(it), ...it.chunks].filter(Boolean))];
    return { kind: 'item', id: it.id, title: it.sentence, candidates: texts.map((t, i) => ({ text: t, meaningKo: i === 0 ? it.meaning.slice(0, 200) : '' })), lines: [{ en: it.sentence, ko: it.meaning }] };
  }
  return null;
}

/** 오늘 이 재료로 한 훈련 (마지막 것) */
export async function todayDrill(src: Pick<DrillSource, 'kind' | 'id'>, now = new Date()): Promise<DrillSession | null> {
  const today = toDateKey(now);
  const mine = (await drillStore.list()).filter((s) => s.source.kind === src.kind && s.source.id === src.id && s.date === today);
  return mine[mine.length - 1] ?? null;
}

/** 이 대화문으로 오늘 마무리 훈련을 끝냈는지 (암기 화면 표시) */
export async function finishedToday(kind: 'dialogue' | 'item', id: string, now = new Date()): Promise<boolean> {
  return !!(await todayDrill({ kind, id }, now))?.finishedAt;
}

/**
 * 훈련 시작 — 미션 태그는 앱이 정하고 AI가 친구 말·힌트·모범 답을 한 번에 만든다 (AI 1회).
 * AI를 쓸 수 없으면 앱 기본 미션 틀과 힌트로 진행한다 (error에 이유).
 */
export async function startDrill(src: DrillSource, chunks: DrillChunk[], opts: { deps?: TaskDeps; onWait?: (n: string) => void; now?: () => Date } = {}): Promise<{ session: DrillSession; error: Err | null }> {
  const now = opts.now?.() ?? new Date();
  const id = createId();
  const specs = planTurns(chunks.map((c) => c.text), id);
  const context = src.kind === 'item' ? src.lines.map((l) => `${l.en} — ${l.ko}`.slice(0, 400)) : contextLines(src.lines, chunks.map((c) => c.text));
  const req = buildDrillSetRequest(chunks, context, specs);
  const out = await runAiTask(`drillset:${req.promptVersion}:${id}`, () => req, opts.deps ?? drillDeps, (p) => p.phase === 'processing' && p.note && opts.onWait?.(p.note), undefined, { origin: 'user' });
  const parsed = out.ok ? parseDrillSet(out.text, specs) : null;
  const error: Err | null = out.ok ? (parsed ? null : { code: 'invalid_result', message: 'AI 미션을 읽지 못했어요.' }) : { code: out.code, message: out.message };
  const at = now.toISOString();
  const session: DrillSession = {
    id, date: toDateKey(now), source: { kind: src.kind, id: src.id, title: src.title.slice(0, 200) }, chunks,
    topicKo: parsed?.topicKo ?? '', turns: parsed?.turns ?? localTurns(specs), aiMissions: !!parsed,
    answers: [], grade: null, finishedAt: null, createdAt: at, updatedAt: at,
  };
  await drillStore.put(session);
  return { session, error };
}

/** 한 턴 답 저장 (AI 요청 없음) */
export async function saveAnswer(s: DrillSession, index: number, text: string, now = new Date()): Promise<DrillSession> {
  const answers = [...s.answers];
  answers[index] = text.trim();
  const next = { ...s, answers, updatedAt: now.toISOString() };
  await drillStore.put(next);
  return next;
}

/**
 * 끝까지 답하면 한 번에 채점 (AI 1회) → '오늘의 학습 완료' 도장.
 * AI 채점을 못 받으면 앱이 Chunk·연결고리·문장 형태만 확인하고 도장은 그대로 찍는다.
 * 보관함 카드에서 연 훈련은 AI 채점 결과로 그 문장의 복습 기록도 남긴다.
 */
export async function finishDrill(s: DrillSession, opts: { deps?: TaskDeps; onWait?: (n: string) => void; now?: () => Date } = {}): Promise<{ session: DrillSession; error: Err | null }> {
  const deps = opts.deps ?? drillDeps;
  const req = buildDrillCheckRequest(s);
  const key = `drillcheck:${req.promptVersion}:${s.id}`;
  const retryFailed = (await deps.store.getTask(key))?.status === 'failed';
  const out = await runAiTask(key, () => req, deps, (p) => p.phase === 'processing' && p.note && opts.onWait?.(p.note), undefined, { origin: 'user', retryFailed });
  const at = (opts.now?.() ?? new Date()).toISOString();
  const parsed = out.ok ? parseDrillCheck(out.text, s, at) : null;
  const error: Err | null = out.ok ? (parsed ? null : { code: 'invalid_result', message: 'AI 채점을 읽지 못했어요.' }) : { code: out.code, message: out.message };
  const grade = parsed ?? localGrade(s, at);
  const next: DrillSession = { ...s, grade, finishedAt: s.finishedAt ?? at, updatedAt: at };
  await drillStore.put(next);
  if (s.source.kind === 'item' && grade.ai) await reviewItemStore.rate(s.source.id, ratingOfGrade(grade)).catch(() => null);
  return { session: next, error };
}
