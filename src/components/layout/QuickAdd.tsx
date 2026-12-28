import { useEffect, useRef, useState } from 'react';
import { bookmarkStore, poolStore } from '@/repositories';
import { MY_CHUNK_KO_MAX, MY_CHUNK_MAX } from '@/repositories/poolStore';
import { quickAdd } from '@/repositories/quickAdd';
import { useToast } from '@/hooks/useToast';
import { Button } from '@/components/ui/Button';

/** ＋ 빠른 표현 추가 (어느 화면에서나) — 영어 + 한국어 뜻 → 내 청크 리스트 */
export function QuickAddButton({ testId = 'quick-add', className = '' }: { testId?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`grid size-9 shrink-0 place-items-center rounded-full border border-line bg-surface text-xl leading-none text-muted transition hover:border-brand hover:text-brand ${className}`}
        aria-label="빠른 표현 추가"
        title="빠른 표현 추가 (내 청크에 저장)"
        data-testid={testId}
      >
        +
      </button>
      {open && <QuickAddDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function QuickAddDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [en, setEn] = useState('');
  const [ko, setKo] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const enRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    enRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const save = async () => {
    setBusy(true);
    const r = await quickAdd({ pool: poolStore, bookmarks: () => bookmarkStore.list() }, en, ko);
    setBusy(false);
    if (r.ok) {
      toast(`내 청크에 저장했어요 · ${r.en}`);
      onClose();
      return;
    }
    setMsg(
      r.reason === 'in_chunks'
        ? `이미 내 청크에 있어요 (${r.text}) — 따로 저장하지 않았어요.`
        : r.reason === 'in_bookmarks'
          ? `이미 북마크에 있어요 (${r.text}) — 따로 저장하지 않았어요.`
          : r.reason === 'multi'
            ? '한 카드에는 한 문장만 저장해요 — 문장을 나눠서 하나씩 저장해 주세요.'
            : r.reason === 'too_long'
            ? `영어는 ${MY_CHUNK_MAX}자까지 저장할 수 있어요.`
            : '영어 표현을 적어 주세요.',
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="quick-add-title" className="w-full max-w-md space-y-3 rounded-2xl bg-surface p-5 shadow-xl" onClick={(e) => e.stopPropagation()} data-testid="quick-add-dialog">
        <div>
          <h2 id="quick-add-title" className="text-lg font-bold">
            ＋ 빠른 표현 추가
          </h2>
          <p className="text-sm text-muted">좋은 표현이나 문장을 발견하면 바로 내 청크 리스트에 담아요.</p>
        </div>
        <label className="block text-sm font-semibold">
          영어 (청크 또는 완성 문장)
          <textarea
            ref={enRef}
            value={en}
            onChange={(e) => {
              setEn(e.target.value);
              setMsg('');
            }}
            rows={2}
            maxLength={MY_CHUNK_MAX + 20}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            placeholder="예: call it a day / I'm running a bit behind."
            className="en mt-1 w-full rounded-xl border border-line-strong px-3 py-2 text-base font-normal outline-none focus:border-brand"
            data-testid="quick-add-en"
          />
        </label>
        <label className="block text-sm font-semibold">
          한국어 뜻 <span className="font-normal text-subtle">(상황·뉘앙스 메모 가능)</span>
          <input
            value={ko}
            onChange={(e) => setKo(e.target.value)}
            maxLength={MY_CHUNK_KO_MAX}
            placeholder="예: 오늘은 여기까지 하다"
            className="mt-1 h-11 w-full rounded-xl border border-line-strong px-3 text-base font-normal outline-none focus:border-brand"
            data-testid="quick-add-ko"
          />
        </label>
        {msg && (
          <p className="rounded-xl bg-info-soft px-3 py-2 text-sm text-info" role="status" data-testid="quick-add-msg">
            {msg}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} data-testid="quick-add-cancel">
            닫기
          </Button>
          <Button disabled={busy || !en.trim()} onClick={() => void save()} data-testid="quick-add-save">
            내 청크에 저장
          </Button>
        </div>
      </div>
    </div>
  );
}
