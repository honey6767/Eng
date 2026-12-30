import { useState } from 'react';
import { bookmarkStore, poolStore } from '@/repositories';
import { normKey } from '@/repositories/mistakeStore';
import { quickAdd } from '@/repositories/quickAdd';
import { lineSentences } from '@/services/recall/recall';
import { useToast } from '@/hooks/useToast';
import { QuickAddDialog } from '@/components/layout/QuickAdd';

/**
 * 대화문 줄 옆 `+ 내 문장` — 영어 문장 + 그 한국어 뜻을 내 문장(내 청크 리스트)에 바로 담기 (AI 없음)
 * - 여러 문장짜리 줄은 문장마다 버튼 (1카드 = 1문장)
 * - 이미 내 문장에 있으면 `✓ 저장됨`
 * - 문장별 한국어 뜻을 나눌 수 없으면 빠른 추가 창을 채워 열어서 뜻만 다듬고 저장
 * 담은 문장은 내일부터 홈 3단계(한글 보고 영어로) 복습에 섞여 나온다.
 */
export function LineSaveButtons({ en, ko, savedKeys }: { en: string; ko: string; savedKeys: Set<string> }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ en: string; ko: string; note: string } | null>(null);
  const parts = lineSentences(en, ko).filter((p) => normKey(p.en));
  const many = parts.length > 1;

  const save = async (p: { en: string; ko: string | null }) => {
    if (busy) return;
    if (!p.ko) {
      setEdit({ en: p.en, ko: ko.trim(), note: '이 줄은 문장별 뜻을 자동으로 나눌 수 없어요 — 한국어 뜻을 이 문장에 맞게 줄여서 저장해 주세요.' });
      return;
    }
    setBusy(p.en);
    const r = await quickAdd({ pool: poolStore, bookmarks: () => bookmarkStore.list() }, p.en, p.ko, { checkBookmarks: false }).finally(() => setBusy(null));
    if (r.ok) toast('내 문장에 담았어요 · 내일부터 복습에 나와요');
    else if (r.reason === 'in_chunks') toast('이미 내 문장에 있어요');
    else if (r.reason === 'too_long') toast('문장이 너무 길어요 — ＋ 빠른 추가에서 짧게 줄여 담아 주세요');
    else toast('담을 수 없는 문장이에요');
  };

  return (
    <>
      {parts.map((p, i) => {
        const saved = savedKeys.has(normKey(p.en));
        const n = many ? ` ${i + 1}` : '';
        return saved ? (
          <span key={i} className="rounded-full bg-ok-soft px-2.5 py-0.5 text-xs font-bold text-ok" data-testid="line-save" data-state="saved" title={p.en}>
            ✓ 내 문장{n} 저장됨
          </span>
        ) : (
          <button
            key={i}
            type="button"
            onClick={() => void save(p)}
            disabled={busy === p.en}
            data-testid="line-save"
            data-state={p.ko ? 'idle' : 'needs-ko'}
            title={`내 문장에 담기 — ${p.en}`}
            className="rounded-full border border-line px-2.5 py-0.5 text-xs font-bold text-subtle hover:border-brand hover:text-brand disabled:opacity-50"
          >
            + 내 문장{n}
          </button>
        );
      })}
      {edit && <QuickAddDialog initial={edit} checkBookmarks={false} onClose={() => setEdit(null)} />}
    </>
  );
}
