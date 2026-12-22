import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { fetchAiUsage } from '@/services/integrations/aiClient';
import { isFinished, loadChat, myTurns, polishChat, saveChatDialogue, sendChat, startTopicChat, topicsFor, type Topic } from '@/services/chat';
import type { ChatMessage, ChatSession } from '@/repositories/chatStore';
import type { AiUsageResponse } from '@/types/aiApi';
import type { Dialogue } from '@/types/models';
import { toDateKey } from '@/utils/date';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { Button, LinkButton } from '@/components/ui/Button';
import { Loading } from '@/components/ui/Loading';

/**
 * 오늘의 수다 — [오늘의 주제 대화 → 원어민 표현 변환 → 5단계 누적 암기]
 * 1) 앱 주제 풀에서 오늘의 주제 5개 (AI 요청 없음 · 🔄로 다른 5개)
 * 2) 주제를 고르면 AI 친구와 영어로 3번 주고받기 (규칙·미션 없음 · 내 말마다 AI 1회)
 * 3) 끝나면 대화 전체를 원어민 A/B 대화문 + 한국어 + 핵심 Chunk로 다듬기 (AI 1회)
 * 4) ➕ 누르면 외우기 › 수다 대화문에 저장되고 바로 5단계 암기로
 * AI를 쓸 수 없으면 대화는 앱 기본 대답으로 이어 가고, 다듬기는 대화문을 지어내지 않고 이유만 보여 준다.
 */
export function ChatPage() {
  const navigate = useNavigate();
  const today = toDateKey(new Date());
  const [sessions, setSessions] = useState<ChatSession[] | null>(null);
  const [session, setSession] = useState<ChatSession | null>(null);
  const [round, setRound] = useState(0);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'send' | 'polish' | 'save' | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [polishError, setPolishError] = useState<string | null>(null);
  const [aiOff, setAiOff] = useState(false);
  const [usage, setUsage] = useState<AiUsageResponse | null | undefined>(undefined);
  const autoPolished = useRef<string | null>(null);

  useEffect(() => {
    void loadChat().then((d) => {
      setSessions(d.sessions);
      // 오늘 하던 수다가 있으면 이어서 (다듬은 결과도 그대로)
      const mine = d.sessions.filter((s) => s.date === today && s.messages.some((m) => m.role === 'me'));
      const last = mine[mine.length - 1];
      if (last && !last.savedDialogueId) setSession(last);
    });
    // 읽기 전용 (Gemini를 부르지 않음)
    void fetchAiUsage().then(setUsage);
  }, [today]);

  const doneTopics = useMemo(() => new Set((sessions ?? []).filter((s) => s.date === today && s.savedDialogueId && s.topic).map((s) => s.topic!.id)), [sessions, today]);
  const savedToday = useMemo(() => (sessions ?? []).filter((s) => s.date === today && s.savedDialogueId).length, [sessions, today]);
  const topics = useMemo(() => topicsFor(today, round), [today, round]);

  const refreshUsage = () => void fetchAiUsage().then(setUsage);
  const remember = (s: ChatSession) => {
    setSession(s);
    setSessions((all) => [...(all ?? []).filter((x) => x.id !== s.id), s]);
  };

  const polish = async (s: ChatSession) => {
    setBusy('polish');
    setPolishError(null);
    setNote('');
    try {
      const r = await polishChat(s, { onWait: setNote });
      remember(r.session);
      if (r.error) setPolishError(r.error.message);
    } finally {
      setBusy(null);
      refreshUsage();
    }
  };

  // 대화가 끝나면 한 번 자동으로 다듬기 (실패하면 버튼으로 다시)
  useEffect(() => {
    if (!session || !isFinished(session) || session.polished || busy || autoPolished.current === session.id) return;
    autoPolished.current = session.id;
    void polish(session);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, busy]);

  if (!sessions) return <Loading />;
  const left = usage?.text ? Math.max(0, usage.text.cap - usage.text.used) : null;

  const begin = async (t: Topic) => {
    setError(null);
    setPolishError(null);
    setAiOff(false);
    setText('');
    remember(await startTopicChat(t));
  };
  const send = async () => {
    if (!session || text.trim().length < 2 || busy) return;
    setBusy('send');
    setNote('');
    try {
      const r = await sendChat(session, text, { skipAi: aiOff, onWait: setNote });
      remember(r.session);
      setText('');
      if (r.error) {
        setError(r.error);
        // 하루 상한·한도 초과면 이번 수다는 끝까지 AI 없이 (다시 보내 봐야 거절)
        if (['daily_cap', 'gemini_quota', 'auto_cap'].includes(r.error.code)) setAiOff(true);
      } else if (!aiOff) setError(null);
    } finally {
      setBusy(null);
      if (!aiOff) refreshUsage();
    }
  };
  const save = async () => {
    if (!session?.polished) return;
    setBusy('save');
    try {
      const r = await saveChatDialogue(session);
      remember(r.session);
      navigate(`/dialogues/${encodeURIComponent(r.dialogueId)}/memorize`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4" data-testid="chat-page">
      <PageHeader title="오늘의 수다" description="주제를 골라 AI 친구와 영어로 3번 주고받으면, 원어민 대화문으로 다듬어 5단계로 외워요." />

      {!session ? (
        <Card className="space-y-4 p-5" data-testid="chat-topics">
          <div>
            <p className="font-extrabold">오늘의 주제</p>
            <p className="text-sm text-muted">하나를 골라 가볍게 얘기해요. 규칙은 없어요 — 영어가 막히면 한국어를 섞어도 괜찮아요.</p>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {topics.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => void begin(t)}
                className="flex items-center justify-between gap-2 rounded-2xl border border-line bg-surface px-4 py-3.5 text-left text-[15px] font-semibold transition hover:border-brand hover:bg-brand-soft/40"
                data-testid="chat-topic"
                data-id={t.id}
              >
                <span>{t.ko}</span>
                {doneTopics.has(t.id) && <span className="text-xs font-bold text-ok">✓ 오늘 함</span>}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void begin(topics[Math.floor(Math.random() * topics.length)])} data-testid="chat-topic-random">
              🎲 오늘의 주제 자동 선택
            </Button>
            <Button variant="secondary" onClick={() => setRound((r) => r + 1)} data-testid="chat-topic-reroll">
              🔄 다른 주제
            </Button>
          </div>
          <UsageNote left={left} usage={usage} />
          {savedToday > 0 && (
            <p className="text-sm text-ok" data-testid="chat-saved-today">
              오늘 만든 수다 대화문 {savedToday}개 ·{' '}
              <LinkButton to="/dialogues?tab=chat" variant="ghost" size="sm">
                외우기에서 보기
              </LinkButton>
            </p>
          )}
        </Card>
      ) : (
        <Card className="space-y-3 p-4 sm:p-5" data-testid="chat-room">
          <p className="text-sm font-bold text-brand" data-testid="chat-topic-title">
            💬 {session.topic?.ko ?? '오늘 하루 이야기'}
          </p>
          {session.messages.map((m) => (
            <Bubble key={m.id} m={m} />
          ))}
          {busy === 'send' && (
            <p className="text-sm text-muted" data-testid="chat-busy">
              AI 친구가 생각 중… {note}
            </p>
          )}
          {error && (
            <p className="rounded-xl bg-warn-soft/60 px-3 py-2 text-sm text-warn" data-testid="chat-ai-note">
              AI 없이 이어 가요 — {error.message} (친구 대답은 앱 기본 대사)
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
                autoCapitalize="off"
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={2}
                placeholder="영어로 편하게 대답해 보세요"
                className="w-full rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-[16px]"
                data-testid="chat-input"
                disabled={!!busy}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button disabled={!!busy || text.trim().length < 2} onClick={() => void send()} data-testid="chat-send">
                  {busy === 'send' ? '보내는 중…' : '보내기'}
                </Button>
                <button type="button" className="text-sm font-semibold text-subtle underline" onClick={() => setSession(null)} data-testid="chat-change-topic">
                  주제 바꾸기
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3 border-t border-line pt-4">
              {busy === 'polish' && (
                <p className="text-sm font-semibold text-brand" data-testid="chat-polishing">
                  ✨ 원어민 버전으로 다듬는 중… {note}
                </p>
              )}
              {polishError && (
                <div className="space-y-2 rounded-xl bg-warn-soft/60 px-3 py-2.5 text-sm text-warn" data-testid="chat-polish-error">
                  <p>원어민 버전으로 다듬지 못했어요 — {polishError}</p>
                  <p className="text-xs">대화문을 지어내지 않았어요. 잠시 뒤 다시 다듬을 수 있어요 (대화 기록은 그대로 있어요).</p>
                  <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void polish(session)} data-testid="chat-polish-retry">
                    다시 다듬기 (AI 1회)
                  </Button>
                </div>
              )}
              {session.polished && <Polished d={session.polished} />}
              {session.polished &&
                (session.savedDialogueId ? (
                  <LinkButton to={`/dialogues/${encodeURIComponent(session.savedDialogueId)}/memorize`} size="xl" className="w-full" data-testid="chat-open-memorize">
                    5단계 암기 이어서 하기
                  </LinkButton>
                ) : (
                  <Button size="xl" className="w-full" disabled={!!busy} onClick={() => void save()} data-testid="chat-save">
                    ➕ 이 대화문으로 5단계 암기하기
                  </Button>
                ))}
              <Button variant="secondary" disabled={!!busy} onClick={() => setSession(null)} data-testid="chat-again">
                새 주제로 한 번 더
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function UsageNote({ left, usage }: { left: number | null; usage: AiUsageResponse | null | undefined }) {
  return (
    <p className="text-xs text-subtle" data-testid="chat-usage">
      AI 요청: 대화 3회 + 다듬기 1회 (가벼운 AI 하루 몫{left !== null ? ` · 오늘 남은 ${left}/${usage!.text!.cap}회` : usage === null ? ' · 남은 횟수를 확인하지 못했어요' : ''}). AI를 쓸 수 없으면 대화는 앱 기본 대답으로 이어 가요.
    </p>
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
          {m.ko && (
            <button type="button" className="mt-1 text-xs text-subtle underline decoration-dotted" onClick={() => setShowKo((v) => !v)}>
              {showKo ? m.ko : '뜻 보기'}
            </button>
          )}
        </div>
      </div>
    );
  return (
    <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-md bg-brand-soft px-4 py-3" data-testid="chat-msg" data-role="me">
      <p className="en text-[16px]">{m.text}</p>
    </div>
  );
}

/** 원어민 버전 대화문 미리 보기 — 핵심 Chunk는 노란 표시 */
function Polished({ d }: { d: Dialogue }) {
  return (
    <div className="space-y-3 rounded-2xl border-2 border-brand/30 bg-brand-soft/20 p-4" data-testid="chat-polished">
      <div>
        <p className="text-xs font-bold text-brand">✨ 원어민 버전</p>
        <p className="text-lg font-extrabold" data-testid="chat-polished-title">
          {d.title}
        </p>
        {d.situation && <p className="text-sm text-muted">{d.situation}</p>}
      </div>
      <ol className="space-y-2.5" data-testid="chat-polished-lines">
        {d.lines.map((l) => (
          <li key={l.id} className="flex items-start gap-2.5">
            <span className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold text-white ${l.speaker === 'A' ? 'bg-ink/80' : 'bg-brand'}`}>{l.speaker === 'A' ? '친' : '나'}</span>
            <div className="min-w-0">
              <p className="en text-[16px] leading-relaxed">
                {l.segments.map((s, i) => (
                  <span key={i} className={s.kind === 'key' ? 'rounded bg-key px-0.5 font-semibold text-key-ink' : ''}>
                    {i > 0 && !/^[.,!?;:]/.test(s.text) ? ' ' : ''}
                    {s.text}
                  </span>
                ))}
              </p>
              <p className="text-sm text-muted">{l.korean}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="space-y-1.5" data-testid="chat-polished-chunks">
        <p className="text-xs font-bold text-subtle">핵심 표현 {d.chunkUsages?.length ?? 0}개</p>
        <ul className="flex flex-wrap gap-1.5">
          {(d.chunkUsages ?? []).map((u) => (
            <li key={u.learningItemId} className="rounded-full bg-key px-3 py-1 text-sm">
              <span className="en font-semibold text-key-ink">{u.text}</span>
              {u.meaningInContext && <span className="ml-1 text-muted">{u.meaningInContext}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
