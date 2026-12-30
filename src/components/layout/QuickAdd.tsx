import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { bookmarkStore, poolStore } from '@/repositories';
import { MY_CHUNK_KO_MAX, MY_CHUNK_MAX } from '@/repositories/poolStore';
import { quickAdd } from '@/repositories/quickAdd';
import { useToast } from '@/hooks/useToast';
import { Button } from '@/components/ui/Button';
import { SaveMineButton } from '@/components/mine/SaveMineButton';
import { addKoMemo, clearSavedMemos, MEMO_KO_MAX, pendingMemos, removeKoMemo, translateMemos, updateKoMemo, useMemos } from '@/services/quickRecord';

/**
 * ＋ 빠른 기록 (어느 화면에서나 · 상단에 항상)
 * - 🤔 영어로 뭐라 하지? : 한국어 말만 빠르게 모아 두기(AI 없음, 이 기기에만) → ✨ 한 번에 영어로(AI 1회) → 마음에 드는 것만 `+ 내 문장`
 * - ✏️ 직접 입력 : 영어 + 한국어 뜻 → 내 문장(내 청크 리스트)에 바로 저장
 * 저장은 모두 내 문장 한 곳 → 내일부터 홈 3단계(한글 보고 영어로) 복습에 섞여 나온다.
 */
export function QuickAddButton({ testId = 'quick-add', className = '', wide = false }: { testId?: string; className?: string; wide?: boolean }) {
  const [open, setOpen] = useState(false);
  const pending = pendingMemos(useMemos()).length;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`relative inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-full border border-brand/40 bg-surface px-3.5 text-sm font-bold text-brand transition hover:bg-brand-soft ${wide ? 'w-full' : ''} ${className}`}
        aria-label="빠른 기록 열기"
        title="빠른 기록 — 생각난 말·표현 바로 적기"
        data-testid={testId}
      >
        <span className="text-lg leading-none">＋</span> 빠른 기록
        {pending > 0 && (
          <span className="absolute -top-1.5 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-brand px-1 text-[11px] text-white" data-testid={`${testId}-badge`} aria-label={`영어로 바꿀 메모 ${pending}개`}>
            {pending}
          </span>
        )}
      </button>
      {open && <QuickRecordSheet onClose={() => setOpen(false)} />}
    </>
  );
}

type Tab = 'memo' | 'direct';
const TAB_KEY = 'mes:quickTab';
const readTab = (): Tab => {
  try {
    return localStorage.getItem(TAB_KEY) === 'direct' ? 'direct' : 'memo';
  } catch {
    return 'memo';
  }
};

function Sheet({ onClose, title, children, testId }: { onClose: () => void; title: string; children: React.ReactNode; testId: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  // 상단 바(backdrop-blur) 안에서 열리면 fixed 위치가 바에 묶이므로 body로 꺼내 그린다
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="pb-safe max-h-[88dvh] w-full max-w-lg space-y-3 overflow-y-auto rounded-t-3xl bg-surface p-5 shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
        data-testid={testId}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** ＋ 빠른 기록 창 — 탭 2개 (마지막으로 쓴 탭을 기억) */
export function QuickRecordSheet({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>(readTab);
  const pick = (t: Tab) => {
    setTab(t);
    try {
      localStorage.setItem(TAB_KEY, t);
    } catch {
      /* 기억 못 해도 괜찮음 */
    }
  };
  return (
    <Sheet onClose={onClose} title="빠른 기록" testId="quick-add-dialog">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold">＋ 빠른 기록</h2>
        <button type="button" onClick={onClose} className="grid size-9 place-items-center rounded-full text-xl text-subtle hover:bg-canvas" aria-label="닫기" data-testid="quick-add-close">
          ×
        </button>
      </div>
      <div role="tablist" aria-label="기록 방식" className="grid grid-cols-2 gap-1 rounded-2xl bg-canvas p-1">
        {(
          [
            ['memo', '🤔 영어로 뭐라 하지?'],
            ['direct', '✏️ 청크/문장 직접 입력'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => pick(id)}
            data-testid={`quick-tab-${id}`}
            className={`h-10 rounded-xl px-2 text-sm font-bold transition ${tab === id ? 'bg-surface text-brand shadow-sm' : 'text-muted'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'memo' ? <MemoTab /> : <DirectForm onDone={onClose} />}
    </Sheet>
  );
}

/** 🤔 영어로 뭐라 하지? — 한국어 메모 모으기 → 한 번에 영어로 → `+ 내 문장` */
function MemoTab() {
  const memos = useMemos();
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const todo = pendingMemos(memos);
  const saved = memos.filter((m) => m.savedAt).length;
  useEffect(() => inputRef.current?.focus(), []);

  const add = () => {
    const r = addKoMemo(text);
    if (r.added) {
      setText('');
      setMsg('');
    } else setMsg(r.reason === 'exists' ? '이미 모아 둔 말이에요.' : r.reason === 'too_long' ? `한 메모는 ${MEMO_KO_MAX}자까지예요.` : '');
    inputRef.current?.focus();
  };
  const translate = async () => {
    setBusy(true);
    setMsg('');
    const r = await translateMemos({ onWait: setWait }).finally(() => {
      setBusy(false);
      setWait('');
    });
    setMsg(r.ok ? '' : r.message);
  };

  return (
    <div className="space-y-3" data-testid="memo-tab">
      <p className="text-sm text-muted">하고 싶었는데 영어로 몰랐던 말을 한국어로 적어 두세요. AI 없이 이 기기에 차곡차곡 모여요.</p>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setMsg('');
          }}
          maxLength={MEMO_KO_MAX + 20}
          placeholder="예: 오늘은 여기까지 하자"
          className="h-11 min-w-0 flex-1 rounded-xl border border-line-strong px-3 text-base outline-none focus:border-brand"
          data-testid="memo-input"
          aria-label="한국어로 하고 싶은 말"
        />
        <Button type="submit" disabled={!text.trim()} data-testid="memo-add">
          담기
        </Button>
      </form>
      {msg && (
        <p className="rounded-xl bg-info-soft px-3 py-2 text-sm text-info" role="status" data-testid="memo-msg">
          {msg}
        </p>
      )}
      {memos.length > 0 ? (
        <ul className="space-y-2" data-testid="memo-list">
          {memos.map((m) => (
            <li key={m.id} className={`rounded-2xl border px-3 py-2.5 ${m.en ? 'border-brand/30 bg-brand-soft/40' : 'border-line'}`} data-testid="memo-item" data-state={m.savedAt ? 'saved' : m.en ? 'translated' : 'pending'}>
              <div className="flex items-start gap-2">
                <p className="min-w-0 flex-1 text-[15px] font-semibold" data-testid="memo-ko">
                  {m.ko}
                </p>
                <button type="button" onClick={() => removeKoMemo(m.id)} className="shrink-0 rounded-full px-2 text-subtle hover:text-danger" aria-label={`메모 지우기: ${m.ko}`} data-testid="memo-remove">
                  ×
                </button>
              </div>
              {m.en !== undefined && (
                <div className="mt-2 space-y-1.5">
                  <input
                    value={m.en}
                    onChange={(e) => updateKoMemo(m.id, { en: e.target.value })}
                    disabled={!!m.savedAt}
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    className="en h-10 w-full rounded-xl border border-line bg-surface px-3 text-[15px] outline-none focus:border-brand disabled:opacity-80"
                    data-testid="memo-en"
                    aria-label="영어 (고쳐도 돼요)"
                  />
                  {m.noteKo && <p className="text-xs text-muted">{m.noteKo}</p>}
                  <div className="flex justify-end">
                    {m.savedAt ? (
                      <span className="rounded-full bg-ok-soft px-2.5 py-1 text-xs font-bold text-ok" data-testid="memo-saved">
                        ✓ 내 문장에 저장됨
                      </span>
                    ) : (
                      <SaveMineButton en={m.en} ko={m.ko} label="+ 내 문장" size="sm" className="h-8! px-3! text-xs!" testId="memo-save" onSaved={() => updateKoMemo(m.id, { savedAt: new Date().toISOString() })} />
                    )}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl bg-canvas px-3 py-4 text-center text-sm text-subtle" data-testid="memo-empty">
          아직 모은 말이 없어요.
        </p>
      )}
      <div className="space-y-1.5 border-t border-line pt-3">
        <Button className="w-full" disabled={busy || todo.length === 0} onClick={() => void translate()} data-testid="memo-translate">
          {busy ? '영어로 바꾸는 중…' : `✨ 모아둔 말 한 번에 영어로 바꾸기 (AI 1회)${todo.length ? ` · ${todo.length}개` : ''}`}
        </Button>
        {wait && <p className="text-center text-xs text-subtle">{wait}</p>}
        <p className="text-center text-xs text-subtle">한 번에 최대 10개 · 바꾼 영어는 고쳐서 저장해도 돼요</p>
        {saved > 0 && (
          <button type="button" onClick={clearSavedMemos} className="mx-auto block text-xs font-bold text-subtle underline" data-testid="memo-clear-saved">
            저장한 메모 {saved}개 목록에서 정리
          </button>
        )}
      </div>
    </div>
  );
}

/** ✏️ 직접 입력 — 영어 + 한국어 뜻 → 내 문장 (1카드 = 1문장 · 중복 막기 · 뜻 필수) */
function DirectForm({ onDone, initial, checkBookmarks = true, onSaved }: { onDone: () => void; initial?: { en: string; ko: string; note?: string }; checkBookmarks?: boolean; onSaved?: () => void }) {
  const toast = useToast();
  const [en, setEn] = useState(initial?.en ?? '');
  const [ko, setKo] = useState(initial?.ko ?? '');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const enRef = useRef<HTMLTextAreaElement>(null);
  const koRef = useRef<HTMLInputElement>(null);
  const focusKo = !!initial;
  useEffect(() => {
    if (focusKo) koRef.current?.focus();
    else enRef.current?.focus();
  }, [focusKo]);

  const save = async () => {
    if (!ko.trim()) {
      setMsg(initial ? '한국어 뜻이 있어야 복습할 수 있어요 — 이 문장의 뜻만 남겨 주세요.' : '한국어 뜻을 적어 주세요 — 내일부터 한국어를 보고 영어로 꺼내는 복습에 쓰여요.');
      koRef.current?.focus();
      return;
    }
    setBusy(true);
    const r = await quickAdd({ pool: poolStore, bookmarks: () => bookmarkStore.list() }, en, ko, { checkBookmarks });
    setBusy(false);
    if (r.ok) {
      toast('내 문장에 저장했어요 · 내일부터 복습에 나와요');
      onSaved?.();
      onDone();
      return;
    }
    setMsg(
      r.reason === 'in_chunks'
        ? `이미 내 문장에 있어요 (${r.text}) — 따로 저장하지 않았어요.`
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
    <div className="space-y-3" data-testid="direct-tab">
      <p className="text-sm text-muted">{initial?.note ?? '좋은 표현이나 문장을 발견하면 뜻과 함께 바로 내 문장에 담아요.'}</p>
      <label className="block text-sm font-semibold">
        영어 (청크 또는 한 문장)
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
        한국어 뜻 <span className="font-normal text-subtle">(필수 · 상황·뉘앙스 메모 가능)</span>
        <input
          ref={koRef}
          value={ko}
          onChange={(e) => {
            setKo(e.target.value);
            setMsg('');
          }}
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
        <Button variant="secondary" onClick={onDone} data-testid="quick-add-cancel">
          닫기
        </Button>
        <Button disabled={busy || !en.trim()} onClick={() => void save()} data-testid="quick-add-save">
          + 내 문장에 저장
        </Button>
      </div>
    </div>
  );
}

/** 직접 입력 창만 (대화문 줄 담기에서 뜻을 다듬을 때 — 미리 채워 열기) */
export function QuickAddDialog({ onClose, initial, checkBookmarks = true, onSaved }: { onClose: () => void; initial?: { en: string; ko: string; note?: string }; checkBookmarks?: boolean; onSaved?: () => void }) {
  return (
    <Sheet onClose={onClose} title="내 문장에 담기" testId="quick-add-dialog">
      <h2 className="text-lg font-bold">＋ 내 문장에 담기</h2>
      <DirectForm onDone={onClose} initial={initial} checkBookmarks={checkBookmarks} onSaved={onSaved} />
    </Sheet>
  );
}
