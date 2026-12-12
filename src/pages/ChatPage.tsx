import { useEffect, useMemo, useState } from 'react';
import { fetchAiUsage } from '@/services/integrations/aiClient';
import {
  isFinished,
  loadChat,
  myTurns,
  NATURAL_TEXT,
  rewardOf,
  sendChat,
  SOURCE_LABEL,
  startChat,
  totals,
  usedIn,
  type TodayChunk,
} from '@/services/chat';
import type { ChatMessage, ChatSession } from '@/repositories/chatStore';
import type { AiUsageResponse } from '@/types/aiApi';
import { toDateKey } from '@/utils/date';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button, LinkButton } from '@/components/ui/Button';
import { Loading } from '@/components/ui/Loading';

/**
 * 오늘의 수다 — 오늘 배운 표현을 상단 배지로 띄우고 AI 친구와 영어로 3턴 수다.
 * 내 말에 배지 표현이 들어가면 배지에 ✓ + ⭐, 모두 쓰면 🏆. 기록은 날짜별로 남는다(백업·동기화 포함).
 * AI 요청: 첫 인사는 앱 기본 대사(요청 없음) · 내 말마다 친구 대답 1회 → 수다 한 번에 최대 3회 (복습 게임과 같은 가벼운 모델 하루 몫).
 * AI를 쓸 수 없으면 앱 기본 대답으로 이어 가고, 표현 사용은 앱이 확인한다 — 화면에 그대로 알린다.
 */
export function ChatPage() {
  const [data, setData] = useState<{ chunks: TodayChunk[]; sessions: ChatSession[] } | null>(null);
  const [session, setSession] = useState<ChatSession | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [aiOff, setAiOff] = useState(false);
  const [usage, setUsage] = useState<AiUsageResponse | null | undefined>(undefined);

  useEffect(() => {
    void loadChat().then((d) => {
      setData(d);
      // 오늘 하던 수다가 있으면 이어서 (끝난 것도 결과를 보여 준다)
      const today = toDateKey(new Date());
      const mine = d.sessions.filter((s) => s.date === today);
      setSession(mine[mine.length - 1] ?? null);
    });
    // 읽기 전용 (Gemini를 부르지 않음)
    void fetchAiUsage().then(setUsage);
  }, []);

  const all = useMemo(() => {
    if (!data) return [];
    const rest = data.sessions.filter((s) => s.id !== session?.id);
    return session ? [...rest, session] : rest;
  }, [data, session]);

  if (!data) return <Loading />;
  const sum = totals(all);
  const left = usage?.text ? Math.max(0, usage.text.cap - usage.text.used) : null;
  const chunks = session?.chunks ?? data.chunks.map((c) => c.text);
  const live = session && !isFinished(session) ? usedIn(text, chunks) : [];

  const begin = async () => {
    setError(null);
    setAiOff(false);
    setText('');
    setSession(await startChat(data.chunks.map((c) => c.text)));
  };
  const send = async () => {
    if (!session || text.trim().length < 2 || busy) return;
    setBusy(true);
    setNote('');
    const r = await sendChat(session, text, { skipAi: aiOff, onWait: setNote });
    setBusy(false);
    setSession(r.session);
    setText('');
    if (r.error) {
      setError(r.error);
      // 하루 상한·한도 초과면 이번 수다는 끝까지 AI 없이 (다시 보내 봐야 거절)
      if (['daily_cap', 'gemini_quota', 'auto_cap'].includes(r.error.code)) setAiOff(true);
    } else if (!aiOff) setError(null);
    if (!aiOff && !r.error) void fetchAiUsage().then(setUsage);
  };

  return (
    <div className="space-y-4" data-testid="chat-page">
      <PageHeader title="오늘의 수다" description="오늘 배운 표현으로 AI 친구와 영어로 3번 주고받아요. 표현을 쓰면 배지에 ✓와 ⭐!" />
      <p className="text-sm text-muted" data-testid="chat-totals">
        지금까지 수다 {sum.chats}번 · ⭐ {sum.stars}개 · 🏆 {sum.trophies}개
      </p>

      {!chunks.length ? (
        <Card className="space-y-3 p-5" data-testid="chat-empty">
          <p className="font-bold">아직 오늘의 표현이 없어요.</p>
          <p className="text-sm text-muted">대화문을 외우거나 복습하면, 또는 문장을 📌 북마크하거나 ✗ 표시하면 그 표현이 여기 배지로 떠요.</p>
          <div className="flex flex-wrap gap-2">
            <LinkButton to="/dialogues" variant="secondary" size="sm">
              외우기로
            </LinkButton>
            <LinkButton to="/review" variant="secondary" size="sm">
              복습 탭으로
            </LinkButton>
          </div>
        </Card>
      ) : (
        <>
          <Card className="space-y-2.5 p-4" data-testid="chat-badges">
            <p className="text-xs font-bold text-brand">오늘의 표현 · 대화에 넣어 보세요</p>
            <div className="flex flex-wrap gap-1.5">
              {chunks.map((c) => {
                const done = !!session?.used.includes(c);
                const typing = !done && live.includes(c);
                const src = data.chunks.find((x) => x.text === c)?.source;
                return (
                  <span
                    key={c}
                    title={src ? SOURCE_LABEL[src] : undefined}
                    className={`rounded-full px-3 py-1 text-sm font-bold ${done ? 'bg-ok text-white' : typing ? 'bg-ok-soft text-ok' : 'bg-brand-soft text-brand'}`}
                    data-testid="chat-badge"
                    data-used={done ? '1' : '0'}
                  >
                    {done ? '✓ ' : typing ? '… ' : ''}
                    <span className="en">{c}</span>
                    {done && ' ⭐'}
                  </span>
                );
              })}
            </div>
          </Card>

          {!session ? (
            <Card className="space-y-3 p-5" data-testid="chat-intro">
              <p className="font-extrabold">AI 친구가 먼저 인사해요. 오늘의 표현을 넣어 영어로 3번 대답해 봐요.</p>
              <p className="text-sm text-muted" data-testid="chat-usage">
                AI 요청은 내 말마다 1회 · 수다 한 번에 최대 3회 (복습 게임과 같은 가벼운 모델 하루 몫
                {left !== null ? ` · 오늘 남은 ${left}/${usage!.text!.cap}회` : usage === null ? ' · 남은 횟수를 확인하지 못했어요' : ''}). AI를 쓸 수 없으면 앱 기본 대답으로 이어 가요.
              </p>
              <Button onClick={() => void begin()} data-testid="chat-start">
                수다 시작
              </Button>
            </Card>
          ) : (
            <Card className="space-y-3 p-4 sm:p-5" data-testid="chat-room">
              {session.messages.map((m) => (
                <Bubble key={m.id} m={m} />
              ))}
              {busy && (
                <p className="text-sm text-muted" data-testid="chat-busy">
                  AI 친구가 생각 중… {note}
                </p>
              )}
              {error && (
                <p className="rounded-xl bg-warn-soft/60 px-3 py-2 text-sm text-warn" data-testid="chat-ai-note">
                  AI 없이 이어 가요 — {error.message} (친구 대답은 앱 기본 대사, 표현 사용은 앱이 확인)
                </p>
              )}
              {!isFinished(session) ? (
                <div className="space-y-2 border-t border-line pt-3">
                  <p className="text-xs font-bold text-subtle" data-testid="chat-turn">
                    내 차례 {myTurns(session) + 1}/{session.maxTurns}
                    {aiOff ? ' · 이번 수다는 AI 없이' : ''}
                  </p>
                  <textarea
                    spellCheck={false}
                    autoCorrect="off"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    rows={2}
                    placeholder="영어로 대답해 보세요"
                    className="w-full rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-[16px]"
                    data-testid="chat-input"
                    autoCapitalize="off"
                    disabled={busy}
                  />
                  <Button disabled={busy || text.trim().length < 2} onClick={() => void send()} data-testid="chat-send">
                    {busy ? '보내는 중…' : aiOff ? '보내기' : '보내기 (AI 1회)'}
                  </Button>
                </div>
              ) : (
                <Reward session={session} onAgain={() => void begin()} />
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function Bubble({ m }: { m: ChatMessage }) {
  const [showKo, setShowKo] = useState(false);
  if (m.role === 'friend')
    return (
      <div className="flex items-start gap-2.5" data-testid="chat-msg" data-role="friend" data-local={m.local ? '1' : '0'}>
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-ink/80 text-sm font-bold text-white">🙋</span>
        <div className="max-w-[85%] rounded-2xl rounded-tl-md bg-canvas px-4 py-3">
          <p className="en text-[17px] font-semibold">{m.text}</p>
          <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-subtle">
            {m.ko && (
              <button type="button" className="underline decoration-dotted" onClick={() => setShowKo((v) => !v)}>
                {showKo ? m.ko : '뜻 보기'}
              </button>
            )}
            {m.local && <span>앱 기본 대사</span>}
          </div>
        </div>
      </div>
    );
  const f = m.feedback;
  return (
    <div className="space-y-1.5" data-testid="chat-msg" data-role="me">
      <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-md bg-brand-soft px-4 py-3">
        <p className="en text-[16px]">{m.text}</p>
      </div>
      {f && (f.used.length > 0 || f.natural || f.corrected || f.tipKo) && (
        <div className="ml-auto max-w-[85%] space-y-0.5 rounded-xl bg-surface px-3 py-2 text-sm ring-1 ring-line" data-testid="chat-feedback" data-ai={f.ai ? '1' : '0'}>
          {f.used.length > 0 && (
            <p className="font-bold text-ok" data-testid="chat-used">
              ⭐ +{f.used.length} <span className="en">{f.used.join(' · ')}</span>
            </p>
          )}
          {f.natural && <p className="font-semibold">{NATURAL_TEXT[f.natural]}</p>}
          {f.corrected && (
            <p>
              더 자연스럽게: <span className="en font-semibold">{f.corrected}</span>
            </p>
          )}
          {f.tipKo && <p className="text-muted">{f.tipKo}</p>}
          {!f.ai && <p className="text-xs text-subtle">AI 없이 앱이 표현 사용만 확인했어요</p>}
        </div>
      )}
    </div>
  );
}

function Reward({ session, onAgain }: { session: ChatSession; onAgain: () => void }) {
  const r = rewardOf(session);
  return (
    <div className="space-y-3 border-t border-line pt-4" data-testid="chat-reward">
      <p className="text-2xl font-extrabold">{r.trophy ? '🏆 오늘의 표현 모두 사용!' : r.stars ? '🎉 수다 끝! 잘했어요' : '🎉 수다 끝!'}</p>
      <p className="text-lg font-bold" data-testid="chat-stars">
        {'⭐'.repeat(r.stars)}
        {'☆'.repeat(Math.max(0, r.total - r.stars))} <span className="text-sm text-muted">{r.stars}/{r.total}개 표현 사용</span>
      </p>
      {r.trophy && (
        <p className="text-sm text-ok" data-testid="chat-trophy">
          배지를 모두 채워 트로피를 받았어요!
        </p>
      )}
      {!r.trophy && r.total > r.stars && (
        <p className="text-sm text-muted">
          못 쓴 표현: <span className="en">{session.chunks.filter((c) => !session.used.includes(c)).join(' · ')}</span> — 다음 수다에서 써 봐요.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onAgain} data-testid="chat-again">
          한 번 더 수다 떨기 (AI 최대 3회)
        </Button>
        <LinkButton to="/review" variant="soft">
          복습 탭으로
        </LinkButton>
      </div>
    </div>
  );
}
