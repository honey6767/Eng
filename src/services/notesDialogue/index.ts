import { contentStore } from '@/repositories';
import { qaDeps } from '@/services/qa';
import { runAiTask, type TaskDeps } from '@/services/ai/taskRunner';
import { createId } from '@/utils/id';
import { buildNotesDialogue, buildNotesRequest } from './notesDialogue';

export * from './notesDialogue';

export const notesDeps: TaskDeps = { store: qaDeps.store, client: qaDeps.client };

export type NotesOutcome = { ok: true; dialogueId: string; unused: string[] } | { ok: false; code: string; message: string };

/**
 * 붙여 넣은 표현 모음 → 대화문 1개 저장 (AI 요청 1회, 가벼운 텍스트 모델 하루 몫에서).
 * AI를 쓸 수 없으면 대화문을 만들지 않는다 (앱이 지어낸 대화문으로 대신하지 않음).
 * 기존 대화문·기록은 건드리지 않고 새 대화문만 추가한다.
 */
export async function createDialogueFromNotes(notes: string, lineCount: number, situationHint: string, opts: { deps?: TaskDeps; onWait?: (note: string) => void; now?: () => Date } = {}): Promise<NotesOutcome> {
  const req = buildNotesRequest(notes, lineCount, situationHint);
  if ('error' in req) return { ok: false, code: 'invalid_input', message: req.error };
  const deps = opts.deps ?? notesDeps;
  // 누를 때마다 새 대화문 (같은 메모로 다시 만들어도 다른 대화)
  const key = `notesdlg:${req.promptVersion}:${createId()}`;
  const out = await runAiTask(key, () => req, deps, (p) => p.phase === 'processing' && p.note && opts.onWait?.(p.note), undefined, { origin: 'user' });
  if (!out.ok) return { ok: false, code: out.code, message: out.message };
  const built = buildNotesDialogue(out.text, req, out.requestId, (opts.now?.() ?? new Date()).toISOString());
  if (!built.ok) return { ok: false, code: 'invalid_result', message: built.error };
  await contentStore.addDialogue(built.dialogue);
  return { ok: true, dialogueId: built.dialogue.id, unused: built.unused };
}
