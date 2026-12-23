import { useEffect, useRef, useState } from "react";
import type { Dialogue } from "@/types/models";
import {
  chunkInSentence,
  editDialogueLine,
  LINE_CHUNK_MAX,
  LINE_EN_MAX,
  LINE_KO_MAX,
  LINE_SIMILAR_MAX,
  lineChunks,
  lineEnglish,
  type LineChunkDraft,
} from "@/services/dialogue/lineEdit";
import { Button } from "@/components/ui/Button";

/**
 * ✏️ 대화문 한 줄 고치기 (AI 없음) — 영어 · 한국어 해석 · 빈칸(핵심 Chunk) · 비슷한 표현
 * 저장하면 빈칸 자료까지 다시 계산한 대화문을 돌려준다 (저장은 부르는 쪽에서).
 */
export function LineEditor({
  dialogue,
  lineId,
  onCancel,
  onSave,
}: {
  dialogue: Dialogue;
  lineId: string;
  onCancel: () => void;
  onSave: (d: Dialogue) => Promise<void>;
}) {
  const line = dialogue.lines.find((l) => l.id === lineId)!;
  const [en, setEn] = useState(() => lineEnglish(line));
  const [ko, setKo] = useState(line.korean);
  const [similar, setSimilar] = useState(line.similar ?? "");
  const [chunks, setChunks] = useState<LineChunkDraft[]>(() =>
    lineChunks(dialogue, lineId),
  );
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const enRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const setChunk = (i: number, patch: Partial<LineChunkDraft>) =>
    setChunks((cs) => cs.map((c, k) => (k === i ? { ...c, ...patch } : c)));
  /** 영어 칸에서 고른(드래그한) 부분을 빈칸으로 */
  const addSelected = () => {
    const el = enRef.current;
    const picked = el
      ? en.slice(el.selectionStart, el.selectionEnd).trim()
      : "";
    if (chunks.length >= LINE_CHUNK_MAX) return;
    setChunks((cs) => [...cs, { text: picked, meaningKo: "" }]);
  };
  const save = async () => {
    const r = editDialogueLine(
      dialogue,
      lineId,
      { en, ko, similar, chunks },
      new Date().toISOString(),
    );
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setSaving(true);
    try {
      await onSave(r.dialogue);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="대화 줄 고치기"
        className="max-h-[92dvh] w-full max-w-xl space-y-3 overflow-y-auto rounded-2xl bg-surface p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
        data-testid="line-editor"
      >
        <p className="text-lg font-extrabold">✏️ {line.speaker} 줄 고치기</p>

        <label className="block space-y-1">
          <span className="text-xs font-bold text-subtle">영어 문장</span>
          <textarea
            ref={enRef}
            value={en}
            onChange={(e) => setEn(e.target.value)}
            rows={3}
            maxLength={LINE_EN_MAX}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            className="en w-full rounded-xl border border-line bg-surface px-3 py-2 text-[16px]"
            data-testid="line-edit-en"
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-bold text-subtle">한국어 해석</span>
          <textarea
            value={ko}
            onChange={(e) => setKo(e.target.value)}
            rows={2}
            maxLength={LINE_KO_MAX}
            className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-[16px]"
            data-testid="line-edit-ko"
          />
        </label>

        <div className="space-y-2">
          <p className="text-xs font-bold text-subtle">
            빈칸 표현 (핵심 Chunk) — 5단계 암기에서 먼저 가려져요. 문장 속 글자
            그대로 적어요.
          </p>
          {chunks.map((c, i) => {
            const found = chunkInSentence(en, c.text);
            return (
              <div
                key={i}
                className="grid grid-cols-[1.3fr_1fr_auto] items-center gap-1.5"
                data-testid="line-edit-chunk-row"
              >
                <input
                  value={c.text}
                  onChange={(e) => setChunk(i, { text: e.target.value })}
                  placeholder="문장 속 표현"
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  className={`en h-11 min-w-0 rounded-xl border bg-surface px-2.5 text-[16px] ${c.text && !found ? "border-warn" : "border-line"}`}
                  data-testid="line-edit-chunk"
                  aria-label="빈칸 표현"
                />
                <input
                  value={c.meaningKo}
                  onChange={(e) => setChunk(i, { meaningKo: e.target.value })}
                  placeholder="뜻 (선택)"
                  className="h-11 min-w-0 rounded-xl border border-line bg-surface px-2.5 text-[16px]"
                  data-testid="line-edit-chunk-ko"
                  aria-label="빈칸 표현 뜻"
                />
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setChunks((cs) => cs.filter((_, k) => k !== i))
                  }
                  aria-label="빈칸 표현 빼기"
                  data-testid="line-edit-chunk-del"
                >
                  ✕
                </Button>
                {c.text && !found && (
                  <p className="col-span-3 text-xs text-warn">
                    문장에 없어요 — 위 영어 문장 속 글자 그대로 적어 주세요.
                  </p>
                )}
              </div>
            );
          })}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="soft"
              disabled={chunks.length >= LINE_CHUNK_MAX}
              onClick={addSelected}
              data-testid="line-edit-chunk-add"
            >
              + 빈칸 표현 추가
            </Button>
            <span className="self-center text-xs text-subtle">
              영어 문장에서 드래그해 고른 뒤 누르면 그 부분이 들어가요.
            </span>
          </div>
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-bold text-subtle">
            비슷한 표현 (선택)
          </span>
          <input
            value={similar}
            onChange={(e) => setSimilar(e.target.value)}
            maxLength={LINE_SIMILAR_MAX}
            placeholder="예: I knock out as soon as my head hits the pillow."
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            className="en h-11 w-full rounded-xl border border-line bg-surface px-3 text-[16px]"
            data-testid="line-edit-similar"
          />
        </label>

        {error && (
          <p
            className="rounded-xl bg-warn-soft/60 px-3 py-2 text-sm text-warn"
            data-testid="line-edit-error"
          >
            {error}
          </p>
        )}
        <p className="text-xs text-subtle">
          저장하면 이 대화문의 5단계 암기·복습에 바로 반영돼요. 암기 진도와 복습
          일정은 그대로예요.
        </p>
        <div className="flex justify-end gap-2">
          <Button
            variant="secondary"
            onClick={onCancel}
            data-testid="line-edit-cancel"
          >
            취소
          </Button>
          <Button
            disabled={saving}
            onClick={() => void save()}
            data-testid="line-edit-save"
          >
            {saving ? "저장 중…" : "저장"}
          </Button>
        </div>
      </div>
    </div>
  );
}
