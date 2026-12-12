import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { reviewItemStore } from '@/repositories';
import type { SituCheck, SituPractice } from '@/repositories/situStore';
import { checkSitu, chunkOfItem, practicesOf, redPen, startSitu, VERDICT_TEXT } from '@/services/situ';
import { fetchAiUsage } from '@/services/integrations/aiClient';
import { useLiveData } from '@/hooks/useLiveData';
import type { AiUsageResponse } from '@/types/aiApi';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button, LinkButton } from '@/components/ui/Button';
import { Loading } from '@/components/ui/Loading';
import { TextArea } from '@/components/ui/Field';
import { NotFoundPage } from './NotFoundPage';

/**
 * 다른 상황 대화문 완성 — 저장한 Chunk를 전혀 다른 일상 상황에서 꺼내 쓰는 연습
 * 1) AI가 새 상황의 짧은 A/B 대화를 만들고, Chunk가 들어갈 줄은 한국어 힌트만 남기고 비운다 (AI 1회)
 * 2) 그 줄을 영어로 쓰면 AI가 빨간 펜으로 첨삭한다 (AI 1회) — 틀린 곳 · 고친 문장 · 더 자연스러운 표현
 * 둘 다 복습 게임·오늘의 수다와 같은 가벼운 AI 하루 몫. AI 첨삭을 받으면 보관함 복습 기록도 남는다.
 */
export function SituPracticePage() {
  const { itemId = '' } = useParams();
  const item = useLiveData(() => reviewItemStore.get(itemId), [itemId]);
  const history = useLiveData(() => practicesOf(itemId), [itemId]);
  const [current, setCurrent] = useState<SituPractice | null>(null);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState<'make' | 'check' | null>(null);
  const [wait, setWait] = useState('');
  const [error, setError] = useState<{ kind: 'make' | 'check'; message: string } | null>(null);
  const [usage, setUsage] = useState<AiUsageResponse | null | undefined>(undefined);

  useEffect(() => {
    // 읽기 전용 (Gemini를 부르지 않음)
    void fetchAiUsage().then(setUsage);
  }, []);
  // 하던 연습(아직 답을 안 쓴 것)이 있으면 이어서
  useEffect(() => {
    if (current || !history) return;
    const open = history.find((p) => p.checks.length === 0);
    if (open) setCurrent(open);
  }, [history, current]);

  if (item === undefined || history === undefined) return <Loading />;
  if (!item) return <NotFoundPage message="보관함에서 이 문장을 찾을 수 없어요." />;
  const chunk = chunkOfItem(item);
  const left = usage?.text ? Math.max(0, usage.text.cap - usage.text.used) : null;
  const last: SituCheck | undefined = current?.checks[current.checks.length - 1];

  const make = async () => {
    setBusy('make');
    setError(null);
    setWait('');
    try {
      const r = await startSitu(item, { onWait: setWait });
      if (r.ok) {
        setCurrent(r.practice);
        setAnswer('');
      } else setError({ kind: 'make', message: r.message });
    } finally {
      setBusy(null);
      void fetchAiUsage().then(setUsage);
    }
  };
  const check = async () => {
    if (!current) return;
    setBusy('check');
    setError(null);
    setWait('');
    try {
      const r = await checkSitu(current, answer, { onWait: setWait });
      setCurrent(r.practice);
      if (r.error) setError({ kind: 'check', message: r.error.message });
    } finally {
      setBusy(null);
      void fetchAiUsage().then(setUsage);
    }
  };

  return (
    <div className="space-y-5" data-testid="situ-page">
      <PageHeader title="다른 상황 대화문 완성" description="저장한 표현을 전혀 다른 상황에서 꺼내 써 봐요. 빈 줄을 영어로 채우면 AI가 빨간 펜으로 고쳐 줘요." />

      <Card className="space-y-1.5 p-4">
        <p className="text-sm">
          <span className="mr-1.5 text-xs font-bold text-subtle">연습할 표현</span>
          <span className="en rounded-md bg-key px-1.5 py-0.5 font-semibold text-key-ink" data-testid="situ-chunk">
            {chunk}
          </span>
        </p>
        <p className="text-sm text-muted">
          처음 배운 문장 · <span className="en text-ink">{item.sentence}</span>
          {item.meaning && <span className="block text-xs">{item.meaning}</span>}
        </p>
      </Card>

      {!current && (
        <Card className="space-y-3 p-4 sm:p-5" data-testid="situ-intro">
          <p className="text-sm text-muted">
            AI가 처음 배운 문장과 <b className="text-ink">완전히 다른 일상 상황</b>의 짧은 대화를 만들고, 이 표현이 들어갈 줄은 한국어 힌트만 남겨 둬요.
            {history.length > 0 && ` 전에 연습한 상황 ${history.length}개는 다시 나오지 않게 알려 줘요.`}
          </p>
          <UsageNote left={left} usage={usage} />
          <Button onClick={() => void make()} disabled={!!busy} data-testid="situ-make">
            {busy === 'make' ? '새 상황 만드는 중…' : '새 상황 대화 만들기'}
          </Button>
        </Card>
      )}

      {busy && wait && (
        <p className="text-sm text-muted" data-testid="situ-wait">
          {wait}
        </p>
      )}
      {error && (
        <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm text-danger" role="alert" data-testid="situ-error">
          {error.kind === 'check' ? 'AI 첨삭을 받지 못했어요' : '새 상황을 만들지 못했어요'} — {error.message}
        </p>
      )}

      {current && (
        <Card className="space-y-4 p-4 sm:p-5" data-testid="situ-dialogue">
          <p className="text-sm font-semibold text-info" data-testid="situ-situation">
            🎬 {current.situationKo || '새로운 상황'}
          </p>
          <ol className="flex flex-col gap-3">
            {current.lines.map((l, i) => {
              const isA = l.speaker === 'A';
              const blank = i === current.blankIndex;
              return (
                <li key={i} className={`flex items-start gap-2.5 ${isA ? '' : 'flex-row-reverse'}`} data-testid={blank ? 'situ-blank-line' : 'situ-line'}>
                  <span className={`mt-1 grid size-8 shrink-0 place-items-center rounded-full text-sm font-bold text-white ${isA ? 'bg-brand' : 'bg-ink/80'}`}>{l.speaker}</span>
                  <div className={`max-w-[85%] rounded-2xl px-4 py-3 ${blank ? 'border-2 border-dashed border-key-ink bg-key/30' : isA ? 'rounded-tl-md bg-brand-soft' : 'rounded-tr-md border border-line bg-surface'}`}>
                    {blank ? (
                      last ? (
                        <p className="en text-[16px] font-semibold text-ink" data-testid="situ-model">
                          {l.en}
                        </p>
                      ) : (
                        <p className="text-[15px] font-semibold" data-testid="situ-hint">
                          💬 {current.hintKo}
                          <span className="mt-0.5 block text-xs font-normal text-muted">이 말을 ‘{chunk}’로 영어로 해 보세요</span>
                        </p>
                      )
                    ) : (
                      <>
                        <p className="en text-[16px] leading-relaxed text-ink">{l.en}</p>
                        <p className="mt-1 text-[14px] text-muted">{l.ko}</p>
                      </>
                    )}
                    {blank && last && <p className="mt-1 text-[14px] text-muted">{l.ko} · 모범 답</p>}
                  </div>
                </li>
              );
            })}
          </ol>

          {last && <CheckResult check={last} />}

          <div className="space-y-2">
            <TextArea value={answer} onChange={(e) => setAnswer(e.target.value)} rows={2} placeholder={`'${chunk}'를 넣어 영어로 써 보세요`} aria-label="빈 줄에 들어갈 영어" data-testid="situ-input" className="en" />
            <UsageNote left={left} usage={usage} />
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void check()} disabled={!!busy || answer.trim().length < 2} data-testid="situ-check">
                {busy === 'check' ? '첨삭하는 중…' : last ? '고쳐서 다시 첨삭 받기' : '빨간 펜 첨삭 받기'}
              </Button>
              {last && (
                <Button variant="secondary" onClick={() => void make()} disabled={!!busy} data-testid="situ-next">
                  {busy === 'make' ? '새 상황 만드는 중…' : '다른 상황 하나 더'}
                </Button>
              )}
            </div>
          </div>
        </Card>
      )}

      {history.filter((p) => p.checks.length && p.id !== current?.id).length > 0 && (
        <details data-testid="situ-history">
          <summary className="cursor-pointer text-sm font-bold text-muted">지난 연습 {history.filter((p) => p.checks.length && p.id !== current?.id).length}개</summary>
          <Card className="mt-2 divide-y divide-line">
            {history
              .filter((p) => p.checks.length && p.id !== current?.id)
              .map((p) => {
                const c = p.checks[p.checks.length - 1];
                return (
                  <div key={p.id} className="space-y-1 p-3.5 text-sm">
                    <p className="font-semibold">🎬 {p.situationKo}</p>
                    <p>
                      <span className="text-xs text-subtle">내 답 </span>
                      <span className="en">{c.answer}</span>
                      {c.verdict && (
                        <Badge tone={VERDICT_TEXT[c.verdict].tone} className="ml-1.5">
                          {VERDICT_TEXT[c.verdict].label}
                        </Badge>
                      )}
                    </p>
                    <p className="text-muted">
                      <span className="text-xs text-subtle">모범 답 </span>
                      <span className="en">{p.lines[p.blankIndex].en}</span>
                    </p>
                  </div>
                );
              })}
          </Card>
        </details>
      )}

      <LinkButton to="/review" variant="ghost" size="sm">
        ← 복습으로
      </LinkButton>
    </div>
  );
}

function UsageNote({ left, usage }: { left: number | null; usage: AiUsageResponse | null | undefined }) {
  return (
    <p className="text-xs text-subtle" data-testid="situ-usage">
      누를 때마다 AI 요청 1회 (복습 게임·오늘의 수다와 같은 가벼운 AI 하루 몫{left !== null ? ` · 오늘 남은 ${left}/${usage!.text!.cap}회` : usage === null ? ' · 남은 횟수를 확인하지 못했어요' : ''})
    </p>
  );
}

/** 빨간 펜 첨삭 결과 */
function CheckResult({ check: c }: { check: SituCheck }) {
  const pen = redPen(c.answer, c.fixes);
  return (
    <div className="space-y-2.5 rounded-2xl border border-line bg-canvas p-3.5" data-testid="situ-result" data-ai={c.ai ? '1' : '0'}>
      <div className="flex flex-wrap items-center gap-1.5">
        {c.verdict ? <Badge tone={VERDICT_TEXT[c.verdict].tone}>{VERDICT_TEXT[c.verdict].label}</Badge> : <Badge>AI 첨삭 없음</Badge>}
        <Badge tone={c.usedChunk ? 'ok' : 'warn'}>{c.usedChunk ? '✓ 표현을 썼어요' : '표현이 빠졌어요'}</Badge>
      </div>
      <div>
        <p className="text-xs font-semibold text-subtle">내 답 {c.ai && c.fixes.length > 0 ? '· 빨간 펜' : ''}</p>
        <p className="en text-[16px] leading-relaxed" data-testid="situ-pen">
          {c.ai
            ? pen.pieces.map((p, i) =>
                p.kind === 'same' ? (
                  <span key={i}>{p.text}</span>
                ) : p.kind === 'wrong' ? (
                  <del key={i} className="text-danger/80 decoration-danger decoration-2" data-testid="pen-wrong">
                    {p.text}
                  </del>
                ) : (
                  <ins key={i} className="mx-0.5 font-bold text-danger no-underline" data-testid="pen-fix">
                    {p.text}
                  </ins>
                ),
              )
            : c.answer}
        </p>
      </div>
      {c.ai && (c.fixes.length > 0 || pen.missing.length > 0) && (
        <ul className="space-y-1 text-sm" data-testid="situ-fixes">
          {c.fixes.map((f, i) => (
            <li key={i}>
              <span className="en">
                {f.wrong ? <del className="text-danger/80">{f.wrong}</del> : <span className="text-subtle">(빠짐)</span>} → <b className="text-danger">{f.right || '(빼기)'}</b>
              </span>
              {f.whyKo && <span className="text-muted"> · {f.whyKo}</span>}
            </li>
          ))}
        </ul>
      )}
      {c.ai && c.corrected && c.corrected !== c.answer && (
        <p className="text-sm">
          <span className="text-xs font-semibold text-subtle">고친 문장 </span>
          <span className="en font-semibold" data-testid="situ-corrected">
            {c.corrected}
          </span>
        </p>
      )}
      {c.better && (
        <p className="text-sm">
          <span className="text-xs font-semibold text-subtle">{c.ai ? '더 자연스럽게 ' : '모범 답 '}</span>
          <span className="en font-semibold text-ok" data-testid="situ-better">
            {c.better}
          </span>
        </p>
      )}
      {c.commentKo && <p className="text-sm text-muted">{c.commentKo}</p>}
      {!c.ai && <p className="text-xs text-warn">AI 첨삭을 받지 못해 표현을 썼는지만 앱이 확인했어요. 모범 답과 비교해 보세요 (복습 기록은 남기지 않았어요).</p>}
      {c.ai && c.verdict && <p className="text-xs text-subtle">복습 기록에 반영했어요 ({c.verdict === 'great' ? '통과' : c.verdict === 'ok' ? '겨우 통과' : '다시'})</p>}
    </div>
  );
}
