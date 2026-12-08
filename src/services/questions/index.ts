import { bookmarkStore, questionStore } from '@/repositories';
import { qaDeps } from '@/services/qa';
import type { SentenceQuestion } from '@/repositories/questionStore';
import { coachDeps } from '@/services/bookmarks';
import { scheduleExamples } from '@/services/bookmarks/bookmarkCoach';
import type { AskDeps } from './askCoach';

export * from './askCoach';

/** AI 작업 기록은 AI 부가 기록 DB(qa)에, 질문·답은 문장 질문 저장소에 */
export const askDeps: AskDeps = { store: qaDeps.store, client: qaDeps.client, questions: questionStore };

/**
 * ☆ 질문 북마크 켜기·끄기 — 켜면 그 줄도 북마크 복습에 넣는다(그 줄이나 그 줄 일부를 이미 북마크했으면 그대로).
 * 복습할 때 그 줄 아래에 '💭 헷갈렸던 표현'으로 작게 보인다. 끌 때는 북마크 문장은 그대로 둔다.
 */
export async function setQuestionSaved(q: SentenceQuestion, saved: boolean): Promise<{ bookmarkAdded: boolean }> {
  await questionStore.setSaved(q.id, saved);
  if (!saved) return { bookmarkAdded: false };
  // 그 줄(또는 그 줄의 일부)을 이미 북마크했으면 새로 넣지 않는다
  const have = await bookmarkStore.list();
  if (have.some((b) => b.text === q.sentenceEn || (!!q.dialogueId && b.dialogueId === q.dialogueId && b.lineIds.some((l) => q.lineIds.includes(l))))) return { bookmarkAdded: false };
  const r = await bookmarkStore.add({ text: q.sentenceEn, contextEn: q.sentenceEn, contextKo: q.sentenceKo, start: 0, dialogueId: q.dialogueId, dialogueTitle: q.dialogueTitle, lineIds: q.lineIds });
  if (r.result === 'added') scheduleExamples(coachDeps);
  return { bookmarkAdded: r.result === 'added' };
}
