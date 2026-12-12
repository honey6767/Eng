import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchAiUsage } from '@/services/integrations/aiClient';
import { createDialogueFromNotes, NOTES_LINE_OPTIONS } from '@/services/notesDialogue';
import { repos } from '@/repositories';
import { useLiveData } from '@/hooks/useLiveData';
import type { AiUsageResponse } from '@/types/aiApi';
import { NOTESDLG_LIMITS } from '@/types/aiApi';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button, LinkButton } from '@/components/ui/Button';
import { Field, TextArea, TextInput } from '@/components/ui/Field';
import { Badge } from '@/components/ui/Badge';

/**
 * 표현 모음으로 대화문 만들기 — AI와 공부한 대화나 표현 목록을 붙여 넣으면
 * AI가 핵심 표현(Chunk)을 고르고 그 표현을 녹인 A/B 대화문 1개(한국어 번역 포함)를 만든다.
 * 저장 형식은 기존 통합 대화문과 같아서 5단계 빈칸 암기·드래그 북마크·틀림 표시·복습 게임이 그대로 된다.
 * AI 요청 1회 (가벼운 텍스트 모델 하루 몫). AI를 쓸 수 없으면 만들지 않고 이유를 보여 준다.
 */
export function NotesDialoguePage() {
  const [notes, setNotes] = useState('');
  const [hint, setHint] = useState('');
  const [lineCount, setLineCount] = useState<number>(10);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ id: string; unused: string[] } | null>(null);
  const [usage, setUsage] = useState<AiUsageResponse | null | undefined>(undefined);
  const mine = useLiveData(async () => (await repos.dialogues.list('combined')).filter((d) => d.origin === 'notes').sort((a, b) => b.createdAt.localeCompare(a.createdAt)), []);
  const madeDialogue = useLiveData(async () => (made ? ((await repos.dialogues.get(made.id)) ?? null) : null), [made?.id]);

  useEffect(() => {
    // 읽기 전용 (Gemini를 부르지 않음)
    void fetchAiUsage().then(setUsage);
  }, []);

  const left = usage?.text ? Math.max(0, usage.text.cap - usage.text.used) : null;
  const len = notes.trim().length;
  const tooLong = len > NOTESDLG_LIMITS.maxChars;

  const make = async () => {
    setBusy(true);
    setError(null);
    setWait('');
    setMade(null);
    try {
      const r = await createDialogueFromNotes(notes, lineCount, hint, { onWait: setWait });
      if (r.ok) setMade({ id: r.dialogueId, unused: r.unused });
      else setError(r.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : '만들지 못했어요.');
    } finally {
      setBusy(false);
      setWait('');
      void fetchAiUsage().then(setUsage);
    }
  };

  return (
    <div className="space-y-5" data-testid="notes-page">
      <PageHeader title="표현 모음으로 대화문 만들기" description="AI와 공부한 대화나 표현 목록을 붙여 넣으면, 핵심 표현을 골라 자연스러운 A/B 대화문(한국어 번역 포함)을 만들어요." />

      <Card className="space-y-4 p-4 sm:p-5">
        <Field label="표현 모음 붙여 넣기" hint={<span className={tooLong ? 'text-danger' : ''}>{len.toLocaleString()} / {NOTESDLG_LIMITS.maxChars.toLocaleString()}자 · 대화 기록·표현 목록·예문이 섞여 있어도 괜찮아요</span>}>
          <TextArea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={10}
            placeholder={'예)\n- after work (퇴근하고)\n- end up ~ing (결국 ~하게 되다)\n- a change of scenery (분위기 전환)\n- I was planning to just chill today, but ...'}
            data-testid="notes-input"
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <Field label="원하는 상황 (선택)" hint="비워 두면 표현에 어울리는 상황을 AI가 골라요">
            <TextInput value={hint} onChange={(e) => setHint(e.target.value)} maxLength={200} placeholder="예) 퇴근길에 친구와 통화" data-testid="notes-hint" />
          </Field>
          <div>
            <span className="mb-1 block text-sm font-semibold text-ink">대화 길이</span>
            <div className="flex gap-1.5" role="radiogroup" aria-label="대화 길이">
              {NOTES_LINE_OPTIONS.map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={lineCount === n}
                  onClick={() => setLineCount(n)}
                  className={`h-11 rounded-xl px-3.5 text-sm font-semibold ${lineCount === n ? 'bg-ink text-white' : 'border border-line bg-surface text-muted'}`}
                  data-testid={`notes-lines-${n}`}
                >
                  {n}줄
                </button>
              ))}
            </div>
          </div>
        </div>
        <p className="text-sm text-muted" data-testid="notes-usage">
          AI 요청 1회 (복습 게임·오늘의 수다와 같은 가벼운 AI 하루 몫
          {left !== null ? ` · 오늘 남은 ${left}/${usage!.text!.cap}회` : usage === null ? ' · 남은 횟수를 확인하지 못했어요' : ''}). AI를 쓸 수 없으면 대화문을 만들지 않아요.
        </p>
        <Button onClick={() => void make()} disabled={busy || len < NOTESDLG_LIMITS.minChars || tooLong} data-testid="notes-make">
          {busy ? '대화문 만드는 중…' : '대화문 만들기'}
        </Button>
        {busy && wait && (
          <p className="text-sm text-muted" data-testid="notes-wait">
            {wait}
          </p>
        )}
        {error && (
          <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" role="alert" data-testid="notes-error">
            만들지 못했어요 — {error}
          </p>
        )}
      </Card>

      {made && madeDialogue && (
        <Card className="space-y-3 p-4 sm:p-5" data-testid="notes-result">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="ok">저장됨</Badge>
            <p className="font-bold">{madeDialogue.title}</p>
          </div>
          {madeDialogue.situation && <p className="text-sm text-muted">{madeDialogue.situation}</p>}
          <div>
            <p className="mb-1.5 text-xs font-semibold text-subtle">AI가 고른 핵심 표현 {madeDialogue.chunkUsages?.length ?? 0}개</p>
            <ul className="flex flex-wrap gap-1.5" data-testid="notes-chunks">
              {(madeDialogue.chunkUsages ?? []).map((u) => (
                <li key={u.learningItemId} className="rounded-full bg-key px-2.5 py-1 text-sm">
                  <span className="en font-semibold">{u.text}</span>
                  {u.meaningInContext && <span className="ml-1 text-muted">· {u.meaningInContext}</span>}
                </li>
              ))}
            </ul>
            {made.unused.length > 0 && <p className="mt-1.5 text-xs text-warn">대화에 넣지 못한 표현: {made.unused.join(', ')}</p>}
          </div>
          <ol className="space-y-1.5 text-[15px]" data-testid="notes-lines">
            {madeDialogue.lines.map((l) => (
              <li key={l.id}>
                <b className="mr-1.5 text-brand">{l.speaker}</b>
                <span className="en">{l.segments.map((s) => s.text).join(' ')}</span>
                <span className="block pl-5 text-sm text-muted">{l.korean}</span>
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-2 pt-1">
            <LinkButton to={`/dialogues/${madeDialogue.id}/memorize`} data-testid="notes-memorize">
              5단계 암기 시작
            </LinkButton>
            <LinkButton to={`/dialogues/${madeDialogue.id}`} variant="secondary" data-testid="notes-open">
              대화문 보기
            </LinkButton>
          </div>
        </Card>
      )}

      {mine && mine.length > 0 && (
        <section data-testid="notes-history">
          <h2 className="mb-2 font-bold">표현 모음으로 만든 대화문 {mine.length}개</h2>
          <Card className="divide-y divide-line">
            {mine.map((d) => (
              <Link key={d.id} to={`/dialogues/${d.id}`} className="flex items-center justify-between gap-3 p-4 hover:bg-canvas">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{d.title}</span>
                  <span className="block truncate text-xs text-muted">
                    {d.lines.length}줄 · 표현 {d.chunkUsages?.length ?? 0}개 · {d.createdAt.slice(0, 10)}
                  </span>
                </span>
                <span className="shrink-0 text-sm text-brand">보기</span>
              </Link>
            ))}
          </Card>
        </section>
      )}
    </div>
  );
}
