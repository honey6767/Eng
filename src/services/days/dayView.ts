import type { Dialogue, KeySentence, LearningItem } from '@/types/models';
import { daySourceSentences, excludedDaySentences, includedDaySentences, isSubtitleNumbered, originalCandidatesOf, userSentencesOf } from './daySeries';

/** 'dayuser:<영상>' 요청 기록에서 읽은 것 (appMeta 'aiTasks' — 기존 형식 그대로, 읽기만) */
export interface DayUserRequestRecord {
  requestId: string;
  sentences: { number: number; text: string }[];
}

export type DayViewMode = 'old_ai' | 'user' | 'none';

const linksOf = (i: LearningItem) => [i.sentenceId, ...(i.occurrences ?? []).map((o) => o.sentenceId)].filter((x): x is string => !!x);

/**
 * Day 영상 화면 구성 (저장 데이터는 읽기만)
 * - none: 아직 Day 자료 없음 → 영상 원문 후보(기본 포함)·직접 넣은 문장으로 만들기, 예전 AI 자료는 접어서 참고로
 * - user: 'Day 자료 만들기'로 만든 자료(영상 원문 후보 + 직접 넣은 문장) → 그 자료만 위에(요청 때 번호), 예전 AI 자료는 접어서 참고로
 * - old_ai: 그 밖의 기존 Day 자료(예전 pack·daypack 방식) → 예전 화면 그대로 (접거나 번호를 바꾸지 않음)
 *
 * user 판단: 'dayuser' 요청 기록의 요청 식별자가 Day 대화문(dlg-day-<요청 식별자>)과 같거나,
 *            기록이 없을 때는 자료가 사용자 문장에만 연결돼 있을 때. 애매하면 old_ai(아무것도 접지 않음).
 */
/** Day 자료 하나(현재 또는 보관)의 화면 정보 — 그 자료를 만든 요청 기록의 번호, 연결한 문장·학습 항목 */
export interface DayMaterialView {
  dialogue: Dialogue;
  /** 이 자료를 만든 요청 식별자 (dlg-day-<요청 id>) */
  requestId: string | null;
  /** 이 자료를 만든 요청 기록을 찾았음 (번호를 요청 때 그대로) */
  fromRecord: boolean;
  /** 문장 id → 이 자료의 번호 */
  numbering: Map<string, number>;
  /** 이 자료가 만든 학습 항목 */
  items: LearningItem[];
  /** 이 자료(대화 줄·학습 항목)가 연결한 문장 id */
  refs: string[];
  /** 이 자료의 문장 수 (요청 기록이 있으면 그때 보낸 수, 없으면 연결한 문장 수) */
  savedSentenceCount: number;
}

const requestIdOf = (d: Dialogue) => (d.id.startsWith('dlg-day-') ? d.id.slice('dlg-day-'.length) : null);

/**
 * 자료의 문장 번호: 이 자료를 만든 요청의 번호 그대로 (자료를 만든 뒤 문장을 더하거나 빼도 밀리지 않게).
 * 자료가 실제로 연결한 문장을 먼저 찾는다 — 뺀 문장이어도 이 자료가 연결했다면 그 문장 (자료가 있어도 새 재료를 위해 빼기를 바꿀 수 있으므로),
 * 그다음 지금 재료(영상 원문 후보 + 사용자 문장 중 빼지 않은 것)에서 같은 글자
 */
function materialViewOf(dlg: Dialogue, sentences: KeySentence[], items: LearningItem[], records: DayUserRequestRecord[], excluded: ReadonlySet<string>): DayMaterialView {
  const requestId = requestIdOf(dlg);
  const reqItems = requestId ? items.filter((i) => i.contentRequestId === requestId) : [];
  const refs = [...dlg.lines.map((l) => l.sourceSentenceId).filter((x): x is string => !!x), ...reqItems.flatMap(linksOf)];
  const record = requestId ? records.find((r) => r.requestId === requestId) ?? null : null;
  const numbering = new Map<string, number>();
  if (record) {
    const used = new Set<string>();
    const refSet = new Set(refs);
    const linked = sentences.filter((s) => refSet.has(s.id));
    const source = daySourceSentences(sentences).filter((s) => !excluded.has(s.id) && !refSet.has(s.id));
    const pool = [...linked, ...source];
    for (const x of record.sentences) {
      const s = pool.find((m) => !used.has(m.id) && m.english === x.text);
      if (s) {
        used.add(s.id);
        numbering.set(s.id, x.number);
      }
    }
  }
  const sentenceIds = new Set(sentences.map((s) => s.id));
  const savedSentenceCount = record ? record.sentences.length : new Set(refs.filter((id) => sentenceIds.has(id))).size;
  return { dialogue: dlg, requestId, fromRecord: !!record, numbering, items: reqItems, refs, savedSentenceCount };
}

/**
 * Day 영상 화면 구성 (저장 데이터는 읽기만)
 * - none: 아직 Day 자료 없음 → 영상 원문 후보(기본 포함)·직접 넣은 문장으로 만들기, 예전 AI 자료는 접어서 참고로
 * - user: 'Day 자료 만들기'로 만든 자료(영상 원문 후보 + 직접 넣은 문장) → 그 자료만 위에(요청 때 번호), 예전 AI 자료는 접어서 참고로
 * - old_ai: 그 밖의 기존 Day 자료(예전 pack·daypack 방식) → 예전 화면 그대로 (접거나 번호를 바꾸지 않음)
 * 현재 자료 = 보관 표시가 없는 Day 대화문. 보관 자료(archived)는 따로 돌려준다 (각자 자기 요청 기록의 번호)
 *
 * user 판단: 'dayuser' 요청 기록의 요청 식별자가 Day 대화문(dlg-day-<요청 식별자>)과 같거나,
 *            기록이 없을 때는 자료가 사용자 문장에만 연결돼 있을 때. 애매하면 old_ai(아무것도 접지 않음).
 */
export function dayViewOf(sentences: KeySentence[], items: LearningItem[], dialogues: Dialogue[], records: DayUserRequestRecord | DayUserRequestRecord[] | null, excluded: ReadonlySet<string> = new Set()) {
  const recs = Array.isArray(records) ? records : records ? [records] : [];
  // 예전 AI 문장(참고용으로 접어 두는 것) — 자막의 번호 문장은 Day 핵심 문장이므로 넣지 않는다
  const aiSentences = sentences.filter((s) => s.origin === 'ai_extracted' && !isSubtitleNumbered(s));
  const mine = userSentencesOf(sentences);
  const mineIds = new Set(mine.map((s) => s.id));
  const aiIds = new Set(aiSentences.map((s) => s.id));
  const dayDialogues = dialogues.filter((d) => d.kind === 'original' && d.generatedBy === 'ai');
  const dlg = dayDialogues.find((d) => !d.archivedAt);
  const cur = dlg ? materialViewOf(dlg, sentences, items, recs, excluded) : null;
  const archived = dayDialogues
    .filter((d) => !!d.archivedAt)
    .sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? ''))
    .map((d) => materialViewOf(d, sentences, items, recs, excluded));
  const reqId = cur?.requestId ?? null;
  const refs = cur?.refs ?? [];
  const usesMine = refs.some((id) => mineIds.has(id));
  const usesAi = refs.some((id) => aiIds.has(id)) || (!!reqId && aiSentences.some((s) => s.contentRequestId === reqId));
  const fromRecord = !!cur?.fromRecord;
  const mode: DayViewMode = !dlg ? 'none' : fromRecord || (usesMine && !usesAi) ? 'user' : 'old_ai';
  const userItems = mode === 'user' && cur ? cur.items : [];
  const userItemIds = new Set(userItems.map((i) => i.id));
  const archivedItemIds = new Set(archived.flatMap((a) => a.items.map((i) => i.id)));
  // 기록이 없으면 Day 자료에 쓰는 문장(뺀 문장 제외)의 지금 순서
  let numbering = cur && cur.numbering.size ? cur.numbering : new Map<string, number>();
  if (!numbering.size) numbering = new Map(includedDaySentences(sentences, excluded).map((s, i) => [s.id, i + 1]));
  // 기존 저장 자료의 문장 수 (새 Day 자료 재료 수와 다름). 자료가 없으면 null
  const savedSentenceCount = cur ? cur.savedSentenceCount : null;
  // 선정 취소 보호: 이 영상의 Chunk가 연결한 사용자 문장 (대화 원문 출처는 서비스가 직접 확인)
  const linkedIds = new Set(items.flatMap(linksOf).filter((id) => mineIds.has(id)));
  return {
    mode, hasMaterial: !!dlg, current: cur, archived, savedSentenceCount, aiSentences, userItems,
    // 예전 AI 자료(참고): 현재·보관 Day 자료의 항목은 뺀다 (보관 자료는 따로 보여 줌)
    oldItems: items.filter((i) => !userItemIds.has(i.id) && !archivedItemIds.has(i.id)),
    numbering, linkedIds, excludedSentences: excludedDaySentences(sentences, excluded), candidates: originalCandidatesOf(sentences),
  };
}

/** appMeta 'aiTasks'의 'dayuser:<영상>' 기록 → DayUserRequestRecord (형식이 다르면 null) */
export function dayUserRecordOf(task: { requestId?: unknown; body?: unknown } | null | undefined): DayUserRequestRecord | null {
  const body = task?.body as { task?: unknown; sentences?: unknown } | undefined;
  if (!task || typeof task.requestId !== 'string' || !body || body.task !== 'daypack' || !Array.isArray(body.sentences)) return null;
  const sentences = (body.sentences as { number?: unknown; text?: unknown }[]).filter((x) => typeof x?.number === 'number' && typeof x?.text === 'string').map((x) => ({ number: x.number as number, text: x.text as string }));
  return { requestId: task.requestId, sentences };
}

/** 이 영상의 Day 자료 요청 기록들 (처음 만들기 'dayuser:<영상>' · 다시 만들기 'dayuser:<영상>#job:<작업>') → 요청 기록 목록 */
export function dayUserRecordsOf(tasks: Record<string, { requestId?: unknown; body?: unknown }>, videoId: string): DayUserRequestRecord[] {
  return Object.entries(tasks)
    .filter(([k]) => k === `dayuser:${videoId}` || k.startsWith(`dayuser:${videoId}#`))
    .map(([, t]) => dayUserRecordOf(t))
    .filter((r): r is DayUserRequestRecord => !!r);
}
