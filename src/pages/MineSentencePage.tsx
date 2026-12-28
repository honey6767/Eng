import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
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

const PICK_MAX = 2;
const field = 'w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-[16px] focus:border-brand focus:outline-none';

/**
 * ✍️ 내 문장 만들기 & AI 피드백
 * 오늘 외운 대화문의 청크 1~2개 → 하고 싶은 말(한국어) → 영어로 써 보기 → AI 교정(누를 때만 1회)
 * → 교정된 영어 + 내 한국어 뜻을 원클릭으로 내 문장(누적 복습함)에 저장. 몇 개든 계속 만들 수 있다.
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
      <PageHeader title="✍️ 내 문장 만들기" description="오늘 외운 표현 1~2개로 내 얘기를 한 문장 만들고, AI 교정을 받아 내 문장으로 저장해요. 내일부터 한국어만 보고 영어로 꺼내 봐요." back={{ to: '/', label: '홈' }} />

      <Card className="space-y-4 p-5" data-testid="mine-maker">
        <div className="space-y-2">
          <p className="text-sm font-bold">
            ① 써먹을 표현 고르기 <span className="font-normal text-subtle">(1~2개{today.dialogueTitle ? ` · ${today.dialogueTitle}` : ''})</span>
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
              오늘 외운 대화문이 아직 없어요. 표현 없이 자유롭게 써도 되고,{' '}
              <Link to="/?step=dialogue" className="font-semibold text-brand">
                📖 오늘의 대화문
              </Link>
              을 먼저 외워도 좋아요.
            </p>
          )}
        </div>

        <label className="block space-y-1">
          <span className="text-sm font-bold">② 하고 싶은 말 (한국어)</span>
          <input value={ko} onChange={(e) => setKo(e.target.value)} maxLength={120} placeholder="예: 어제 너무 피곤해서 눕자마자 곯아떨어졌어." className={field} data-testid="mine-ko" />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-bold">③ 영어로 써 보기 (한 문장)</span>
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
      </Card>

      {fb && (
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
          <p className="text-sm text-muted">아직 없어요. 상단 ＋로도 아무 화면에서나 바로 저장할 수 있어요.</p>
        )}
      </Card>
    </div>
  );
}
