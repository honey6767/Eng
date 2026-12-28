import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { questionStore } from '@/repositories';
import { bookmarkIdOf } from '@/repositories/bookmarkStore';
import type { SentenceQuestion } from '@/repositories/questionStore';
import { askAboutSentence, askDeps, ASK_TEMPLATES, setQuestionSaved, VERDICT_LABEL, type AskContext } from '@/services/questions';
import { fetchAiUsage } from '@/services/integrations/aiClient';
import { ASK_LIMITS, type AiUsageResponse } from '@/types/aiApi';
import { useLiveData } from '@/hooks/useLiveData';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { SaveMineButton } from '@/components/mine/SaveMineButton';

/**
 * 💬 AI에게 물어보기 — 대화문에서 고른 한 줄에 대해 자유롭게 질문 (예: "이렇게 말해도 돼요? 원어민도 많이 써요?")
 * - 보내기를 눌렀을 때만 Gemini 1회 (서버 하루 상한·무료 한도 안). 같은 줄·같은 질문은 저장된 답을 보여 줌.
 * - 답은 이 줄에 저장되고(동기화 포함), ☆ 북마크하면 복습할 때 '💭 헷갈렸던 표현'으로 작게 보인다.
 */
export function AskPanel({ selected, onClear }: { selected: AskContext | null; onClear: () => void }) {
  const toast = useToast();
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [usage, setUsage] = useState<AiUsageResponse | null>(null);
  const [usageTick, setUsageTick] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const key = selected ? bookmarkIdOf(selected.sentenceEn) : '';
  const all = useLiveData(() => questionStore.list(), []);
  const mine = (all ?? []).filter((q) => q.sentenceKey === key);

  useEffect(() => {
    setError(null);
  }, [key]);
  // 남은 요청 수 — 줄을 골랐을 때만 읽는다 (읽기 전용, Gemini를 부르지 않음 · 화면을 열기만 해서는 서버에 묻지 않음)
  const active = !!selected;
  useEffect(() => {
    if (!active) return;
    let alive = true;
    void fetchAiUsage().then((u) => alive && setUsage(u));
    return () => {
      alive = false;
    };
  }, [usageTick, active]);

  const pick = (t: (typeof ASK_TEMPLATES)[number]) => {
    // 누른 그 순간에 입력칸으로 (아이패드는 터치 처리 안에서 포커스해야 키보드가 뜬다)
    flushSync(() => setQuestion(t.text));
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    const at = t.caret ? t.text.indexOf('”') : t.text.length;
    el.setSelectionRange(at, at);
  };

  const send = async () => {
    if (!selected || busy) return;
    setError(null);
    setBusy('보내는 중…');
    try {
      const r = await askAboutSentence(askDeps, selected, question, (p) => {
        if (p.phase === 'processing') setBusy('AI가 생각하는 중… (보통 30초~2분)');
      });
      if (!r.ok) setError(r.message);
      else {
        setQuestion('');
        if (r.reused) toast('같은 질문의 답이 이미 있어요 — 아래에 있어요');
      }
    } finally {
      setBusy(null);
      setUsageTick((n) => n + 1);
    }
  };

  const left = usage ? Math.max(0, usage.dailyRequests - usage.requests) : null;

  return (
    <Card className="space-y-3 p-4" data-testid="ask-panel">
      <div className="flex items-center justify-between gap-2">
        <p className="font-extrabold">💬 AI에게 물어보기</p>
        {selected && (
          <button type="button" className="text-xs text-subtle underline" onClick={onClear} data-testid="ask-clear">
            선택 해제
          </button>
        )}
      </div>
      {!selected ? (
        <p className="text-sm leading-relaxed text-muted" data-testid="ask-empty">
          대화문 줄 옆의 <b>💬</b>를 누르면 그 문장에 대해 물어볼 수 있어요.
          <br />
          예: “내가 생각한 문장도 원어민이 많이 써요?”, “이 표현은 어떤 느낌이에요?”
        </p>
      ) : (
        <>
          <div className="rounded-2xl bg-canvas p-3" data-testid="ask-sentence">
            <p className="en text-[15.5px] leading-relaxed font-semibold">{selected.sentenceEn}</p>
            {selected.sentenceKo && <p className="mt-0.5 text-sm text-muted">{selected.sentenceKo}</p>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ASK_TEMPLATES.map((t) => (
              <button key={t.label} type="button" onClick={() => pick(t)} className="rounded-full border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-muted hover:border-brand hover:text-brand" data-testid="ask-template">
                {t.label}
              </button>
            ))}
          </div>
          <textarea
                    spellCheck={false}
                    autoCorrect="off"
            ref={inputRef}
            value={question}
            onChange={(e) => setQuestion(e.target.value.slice(0, ASK_LIMITS.questionChars))}
            rows={3}
            placeholder="궁금한 점을 적어 주세요 (한국어·영어 모두 괜찮아요)"
            className="w-full rounded-2xl border border-line bg-surface p-3 text-[15px] leading-relaxed outline-none focus:border-brand"
            data-testid="ask-input"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={!!busy || question.trim().length < 2} onClick={() => void send()} data-testid="ask-send">
              {busy ?? '물어보기'}
            </Button>
            <span className="text-xs text-subtle">질문 1개 = Gemini 요청 1회{left !== null ? ` · 오늘 남은 ${left}/${usage!.dailyRequests}회` : ''}</span>
          </div>
          {error && (
            <p className="text-sm text-danger" data-testid="ask-error">
              {error}
            </p>
          )}
          {mine.length > 0 && (
            <div className="space-y-2.5" data-testid="ask-history">
              {mine.map((q) => (
                <AnswerCard key={q.id} q={q} />
              ))}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

const VERDICT_TONE = { common: 'ok', ok: 'info', awkward: 'danger' } as const;

function AnswerCard({ q }: { q: SentenceQuestion }) {
  const toast = useToast();
  const confirm = useConfirm();
  const toggle = async () => {
    const r = await setQuestionSaved(q, !q.saved);
    toast(q.saved ? '질문 북마크를 껐어요' : r.bookmarkAdded ? '북마크했어요 · 이 줄도 북마크 복습에 넣었어요' : '북마크했어요 · 복습할 때 작게 보여요');
  };
  const remove = async () => {
    const ok = await confirm({ title: '이 질문을 지울까요?', message: `“${q.question}” — 질문과 AI 답이 지워져요. 북마크 문장과 복습 기록은 그대로예요.`, confirmLabel: '지우기', danger: true });
    if (ok) await questionStore.remove(q.id);
  };
  return (
    <div className={`space-y-2 rounded-2xl border p-3 ${q.saved ? 'border-butter-ink/30 bg-butter/40' : 'border-line bg-surface'}`} data-testid="ask-answer" data-saved={q.saved}>
      <p className="text-sm font-bold">Q. {q.question}</p>
      <p className="text-sm leading-relaxed whitespace-pre-line text-ink">{q.answerKo}</p>
      {q.mine && (
        <div className="rounded-xl bg-canvas p-2.5" data-testid="ask-mine">
          <p className="text-[11px] font-bold text-subtle">내가 생각한 문장</p>
          <p className="en font-semibold">{q.mine.en}</p>
          <Badge tone={VERDICT_TONE[q.mine.verdict]} className="mt-1">
            {VERDICT_LABEL[q.mine.verdict]}
          </Badge>
          {q.mine.noteKo && <p className="mt-1 text-xs text-muted">{q.mine.noteKo}</p>}
        </div>
      )}
      {q.alternatives.length > 0 && (
        <div data-testid="ask-alternatives">
          <p className="text-[11px] font-bold text-subtle">원어민이 자주 쓰는 다른 표현</p>
          <ul className="mt-1 space-y-1">
            {q.alternatives.map((a) => (
              <li key={a.en} className="flex items-start gap-2 text-sm" data-testid="ask-alternative">
                <span className="min-w-0 flex-1">
                  <span className="en font-semibold">{a.en}</span> <span className="text-muted">{a.ko}</span>
                  {a.noteKo && <span className="block text-xs text-subtle">{a.noteKo}</span>}
                </span>
                <SaveMineButton en={a.en} ko={a.ko} label="+ 내 문장" className="h-8! shrink-0 px-2.5! text-xs!" testId="ask-alt-save" />
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={q.saved ? 'soft' : 'secondary'} onClick={() => void toggle()} data-testid="ask-save" aria-pressed={q.saved}>
          {q.saved ? '★ 북마크됨' : '☆ 북마크'}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void remove()} data-testid="ask-remove">
          지우기
        </Button>
      </div>
    </div>
  );
}
