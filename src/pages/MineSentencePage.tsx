import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { poolStore } from '@/repositories';
import { normKey } from '@/repositories/mistakeStore';
import { loadTodayChunks, usedChunk } from '@/services/speak';
import { checkMySentence, type SentFeedback } from '@/services/bookmarks/bookmarkCoach';
import { coachDeps } from '@/services/bookmarks';
import { useLiveData } from '@/hooks/useLiveData';
import { toDateKey } from '@/utils/date';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Loading } from '@/components/ui/Loading';
import { SaveMineButton } from '@/components/mine/SaveMineButton';
import { AskPanel } from '@/components/questions/AskPanel';
import { drawKoPractice, loadPracticeSet, type PracticeSet } from '@/services/quickRecord';
import { PREPARED_PAGE, preparedPractice } from '@/services/quickRecord/prepared';

const PICK_MAX = 2;
const field = 'w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-[16px] focus:border-brand focus:outline-none';

/**
 * ✍️ 내 문장 만들기 — 두 가지 모드
 * - 🎯 연습 모드(기본): 오늘 표현(선택 0~2개)의 준비된 예문이 바로(AI 0회) → 영어로 떠올려 보고 정답 확인 → 살짝 고쳐 `+ 내 문장`.
 *   더 하고 싶을 때만 AI 예문 3개(1회)
 * - ✍️ 직접 모드: 하고 싶은 말(한국어) → 영어로 써 보기 → AI 교정(1회) → 원클릭 저장
 * 저장한 문장은 모두 내 문장(누적 복습함) → 내일부터 홈 3단계 복습. 한국어 메모 모으기는 상단 ＋ 빠른 기록에서.
 */
export function MineSentencePage() {
  const today = useLiveData(() => loadTodayChunks(6), []);
  const saved = useLiveData(async () => {
    const day = toDateKey(new Date());
    const all = await poolStore.listChunks();
    return { total: all.length, today: all.filter((c) => toDateKey(new Date(c.createdAt)) === day).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
  }, []);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [ko, setKo] = useState('');
  const [en, setEn] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fb, setFb] = useState<SentFeedback | null>(null);
  const [fixEn, setFixEn] = useState('');
  const [fixKo, setFixKo] = useState('');
  const [ask, setAsk] = useState(false);
  const [params, setParams] = useSearchParams();
  const mode = params.get('mode') === 'direct' ? 'direct' : 'practice';
  const setMode = (m: 'practice' | 'direct') => setParams(m === 'direct' ? { mode: 'direct' } : {}, { replace: true });

  useEffect(() => {
    if (today && picked === null) setPicked(today.chunks.slice(0, 1).map((c) => c.chunk));
  }, [today, picked]);
  if (!today || !saved || picked === null) return <Loading />;

  const toggle = (c: string) => setPicked((p) => (p!.includes(c) ? p!.filter((x) => x !== c) : p!.length >= PICK_MAX ? [...p!.slice(1), c] : [...p!, c]));
  const check = async () => {
    if (!en.trim() || busy) return;
    setBusy(true);
    setError(null);
    const r = await checkMySentence(coachDeps, { id: `mine|${normKey(picked.join(' '))}`, text: picked.join(' / ') || '(자유 문장)', contextKo: ko }, en).finally(() => setBusy(false));
    if (!r.ok) return setError(r.message);
    setFb(r.feedback);
    setFixEn(r.feedback.corrected || en.trim());
    setFixKo(ko.trim());
    setAsk(false);
  };
  const another = () => {
    setEn('');
    setKo('');
    setFb(null);
    setError(null);
    setAsk(false);
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader title="✍️ 내 문장 만들기" description="쓸 만한 문장을 골라 내 문장으로 저장해요. 내일부터 한국어만 보고 영어로 꺼내 봐요." back={{ to: '/', label: '홈' }} />

      <div role="tablist" aria-label="만들기 방식" className="grid grid-cols-2 gap-1 rounded-2xl bg-surface p-1 shadow-sm ring-1 ring-line">
        {(
          [
            ['practice', '🎯 연습 모드', '예문 보고 영어로 떠올리기'],
            ['direct', '✍️ 직접 모드', '내가 쓰고 AI 교정'],
          ] as const
        ).map(([id, label, sub]) => (
          <button key={id} type="button" role="tab" aria-selected={mode === id} onClick={() => setMode(id)} data-testid={`mine-mode-${id}`} className={`rounded-xl px-2 py-2 text-center transition ${mode === id ? 'bg-brand text-white' : 'text-muted hover:bg-canvas'}`}>
            <span className="block text-[15px] font-bold">{label}</span>
            <span className={`block text-xs ${mode === id ? 'text-white/80' : 'text-subtle'}`}>{sub}</span>
          </button>
        ))}
      </div>

      <Card className="space-y-4 p-5" data-testid="mine-maker">
        <div className="space-y-2">
          <p className="text-sm font-bold">
            오늘의 표현 <span className="font-normal text-subtle">(선택 · 0~2개{today.dialogueTitle ? ` · ${today.dialogueTitle}` : ''})</span>
          </p>
          {today.chunks.length ? (
            <div className="flex flex-wrap gap-1.5">
              {today.chunks.map((c) => {
                const on = picked.includes(c.chunk);
                const used = usedChunk(en, c.chunk);
                return (
                  <button
                    key={c.chunk}
                    type="button"
                    onClick={() => toggle(c.chunk)}
                    className={`rounded-full border px-3 py-1.5 text-left text-sm transition ${on ? 'border-brand bg-brand-soft text-brand-strong' : 'border-line bg-surface text-muted hover:border-brand'}`}
                    aria-pressed={on}
                    data-testid="mine-chunk"
                    data-used={used ? '1' : '0'}
                  >
                    <span className="en font-bold">
                      {used && '✓ '}
                      {c.chunk}
                    </span>
                    {c.ko && <span className="ml-1 text-xs opacity-80">{c.ko}</span>}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="rounded-xl bg-canvas px-3 py-2 text-sm text-muted" data-testid="mine-no-chunks">
              오늘 외운 대화문이 아직 없어요. 표현 없이 해도 되고,{' '}
              <Link to="/?step=dialogue" className="font-semibold text-brand">
                📖 오늘의 대화문
              </Link>
              을 먼저 외워도 좋아요.
            </p>
          )}
        </div>

        {mode === 'practice' ? (
          <PracticePanel chunks={today.chunks.filter((c) => picked.includes(c.chunk)).map((c) => ({ en: c.chunk, ko: c.ko ?? '', stored: c.examples }))} context={today.dialogueTitle ?? ''} />
        ) : (
        <>
        <label className="block space-y-1">
          <span className="text-sm font-bold">① 하고 싶은 말 (한국어)</span>
          <input value={ko} onChange={(e) => setKo(e.target.value)} maxLength={120} placeholder="예: 어제 너무 피곤해서 눕자마자 곯아떨어졌어." className={field} data-testid="mine-ko" />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-bold">② 영어로 써 보기 (한 문장)</span>
          <textarea value={en} onChange={(e) => setEn(e.target.value)} rows={2} maxLength={300} spellCheck={false} autoCorrect="off" autoCapitalize="off" placeholder="틀려도 괜찮아요. 아는 만큼 써 보세요." className={`en ${field}`} data-testid="mine-en" />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void check()} disabled={!en.trim() || busy} data-testid="mine-check">
            {busy ? 'AI가 보는 중…' : '✨ AI 교정 받기'}
          </Button>
          {!fb && <SaveMineButton en={en} ko={ko} label="교정 없이 바로 저장" variant="secondary" size="md" testId="mine-save-raw" />}
          <span className="text-xs text-subtle">AI는 누를 때만 1회</span>
        </div>
        {error && (
          <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" data-testid="mine-error">
            {error} — ‘교정 없이 바로 저장’으로 저장할 수 있어요.
          </p>
        )}
        </>
        )}
      </Card>

      {mode === 'direct' && fb && (
        <Card className="space-y-4 border-brand/40 p-5" data-testid="mine-feedback">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={fb.natural ? 'ok' : 'warn'}>{fb.natural ? '자연스러워요' : '조금 고쳤어요'}</Badge>
            {picked.length > 0 && <Badge tone={fb.usesExpression ? 'ok' : 'neutral'}>{fb.usesExpression ? '표현을 잘 썼어요' : '표현이 잘 안 들어갔어요'}</Badge>}
          </div>
          <p className="text-sm leading-relaxed" data-testid="mine-feedback-ko">
            {fb.feedbackKo}
          </p>
          <div className="space-y-2 rounded-2xl bg-brand-soft/50 p-3">
            <p className="text-xs font-bold text-subtle">저장할 내 문장 (고쳐도 돼요)</p>
            <textarea value={fixEn} onChange={(e) => setFixEn(e.target.value)} rows={2} maxLength={300} spellCheck={false} autoCorrect="off" autoCapitalize="off" className={`en ${field} font-semibold`} data-testid="mine-fix-en" />
            <input value={fixKo} onChange={(e) => setFixKo(e.target.value)} maxLength={120} placeholder="한국어 뜻 (복습할 때 앞면)" className={field} data-testid="mine-fix-ko" />
            <div className="flex flex-wrap gap-2">
              <SaveMineButton en={fixEn} ko={fixKo} label="💾 내 문장으로 저장" variant="primary" size="md" className="flex-1" testId="mine-save" />
              <Button variant="secondary" onClick={another} data-testid="mine-another">
                ✍️ 한 문장 더
              </Button>
            </div>
          </div>
          <button type="button" className="text-sm font-bold text-brand" onClick={() => setAsk((v) => !v)} aria-expanded={ask} data-testid="mine-ask-toggle">
            💬 AI에게 더 물어보기 {ask ? '▴' : '▾'}
          </button>
          {ask && (
            <div className="space-y-1">
              <p className="text-xs text-subtle">답에 나온 표현 옆 ‘+ 내 문장’으로 몇 개든 저장할 수 있어요.</p>
              <AskPanel selected={{ sentenceEn: fixEn, sentenceKo: fixKo, contextEn: '', dialogueId: null, dialogueTitle: '내 문장', lineIds: [] }} onClear={() => setAsk(false)} />
            </div>
          )}
        </Card>
      )}

      <Card className="space-y-2 p-5" data-testid="mine-saved">
        <p className="text-sm font-bold">
          오늘 저장한 내 문장 <span className="num text-brand">{saved.today.length}</span>
          <span className="font-normal text-subtle"> · 전체 {saved.total}개 · 내일부터 🗣 한글 보고 영어로 뱉기에 나와요</span>
        </p>
        {saved.today.length ? (
          <ul className="space-y-1">
            {saved.today.map((c) => (
              <li key={c.id} className="text-sm" data-testid="mine-saved-item">
                <span className="en font-semibold">{c.en}</span> <span className="text-muted">{c.ko}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">아직 없어요. 상단 ＋ 빠른 기록으로도 아무 화면에서나 바로 저장할 수 있어요.</p>
        )}
      </Card>
    </div>
  );
}

/**
 * 🎯 연습 모드 — 들어오자마자 미리 준비한 예문(AI 0회) → 영어로 떠올려 보기 → 정답 확인 → 살짝 고쳐 `+ 내 문장`
 * 준비 예문을 다 보고 더 하고 싶을 때만 `🔄 다른 예문 3개 (AI 1회)` — AI가 실패해도 준비 예문은 그대로 남는다.
 */
function PracticePanel({ chunks, context }: { chunks: { en: string; ko: string; stored?: { en: string; ko: string }[] }[]; context: string }) {
  const prepared = preparedPractice(chunks, toDateKey(new Date()));
  const sig = chunks.map((c) => c.en).join('|');
  const [shown, setShown] = useState({ sig, n: PREPARED_PAGE });
  const n = shown.sig === sig ? shown.n : PREPARED_PAGE;
  const [set, setSet] = useState<PracticeSet | null>(() => loadPracticeSet());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState('');
  const draw = async (round: number) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await drawKoPractice(chunks, context, round, { onWait: setWait }).finally(() => {
      setBusy(false);
      setWait('');
    });
    if (r.ok) setSet(r.set);
    else setError(r.message);
  };
  const rest = prepared.items.length - n;
  return (
    <div className="space-y-3" data-testid="practice">
      <p className="text-sm text-muted" data-testid="practice-note">
        {prepared.general
          ? chunks.length
            ? `고른 표현(${prepared.missing.join(' · ')})은 준비된 예문이 아직 없어서, 오늘의 일상 회화 예문을 보여 드려요.`
            : '오늘의 일상 회화 예문이에요.'
          : `준비된 예문${prepared.missing.length ? ` (${prepared.missing.join(' · ')}은 준비 예문 없음)` : ''}`}{' '}
        한국어를 보고 영어로 먼저 말해 본 뒤 정답을 확인해요. <span className="font-semibold text-ok">AI 0회</span>
      </p>
      <ul className="space-y-3" data-testid="practice-prepared">
        {prepared.items.slice(0, n).map((it, i) => (
          <PracticeCard key={`p-${sig}-${i}`} n={i + 1} item={it} />
        ))}
      </ul>
      {rest > 0 && (
        <Button variant="soft" className="w-full" onClick={() => setShown({ sig, n: n + PREPARED_PAGE })} data-testid="practice-more-prepared">
          📚 준비된 예문 더 보기 ({Math.min(rest, PREPARED_PAGE)}개 · AI 0회)
        </Button>
      )}

      {set && (
        <div className="space-y-3 pt-2" data-testid="practice-ai">
          <p className="text-xs font-bold text-subtle">✨ AI가 만든 예문 · {set.round}번째</p>
          <ul className="space-y-3">
            {set.items.map((it, i) => (
              <PracticeCard key={`a-${set.round}-${i}`} n={i + 1} item={it} />
            ))}
          </ul>
          {set.chunks.map((c) => c.en).join('|') !== sig && <p className="text-center text-xs text-subtle">고른 표현이 바뀌었어요 — 아래 버튼을 누르면 새 표현으로 만들어요.</p>}
        </div>
      )}
      <div className="space-y-1 border-t border-line pt-3">
        <Button variant="secondary" size="sm" className="w-full" onClick={() => void draw(set ? set.round + 1 : 1)} disabled={busy} data-testid="practice-more">
          {busy ? 'AI가 예문을 만드는 중…' : '🔄 다른 예문 3개 (AI 1회)'}
        </Button>
        <p className="text-center text-xs text-subtle">선택 · 준비된 예문 말고 더 해 보고 싶을 때만</p>
      </div>
      {wait && <p className="text-center text-xs text-subtle">{wait}</p>}
      {error && (
        <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" data-testid="practice-error">
          {error} — 위의 준비된 예문은 그대로 쓸 수 있어요.
        </p>
      )}
    </div>
  );
}

function PracticeCard({ n, item }: { n: number; item: { ko: string; en: string; chunk: string } }) {
  const [open, setOpen] = useState(false);
  const [en, setEn] = useState(item.en);
  const [ko, setKo] = useState(item.ko);
  return (
    <li className="space-y-2 rounded-2xl border border-line p-4" data-testid="practice-item" data-open={open ? '1' : '0'}>
      <div className="flex items-center gap-2 text-xs font-bold text-subtle">
        <span>예문 {n}</span>
        {item.chunk && <span className="en rounded-full bg-key/60 px-2 py-0.5 text-key-ink">{item.chunk}</span>}
      </div>
      <p className="text-[17px] font-bold leading-snug" data-testid="practice-ko">
        {item.ko}
      </p>
      {!open ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted">영어로 소리 내어 말해 보세요</span>
          <Button size="sm" variant="soft" className="ml-auto" onClick={() => setOpen(true)} data-testid="practice-reveal">
            정답 확인
          </Button>
        </div>
      ) : (
        <div className="space-y-2 rounded-xl bg-brand-soft/50 p-3">
          <p className="text-xs font-bold text-subtle">정답 (살짝 고쳐서 저장해도 돼요)</p>
          <textarea value={en} onChange={(e) => setEn(e.target.value)} rows={2} maxLength={300} spellCheck={false} autoCorrect="off" autoCapitalize="off" className={`en ${field} font-semibold`} data-testid="practice-en" />
          <input value={ko} onChange={(e) => setKo(e.target.value)} maxLength={120} className={field} data-testid="practice-ko-edit" aria-label="한국어 뜻 (복습할 때 앞면)" />
          <SaveMineButton en={en} ko={ko} label="+ 내 문장" variant="primary" size="md" className="w-full" testId="practice-save" />
        </div>
      )}
    </li>
  );
}
