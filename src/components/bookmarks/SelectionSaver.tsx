import { useEffect, useRef, useState } from 'react';
import { bookmarkStore } from '@/repositories';
import type { BookmarkInput } from '@/repositories/bookmarkStore';
import { expandToWords } from '@/services/bookmarks/bookmarkReview';
import { useToast } from '@/hooks/useToast';
import { scheduleExamples } from '@/services/bookmarks/bookmarkCoach';
import { syncReviewItems } from '@/services/reviewItems';
import { coachDeps } from '@/services/bookmarks';

/**
 * 대화문에서 영어를 드래그(아이패드: 길게 눌러 선택)하면 화면 아래에 '북마크 문장으로 저장' 버튼이 뜬다.
 * - 고를 수 있는 곳: data-bm-en(영어 원문)이 붙은 줄 — 대화문 보기·암기 화면
 * - 한국어 뜻·다른 글자는 빼고 영어만, 단어 중간에서 끊겼으면 단어 끝까지 넓혀서 저장
 * - 여러 줄을 고르면 그 줄들의 영어를 이어서 저장 (뜻도 이어서)
 */

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

export function readSelectionBookmark(): BookmarkInput | null {
  const sel = typeof window !== 'undefined' ? window.getSelection() : null;
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  const ens = [...document.querySelectorAll<HTMLElement>('[data-bm-en]')].filter((el) => range.intersectsNode(el));
  if (!ens.length) return null;

  const texts: string[] = [];
  const contexts: string[] = [];
  const kos: string[] = [];
  const lineIds: string[] = [];
  let start = -1;
  let ctxLen = 0;
  let dialogueId: string | null = null;
  let dialogueTitle = '';
  for (const el of ens) {
    const truth = el.dataset.bmEn ?? '';
    const rendered = el.textContent ?? '';
    // 빈칸 등으로 화면 글자가 원문과 다르면 그 줄 원문 전체를 쓴다
    const same = norm(rendered) === norm(truth);
    const full = same ? rendered : truth;
    let s = 0;
    let e = full.length;
    if (same) {
      if (el.contains(range.startContainer)) {
        const r = document.createRange();
        r.selectNodeContents(el);
        r.setEnd(range.startContainer, range.startOffset);
        s = r.toString().length;
      }
      if (el.contains(range.endContainer)) {
        const r = document.createRange();
        r.selectNodeContents(el);
        r.setEnd(range.endContainer, range.endOffset);
        e = r.toString().length;
      }
    }
    const span = expandToWords(full, s, e);
    if (!span) continue;
    const line = el.closest<HTMLElement>('[data-bm-line]');
    if (start < 0) start = ctxLen + span[0];
    texts.push(full.slice(span[0], span[1]));
    contexts.push(full);
    ctxLen += full.length + 1;
    if (line?.dataset.bmKo) kos.push(line.dataset.bmKo);
    if (line?.dataset.bmLine) lineIds.push(line.dataset.bmLine);
    dialogueId ??= line?.dataset.bmDialogue ?? null;
    if (!dialogueTitle) dialogueTitle = line?.dataset.bmTitle ?? '';
  }
  if (!texts.length) return null;
  return { text: texts.join(' '), contextEn: contexts.join(' '), contextKo: kos.join(' '), start, dialogueId, dialogueTitle, lineIds };
}

export function SelectionSaver() {
  const toast = useToast();
  const [cand, setCand] = useState<BookmarkInput | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saving = useRef(false);

  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const onChange = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => {
        const c = readSelectionBookmark();
        if (c) {
          if (hideTimer.current) clearTimeout(hideTimer.current);
          hideTimer.current = null;
          setCand(c);
        } else if (!hideTimer.current) {
          // 버튼을 누르는 순간 선택이 풀려도 누를 수 있게 잠깐 남겨 둔다
          hideTimer.current = setTimeout(() => {
            hideTimer.current = null;
            setCand(null);
          }, 600);
        }
      }, 150);
    };
    document.addEventListener('selectionchange', onChange);
    return () => {
      document.removeEventListener('selectionchange', onChange);
      if (t) clearTimeout(t);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, []);

  if (!cand) return null;
  const save = async () => {
    if (saving.current) return;
    saving.current = true;
    try {
      const r = await bookmarkStore.add(cand);
      toast(r.result === 'added' ? '북마크 문장에 저장했어요 · 상황 예문도 곧 만들어 둘게요' : '이미 저장한 문장이에요', r.result === 'added' ? 'success' : 'info');
      window.getSelection()?.removeAllRanges();
      setCand(null);
      // 상황 예문 2개 — 연달아 저장하면 한 번에 묶어 요청 (실패하면 북마크 화면의 '예문 만들기'로 다시)
      if (r.result === 'added') scheduleExamples(coachDeps);
      if (r.result === 'added') void syncReviewItems().catch(() => undefined);
    } catch (e) {
      toast(e instanceof Error ? e.message : '저장하지 못했어요.', 'error');
    } finally {
      saving.current = false;
    }
  };
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[7.5rem] z-40 flex justify-center px-4 lg:bottom-10" data-testid="bookmark-bar">
      <button
        type="button"
        className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-semibold text-white shadow-lg"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void save()}
        data-testid="bookmark-save"
      >
        <span aria-hidden>📌</span>
        <span className="shrink-0">북마크 문장으로 저장</span>
        <span className="en min-w-0 truncate font-normal text-white/70" data-testid="bookmark-preview">
          {cand.text}
        </span>
      </button>
    </div>
  );
}
