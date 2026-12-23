import { AI_NOTESDLG_PROMPT_VERSION, NOTESDLG_LIMITS, type AiNotesDialogueRequest } from '@/types/aiApi';
import type { Dialogue, DialogueChunkUsage, DialogueLine } from '@/types/models';
import { segmentLine } from '@/services/dialogue/combinedDialogue';
import { buildBlankPlan } from '@/services/prep/packService';

/**
 * 표현 모음 → 대화문 (순수 함수)
 * 붙여 넣은 AI 대화·표현 목록 → AI가 고른 핵심 Chunk + A/B 대화문 → 기존 대화문과 같은 형식(통합 대화문)으로 저장
 * 그래서 5단계 빈칸 암기·드래그 북마크·틀림 표시·복습 게임이 그대로 동작한다.
 */

export const NOTES_LINE_OPTIONS = [8, 10, 12] as const;

export function buildNotesRequest(notes: string, lineCount: number, situationHint: string): AiNotesDialogueRequest | { error: string } {
  const t = notes.replace(/\r\n?/g, '\n').trim();
  if (t.length < NOTESDLG_LIMITS.minChars) return { error: '표현을 조금 더 붙여 넣어 주세요.' };
  if (t.length > NOTESDLG_LIMITS.maxChars) return { error: `너무 길어요. ${NOTESDLG_LIMITS.maxChars.toLocaleString()}자 이내로 줄여 주세요 (지금 ${t.length.toLocaleString()}자).` };
  const n = Math.min(NOTESDLG_LIMITS.maxLines, Math.max(NOTESDLG_LIMITS.minLines, Math.round(lineCount)));
  return { task: 'notesdlg', notes: t, lineCount: n, situationHint: situationHint.trim().slice(0, 200), promptVersion: AI_NOTESDLG_PROMPT_VERSION };
}

const loose = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[‘’‛′]/g, "'").replace(/[“”″]/g, '"');
const txt = (v: unknown, max = 600) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const has = (en: string, phrase: string) => !!phrase && loose(en).includes(loose(phrase));

/** 기본형 표기(~ · A / B)를 대사에서 찾을 수 있는 형태 후보로 */
export function chunkForms(text: string): string[] {
  const alts = text.split(/\s+\/\s+/).map((x) => x.trim()).filter(Boolean);
  const out: string[] = [];
  for (const a of alts) {
    out.push(a);
    // "end up ~ing" → "end up", "I was planning to ~" → "I was planning to"
    const head = a.split(/\s*~/)[0].trim();
    if (head && head.split(/\s+/).length >= 2) out.push(head);
  }
  return [...new Set(out.map((x) => x.replace(/[.?!,]+$/, '').trim()).filter((x) => x.length >= 2))];
}

export type NotesBuild = { ok: true; dialogue: Dialogue; unused: string[] } | { ok: false; error: string };

/** origin=chat — 오늘의 수다를 다듬은 대화문으로 저장할 때 */
export interface FromChat {
  chatId: string;
}

/** origin=pool — 내 표현 풀에서 고른 표현으로 만든 대화문 */
export interface FromPool {
  pool: string[];
}

export function buildNotesDialogue(text: string, req: Pick<AiNotesDialogueRequest, 'notes'>, requestId: string, now: string, from?: FromChat | FromPool): NotesBuild {
  const fromChat = from && 'chatId' in from ? from : undefined;
  const fromPool = from && 'pool' in from ? from : undefined;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'AI 결과를 읽지 못했어요.' };
  }
  const rawChunks = (Array.isArray(raw.chunks) ? (raw.chunks as Record<string, unknown>[]) : [])
    .map((c) => ({ text: txt(c?.text, 120), meaningKo: txt(c?.meaningKo, 200), nuance: txt(c?.nuance, 300), example: { en: txt((c?.example as Record<string, unknown>)?.en, 300), ko: txt((c?.example as Record<string, unknown>)?.ko, 300) } }))
    .filter((c, i, all) => c.text && all.findIndex((x) => loose(x.text) === loose(c.text)) === i)
    .slice(0, 10);
  const rawLines = (Array.isArray(raw.lines) ? (raw.lines as Record<string, unknown>[]) : [])
    .map((l) => ({
      speaker: l?.speaker === 'B' ? ('B' as const) : ('A' as const),
      en: txt(l?.en, 400),
      ko: txt(l?.ko, 400),
      uses: (Array.isArray(l?.chunks) ? (l.chunks as Record<string, unknown>[]) : []).map((u) => ({ text: txt(u?.text, 120), usedAs: txt(u?.usedAs, 160) })).filter((u) => u.text || u.usedAs),
    }))
    .filter((l) => l.en)
    .slice(0, NOTESDLG_LIMITS.maxLines + 4);
  if (rawLines.length < 2) return { ok: false, error: '대화 줄이 너무 적어요. 다시 만들어 주세요.' };
  if (!rawChunks.length) return { ok: false, error: fromChat ? '핵심 표현을 찾지 못했어요. 다시 다듬어 주세요.' : fromPool ? '고른 표현을 대화에 넣지 못했어요. 다시 만들어 주세요.' : '메모에서 핵심 표현을 찾지 못했어요. 표현을 더 붙여 넣어 주세요.' };

  // Chunk마다 대사에서 실제로 나온 형태(usedAs)를 찾는다 — AI가 알려 준 형태 → 기본형 후보 순
  const usages: DialogueChunkUsage[] = [];
  const unused: string[] = [];
  rawChunks.forEach((c, i) => {
    const said = rawLines.flatMap((l) => l.uses.filter((u) => loose(u.text) === loose(c.text)).map((u) => u.usedAs));
    const form = [...said, ...chunkForms(c.text)].find((f) => rawLines.some((l) => has(l.en, f)));
    if (!form) {
      unused.push(c.text);
      return;
    }
    // 대사 속 실제 글자 그대로 (대소문자 포함)
    const line = rawLines.find((l) => has(l.en, form))!;
    const at = loose(line.en).indexOf(loose(form));
    const id = `note-${requestId}-${i + 1}`;
    usages.push({ learningItemId: id, kind: 'core', expressionId: id, text: c.text, usedAs: line.en.slice(at, at + form.length), dayNumber: null, videoId: null, meaningInContext: c.meaningKo, nuance: c.nuance, whyUsed: '', example: c.example });
  });
  if (!usages.length) return { ok: false, error: '고른 표현이 대화에 들어가지 않았어요. 다시 만들어 주세요.' };

  const lines: DialogueLine[] = rawLines.map((l, i) => {
    const uses = usages.filter((u) => has(l.en, u.usedAs)).map((u) => ({ learningItemId: u.learningItemId, usedAs: u.usedAs }));
    return { id: `line-${requestId}-${i}`, order: i + 1, speaker: l.speaker, segments: segmentLine(l.en, uses), korean: l.ko };
  });
  const note = txt(raw.notes, 300);
  const dialogue: Dialogue = {
    id: `${fromChat ? 'dlg-chat' : fromPool ? 'dlg-pool' : 'dlg-notes'}-${requestId}`, createdAt: now, updatedAt: now, kind: 'combined', videoId: null, sourceVideoIds: [], orderInVideo: 0,
    title: txt(raw.title, 60) || (fromChat ? '수다 대화문' : fromPool ? '내 표현 대화문' : '표현 모음 대화문'), situation: txt(raw.situation, 500), lines, expressionIds: [], generatedBy: 'ai',
    compositionNote: [fromChat ? `오늘의 수다를 원어민 표현으로 다듬은 대화문 (핵심 표현 ${usages.length}개)` : fromPool ? `내 표현 풀(내 청크·북마크·틀린 표현)에서 고른 ${fromPool.pool.length}개로 만든 대화문` : `붙여 넣은 표현 모음에서 고른 핵심 표현 ${usages.length}개로 만든 대화문`, unused.length ? `대화에 넣지 못한 표현: ${unused.join(', ')}` : '', note].filter(Boolean).join(' · '),
    isFavorite: false, chunkUsages: usages, sourceDays: [], aiRequestId: requestId,
    ...(fromChat ? { origin: 'chat' as const, sourceChatId: fromChat.chatId } : fromPool ? { origin: 'pool' as const, sourceExpressions: fromPool.pool } : { origin: 'notes' as const, sourceNotes: req.notes }),
    blankPlan: buildBlankPlan(lines, new Set(usages.map((u) => u.learningItemId))),
  };
  return { ok: true, dialogue, unused };
}
