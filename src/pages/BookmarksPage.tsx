import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { bookmarkStore, questionStore, repos } from '@/repositories';
import { questionsForBookmark, type SentenceQuestion } from '@/repositories/questionStore';
import { VERDICT_LABEL } from '@/services/questions';
import type { BookmarkItem, BookmarkNote } from '@/repositories/bookmarkStore';
import { bookmarkExercise, checkBookmarkAnswer, dueBookmarks, type BookmarkCheck } from '@/services/bookmarks/bookmarkReview';
import { checkMySentence, fetchMissingExamples, missingExamples, type SentFeedback } from '@/services/bookmarks/bookmarkCoach';
import { coachDeps, syncMistakeLines } from '@/services/bookmarks';
import { AI_BMEXAMPLES_PROMPT_VERSION } from '@/types/aiApi';
import { MODE_INFO, OUTPUT_MODES, modeOfDay, roleplayScene, type MixedItem, type OutputMode, type RoleplayScene } from '@/services/bookmarks/outputModes';
import { loadMixedSet } from '@/services/bookmarks/mixedLoader';
import { reviewDateLabel } from '@/services/dialogueReview';
import { RATING_LABEL_KO } from '@/services/scheduler';
import { lineText } from '@/services/mistakes/practice';
import { useLiveData } from '@/hooks/useLiveData';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, SectionTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Loading } from '@/components/ui/Loading';
import { EmptyState } from '@/components/ui/EmptyState';
import { QuestionCard, type Grade } from './PracticePage';
import { createId } from '@/utils/id';
import { toDateKey } from '@/utils/date';
import type { DialogueLine, Rating } from '@/types/models';

const LEVEL_LABEL = { 1: '빈칸 70%', 2: '전체 영작' } as const;
const MYSENTENCE_LABEL: Record<Rating, string> = { wrong: '못 썼어요', hard: '겨우 썼어요', easy: '잘 썼어요' };

type Result = 'good' | 'mid' | 'bad';
interface Session {
  mode: OutputMode;
  items: MixedItem[];
  index: number;
  results: Result[];
}

/**
 * 북마크 문장 — 대화문에서 드래그해 저장한 문장을 복습 주기에 맞춰 아웃풋으로 복습한다.
 * 복습 방식은 날마다 무작위 (역할극 · 내 문장 만들기 · 섞어 풀기). 단계: 1단계 빈칸 70% → 2단계 전체 영작.
 * 상황 예문 2개는 Gemini가 만든다 (북마크 저장·'예문 만들기'를 눌렀을 때만, 서버 하루 상한·무료 한도 안).
 */
export function BookmarksPage() {
  const items = useLiveData(() => bookmarkStore.list(), []);
  const notes = useLiveData(() => bookmarkStore.notes(), []);
  const toast = useToast();
  const confirm = useConfirm();
  const [session, setSession] = useState<Session | null>(null);
  const [mode, setMode] = useState<OutputMode>(() => modeOfDay());
  const [starting, setStarting] = useState(false);
  // 보관함의 '✗ 이 줄 틀렸어요'도 같은 복습으로 (다른 기기에서 담은 것 포함, AI 호출 없음)
  useEffect(() => {
    void syncMistakeLines().catch(() => undefined);
  }, []);
  if (!items || !notes) return <Loading />;
  const today = modeOfDay();
  const due = dueBookmarks(items);
  const next = items
    .filter((x) => !due.includes(x) && x.review.nextReviewAt)
    .sort((a, b) => (a.review.nextReviewAt ?? '').localeCompare(b.review.nextReviewAt ?? ''))[0];
  const noExamples = missingExamples(items, notes);

  const start = async () => {
    setStarting(true);
    try {
      const list: MixedItem[] = mode === 'mixed' ? await loadMixedSet(due) : due.map((x) => ({ kind: 'bookmark', id: x.id }));
      if (!list.length) {
        toast(mode === 'mixed' ? '섞어 풀 문제가 없어요. 북마크를 저장하거나 대화문 암기를 시작해 보세요.' : '오늘 복습할 북마크 문장이 없어요.', 'info');
        return;
      }
      setSession({ mode, items: list, index: 0, results: [] });
    } finally {
      setStarting(false);
    }
  };

  if (session) {
    const done = session.index >= session.items.length;
    const cur = session.items[session.index];
    const advance = (r: Result) => setSession((s) => (s ? { ...s, index: s.index + 1, results: [...s.results, r] } : s));
    const info = MODE_INFO[session.mode];
    return (
      <div className="space-y-5" data-testid="bookmarks-page">
        <PageHeader
          title={`${info.icon} ${info.label}`}
          description={done ? undefined : info.desc}
          action={
            !done && (
              <Button size="sm" variant="ghost" onClick={() => setSession(null)}>
                그만하기
              </Button>
            )
          }
        />
        {done ? (
          <Card className="space-y-3 p-5" data-testid="bookmark-summary">
            <p className="text-2xl font-extrabold">
              {session.results.filter((r) => r === 'good').length} / {session.items.length} 잘했어요
            </p>
            <p className="text-sm text-muted">
              겨우 {session.results.filter((r) => r === 'mid').length} · 틀림 {session.results.filter((r) => r === 'bad').length} — 북마크 문장은 복습 간격에 맞춰(틀리면 10분 뒤) 다시 나오고, 섞어 풀기에서 틀린 표현은 보관함에 담겼어요.
            </p>
            <Button onClick={() => setSession(null)} data-testid="bookmark-done">
              목록으로
            </Button>
          </Card>
        ) : cur.kind === 'practice' ? (
          <QuestionCard key={`p${session.index}`} q={cur.q} no={session.index + 1} total={session.items.length} wasWrong={cur.from === 'mistake'} onGraded={(g: Grade) => advance(g === 'right' ? 'good' : 'bad')} />
        ) : (
          <BookmarkStep key={`b${session.index}`} id={cur.id} items={items} notes={notes} mode={session.mode} no={session.index + 1} total={session.items.length} onDone={advance} />
        )}
      </div>
    );
  }

  const info = MODE_INFO[mode];
  return (
    <div className="space-y-6" data-testid="bookmarks-page">
      <PageHeader title="북마크 문장" description="대화문에서 드래그해 저장한 문장과 암기할 때 ‘✗ 이 줄 틀렸어요’로 담은 줄이에요. 복습 주기에 맞춰, 날마다 다른 방식(역할극 · 내 문장 만들기 · 섞어 풀기)으로 말하고 쓰는 연습을 해요." />

      <Card className="space-y-3 p-4" data-testid="output-today" data-mode={mode}>
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-brand">{mode === today ? '오늘의 복습 방식' : '다른 방식으로'}</p>
            <p className="text-lg font-extrabold" data-testid="output-mode">
              {info.icon} {info.label}
            </p>
            <p className="text-sm text-muted">{info.desc}</p>
          </div>
          <Button disabled={starting || (mode !== 'mixed' && !due.length)} onClick={() => void start()} data-testid="bookmark-start">
            {starting ? '준비 중…' : mode === 'mixed' ? '섞어 풀기 시작' : `복습 시작 (${due.length})`}
          </Button>
        </div>
        <p className="text-sm text-muted" data-testid="bookmark-due-count">
          오늘 복습할 북마크 {due.length}개
          {due.length
            ? ` · 빈칸 70% ${due.filter((x) => x.level === 1).length}개 · 전체 영작 ${due.filter((x) => x.level === 2).length}개`
            : next
              ? ` · 다음 복습: ${reviewDateLabel(next.review.nextReviewAt)}`
              : ' · 저장한 문장이 생기면 바로 오늘 복습에 나와요.'}
        </p>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-subtle">다른 방식:</span>
          {OUTPUT_MODES.filter((m) => m !== mode).map((m) => (
            <button key={m} type="button" className="rounded-full border border-line px-2.5 py-1 font-semibold text-muted hover:text-ink" onClick={() => setMode(m)} data-testid={`output-mode-${m}`}>
              {MODE_INFO[m].icon} {MODE_INFO[m].label}
              {m === today ? ' (오늘)' : ''}
            </button>
          ))}
        </div>
      </Card>

      <Card className="p-4 text-sm text-muted">
        <b className="text-ink">저장하는 법</b> · 대화문 화면이나 암기 화면에서 영어를 드래그해 고르면(아이패드는 길게 눌러 선택) 화면 아래에 <b className="text-ink">📌 북마크 문장으로 저장</b> 버튼이 떠요. 암기 4·5단계에서 <b className="text-ink">✗ 이 줄 틀렸어요</b>를 누른 줄도 여기로 들어와요. 들어오면 잠시 뒤 Gemini가 문장 속 Chunk 설명과 상황 예문 2~3개를 만들어 둬요.
      </Card>

      <section>
        <SectionTitle action={<span className="text-sm text-muted">{items.length}개</span>}>저장한 문장</SectionTitle>
        {noExamples.length > 0 && <ExamplesMaker count={noExamples.length} />}
        {items.length === 0 ? (
          <EmptyState icon="bookmark" title="아직 저장한 문장이 없어요">
            대화문에서 외우고 싶은 영어를 드래그해 저장해 보세요.
          </EmptyState>
        ) : (
          <Card className="divide-y divide-line" data-testid="bookmark-list">
            {items.map((x) => (
              <div key={x.id} className="flex items-start gap-3 px-4 py-3" data-testid="bookmark-row">
                <div className="min-w-0 flex-1">
                  <p className="en font-semibold">{x.text}</p>
                  {x.contextKo && <p className="text-sm text-muted">{x.contextKo}</p>}
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-subtle">
                    <Badge tone={x.level === 2 ? 'brand' : 'info'}>{LEVEL_LABEL[x.level]}</Badge>
                    {x.fromMistake && (
                      <Badge tone="danger" className="!py-0">
                        ✗ 틀린 줄
                      </Badge>
                    )}
                    <span>{due.includes(x) ? '오늘 복습' : `다음 ${reviewDateLabel(x.review.nextReviewAt)}`}</span>
                    {x.review.reviewCount > 0 && <span>· 복습 {x.review.reviewCount}회</span>}
                    {x.dialogueId && (
                      <Link to={`/dialogues/${x.dialogueId}`} className="truncate font-semibold text-brand">
                        · {x.dialogueTitle || '대화문'}
                      </Link>
                    )}
                  </div>
                  <ConfusedNotes item={x} compact />
                  {notes[x.id] ? (
                    <details className="mt-1.5 text-sm" data-testid="bookmark-row-examples">
                      <summary className="cursor-pointer text-xs font-semibold text-brand">
                        {notes[x.id].chunks.length ? `Chunk ${notes[x.id].chunks.length}개 · ` : ''}상황 예문 {notes[x.id].examples.length}개
                      </summary>
                      <NoteView note={notes[x.id]} />
                    </details>
                  ) : null}
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="bookmark-remove"
                  onClick={async () => {
                    const ok = await confirm({ title: '북마크 문장을 지울까요?', message: `“${x.text}” — 이 문장의 영작 복습 기록도 함께 지워져요. 대화문·학습 기록은 그대로예요.`, confirmLabel: '지우기', danger: true });
                    if (!ok) return;
                    await bookmarkStore.remove(x.id);
                    toast('북마크 문장을 지웠어요');
                  }}
                >
                  지우기
                </Button>
              </div>
            ))}
          </Card>
        )}
      </section>
    </div>
  );
}

// ─────────────────────────────────────────────
// 상황 예문
// ─────────────────────────────────────────────

function NoteView({ note }: { note: BookmarkNote }) {
  return (
    <div className="mt-1.5 space-y-2">
      {note.chunks.length > 0 && (
        <ul className="space-y-1" data-testid="bookmark-chunks">
          {note.chunks.map((c, i) => (
            <li key={i} className="rounded-xl bg-key/40 px-3 py-2" data-testid="bookmark-chunk">
              <p>
                <b className="en text-ink">{c.text}</b> <span className="text-sm text-muted">· {c.meaningKo}</span>
              </p>
              {c.tip && <p className="text-xs text-subtle">{c.tip}</p>}
            </li>
          ))}
        </ul>
      )}
      <ul className="space-y-1.5" data-testid="bookmark-examples">
        {note.examples.map((e, i) => (
          <li key={i} className="rounded-xl bg-canvas px-3 py-2" data-testid="bookmark-example">
            {e.situationKo && <p className="text-xs font-semibold text-subtle">{e.situationKo}</p>}
            <p className="en font-semibold text-ink">{e.en}</p>
            <p className="text-sm text-muted">{e.ko}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 학습 노트가 없거나 예전 것(Chunk 없음)인 북마크가 있을 때 — 눌러서 만들기 (Gemini 요청 1회로 최대 10문장) */
function ExamplesMaker({ count, compact }: { count: number; compact?: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetchMissingExamples(coachDeps);
      if (r.ok) toast(r.count ? `Chunk 설명·상황 예문을 만들었어요 (${r.count}문장)` : '이미 만들어 두었어요', 'success');
      else setErr(r.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={`${compact ? '' : 'mb-3 '}flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-line-strong px-3 py-2.5 text-sm`} data-testid="examples-maker">
      <p className="min-w-0 flex-1 text-muted">
        {compact ? '이 문장의 Chunk 설명·상황 예문이 아직 없어요.' : `Chunk 설명·상황 예문이 없는 문장 ${count}개`} <span className="text-subtle">· Gemini 무료 한도 안에서 요청 1회 (한 번에 최대 10문장)</span>
        {err && <span className="mt-1 block text-danger" data-testid="examples-error">{err}</span>}
      </p>
      <Button size="sm" variant="soft" disabled={busy} onClick={() => void run()} data-testid="examples-make">
        {busy ? '만드는 중… (보통 30초~2분)' : '✨ Chunk·예문 만들기'}
      </Button>
    </div>
  );
}

function NoteBlock({ note }: { note: BookmarkNote | undefined }) {
  const current = note?.version === AI_BMEXAMPLES_PROMPT_VERSION;
  return (
    <div className="space-y-1" data-testid="bookmark-examples-block">
      <p className="text-xs font-bold text-subtle">문장 속 Chunk · 잘 쓰이는 상황</p>
      {note && <NoteView note={note} />}
      {!current && <ExamplesMaker count={1} compact />}
    </div>
  );
}

// ─────────────────────────────────────────────
// 문제
// ─────────────────────────────────────────────

function BookmarkStep(props: { id: string; items: BookmarkItem[]; notes: Record<string, BookmarkNote>; mode: OutputMode; no: number; total: number; onDone: (r: Result) => void }) {
  const item = props.items.find((x) => x.id === props.id);
  if (!item)
    return (
      <Card className="space-y-3 p-5">
        <p className="text-sm text-muted">이 문장은 지워졌어요.</p>
        <Button onClick={() => props.onDone('mid')}>다음 문제</Button>
      </Card>
    );
  const ex = props.notes[item.id];
  if (props.mode === 'mysentence') return <MySentenceQuestion item={item} examples={ex} no={props.no} total={props.total} onDone={props.onDone} />;
  if (props.mode === 'roleplay') return <RoleplayQuestion item={item} examples={ex} no={props.no} total={props.total} onDone={props.onDone} />;
  return <BookmarkQuestion item={item} examples={ex} no={props.no} total={props.total} onDone={props.onDone} />;
}

const resultOf = (r: Rating): Result => (r === 'easy' ? 'good' : r === 'hard' ? 'mid' : 'bad');

async function logRating(item: BookmarkItem, r: Rating, accuracy: number | null, keepLevel = false) {
  await bookmarkStore.rate(item.id, r, { keepLevel });
  const now = new Date();
  await repos.studyLogs.add({ id: createId(), timestamp: now.toISOString(), date: toDateKey(now), activity: 'composition', itemType: 'sentence', itemId: item.id, rating: r, ...(accuracy !== null ? { accuracy } : {}), isReview: true });
}

function RoleplayQuestion(props: { item: BookmarkItem; examples: BookmarkNote | undefined; no: number; total: number; onDone: (r: Result) => void }) {
  const id = props.item.dialogueId;
  const dialogue = useLiveData(async () => (id ? ((await repos.dialogues.get(id)) ?? null) : null), [id]);
  if (dialogue === undefined) return <Loading />;
  const scene = roleplayScene(dialogue ?? undefined, props.item);
  return <BookmarkQuestion {...props} scene={scene} roleplay />;
}

function Bubble({ line, who, tone }: { line: DialogueLine; who: string; tone: 'partner' | 'reply' }) {
  return (
    <div className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 ${tone === 'partner' ? 'bg-canvas' : 'bg-info-soft/60'}`} data-testid={tone === 'partner' ? 'roleplay-partner' : 'roleplay-reply'}>
      <p className="text-xs font-bold text-subtle">{who}</p>
      <p className="en text-[16px] leading-relaxed font-semibold">{lineText(line)}</p>
      {line.korean && <p className="text-sm text-muted">{line.korean}</p>}
    </div>
  );
}

function BookmarkQuestion({ item, examples, no, total, onDone, scene, roleplay }: { item: BookmarkItem; examples: BookmarkNote | undefined; no: number; total: number; onDone: (r: Result) => void; scene?: RoleplayScene | null; roleplay?: boolean }) {
  const ex = bookmarkExercise(item);
  const [mine, setMine] = useState('');
  const [check, setCheck] = useState<BookmarkCheck | null>(null);
  const [saving, setSaving] = useState(false);
  const whole = item.contextEn === item.text || !ex.parts.some((p) => !p.target);

  const rate = async (r: Rating) => {
    setSaving(true);
    try {
      await logRating(item, r, check && mine.trim() ? check.ratio : null);
    } finally {
      setSaving(false);
    }
    onDone(resultOf(r));
  };

  return (
    <Card className="space-y-4 p-5" data-testid="bookmark-question" data-level={item.level} data-kind={scene ? 'roleplay' : 'cloze'}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone="brand">
          {no} / {total}
        </Badge>
        <Badge tone={item.level === 2 ? 'brand' : 'info'}>{item.level === 1 ? `빈칸 ${ex.hiddenWords}/${ex.totalWords}` : '전체 영작 (암기)'}</Badge>
        {scene && <Badge tone="peach">🎭 {scene.title}</Badge>}
        {item.fromMistake && <Badge tone="danger">✗ 틀렸던 줄</Badge>}
        {roleplay && !scene && <Badge>대화문이 없어 일반 영작으로</Badge>}
      </div>
      {scene && (
        <div className="space-y-2" data-testid="roleplay-scene">
          {scene.partner ? <Bubble line={scene.partner} who={`상대 (${scene.partner.speaker})`} tone="partner" /> : <p className="text-sm text-muted">대화를 내가 먼저 시작해요.</p>}
          <p className="text-xs font-bold text-brand">내 차례 ({scene.mine.speaker}) — 이렇게 말하고 싶어요</p>
        </div>
      )}
      <p className="text-xl leading-relaxed font-extrabold" data-testid="bookmark-prompt">
        {ex.promptKo || '(저장할 때 한국어 뜻이 없었어요 — 영어 문맥을 보고 떠올려 보세요)'}
      </p>
      <p className="en text-[17px] leading-loose" data-testid="bookmark-cloze">
        {ex.parts.map((p, i) =>
          !p.target ? (
            <span key={i} className="text-subtle">
              {p.text}
            </span>
          ) : p.hidden && !check ? (
            <span key={i} className="mx-0.5 inline-block rounded-md border-b-2 border-brand bg-brand-soft align-baseline" style={{ width: `${Math.max(2, p.text.length) * 0.62}em` }} data-testid="bookmark-blank">
              &nbsp;
            </span>
          ) : (
            <span key={i} className={`font-semibold ${p.hidden ? 'text-brand' : 'text-ink'}`}>
              {p.text}
            </span>
          ),
        )}
      </p>
      {!check && <ConfusedNotes item={item} hintOnly />}
      <textarea
        value={mine}
        onChange={(e) => setMine(e.target.value)}
        disabled={!!check}
        rows={3}
        lang="en"
        autoCapitalize="sentences"
        autoCorrect="off"
        spellCheck={false}
        placeholder={scene ? '내 대사를 영어로 말하거나 써 보세요' : whole ? '문장 전체를 영어로 써 보세요 (말로만 해 봐도 돼요)' : '진하게 표시된 부분 전체를 영어로 써 보세요 (말로만 해 봐도 돼요)'}
        className="en w-full rounded-2xl border border-line bg-surface p-3 text-[17px] leading-relaxed outline-none focus:border-brand disabled:bg-canvas"
        data-testid="bookmark-input"
      />
      {!check ? (
        <Button onClick={() => setCheck(checkBookmarkAnswer(item.text, mine))} data-testid="bookmark-check">
          {mine.trim() ? '정답 확인' : '말로 해 봤어요 · 정답 보기'}
        </Button>
      ) : (
        <div className="space-y-3">
          <div className="rounded-2xl bg-ok-soft/60 p-3.5">
            <p className="text-xs font-bold text-ok">정답</p>
            <p className="en mt-1 text-[17px] leading-relaxed" data-testid="bookmark-answer">
              {mine.trim()
                ? check.words.map((w, i) => (
                    <span key={i} className={w.ok ? '' : 'rounded bg-danger-soft px-0.5 text-danger'}>
                      {i ? ' ' : ''}
                      {w.text}
                    </span>
                  ))
                : item.text}
            </p>
          </div>
          {mine.trim() && (
            <p className="text-sm text-muted" data-testid="bookmark-auto">
              정답 단어 {Math.round(check.ratio * 100)}% 맞음{check.words.some((w) => !w.ok) ? ' · 빨간 단어를 놓쳤어요' : ''} — 스스로 평가해 주세요
            </p>
          )}
          {scene?.reply && <Bubble line={scene.reply} who={`상대의 대답 (${scene.reply.speaker})`} tone="reply" />}
          <ConfusedNotes item={item} />
          <NoteBlock note={examples} />
          <div className="flex flex-wrap gap-2">
            {(['wrong', 'hard', 'easy'] as Rating[]).map((r) => (
              <Button key={r} variant={(mine.trim() ? check.suggest : 'easy') === r ? 'primary' : 'secondary'} disabled={saving} onClick={() => void rate(r)} data-testid={`bookmark-rate-${r}`}>
                {RATING_LABEL_KO[r]}
              </Button>
            ))}
          </div>
          <p className="text-xs text-subtle">
            {item.level === 1 ? '확실히 외웠어요 → 다음 복습부터 전체 영작(암기)' : '틀렸어요 → 다시 빈칸 70%부터'} · 틀리면 10분 뒤 다시 나와요
          </p>
        </div>
      )}
    </Card>
  );
}

function MySentenceQuestion({ item, examples, no, total, onDone }: { item: BookmarkItem; examples: BookmarkNote | undefined; no: number; total: number; onDone: (r: Result) => void }) {
  const [mine, setMine] = useState('');
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ai, setAi] = useState<{ busy: boolean; fb: SentFeedback | null; err: string | null }>({ busy: false, fb: null, err: null });
  const usage = checked && mine.trim() ? checkBookmarkAnswer(item.text, mine).ratio : null;

  const askAi = async () => {
    setAi({ busy: true, fb: null, err: null });
    const r = await checkMySentence(coachDeps, item, mine);
    setAi(r.ok ? { busy: false, fb: r.feedback, err: null } : { busy: false, fb: null, err: r.message });
  };
  const rate = async (r: Rating) => {
    setSaving(true);
    try {
      // 표현을 보고 쓰는 연습이라 단계(빈칸 70% / 전체 영작)는 그대로, 복습 간격만
      await logRating(item, r, null, true);
    } finally {
      setSaving(false);
    }
    onDone(resultOf(r));
  };
  const suggest: Rating = usage === null ? 'easy' : ai.fb ? (ai.fb.natural && ai.fb.usesExpression ? 'easy' : 'hard') : usage >= 0.8 ? 'easy' : usage >= 0.4 ? 'hard' : 'wrong';

  return (
    <Card className="space-y-4 p-5" data-testid="mysentence-question">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone="brand">
          {no} / {total}
        </Badge>
        <Badge tone="butter">✍️ 내 문장 만들기</Badge>
        {item.fromMistake && <Badge tone="danger">✗ 틀렸던 줄</Badge>}
      </div>
      <div className="rounded-2xl bg-key/40 p-3.5">
        <p className="text-xs font-bold text-key-ink">이 표현을 넣어 보세요</p>
        <p className="en mt-1 text-xl font-extrabold" data-testid="mysentence-target">
          {item.text}
        </p>
        {item.contextKo && <p className="mt-0.5 text-sm text-muted">원래 문장 뜻: {item.contextKo}</p>}
      </div>
      <ConfusedNotes item={item} />
      <NoteBlock note={examples} />
      <textarea
        value={mine}
        onChange={(e) => setMine(e.target.value)}
        disabled={checked}
        rows={3}
        lang="en"
        autoCapitalize="sentences"
        autoCorrect="off"
        spellCheck={false}
        placeholder="이 표현으로 내 이야기를 영어 한 문장으로 (오늘 있었던 일, 내 계획 등)"
        className="en w-full rounded-2xl border border-line bg-surface p-3 text-[17px] leading-relaxed outline-none focus:border-brand disabled:bg-canvas"
        data-testid="mysentence-input"
      />
      {!checked ? (
        <Button onClick={() => setChecked(true)} data-testid="mysentence-check">
          {mine.trim() ? '다 썼어요' : '말로 해 봤어요'}
        </Button>
      ) : (
        <div className="space-y-3">
          {usage !== null && (
            <p className="text-sm" data-testid="mysentence-usage">
              {usage >= 0.8 ? <span className="font-semibold text-ok">✓ 표현을 넣었어요</span> : usage >= 0.4 ? <span className="font-semibold text-warn">△ 표현이 일부만 보여요</span> : <span className="font-semibold text-danger">✗ 표현이 안 보여요</span>}
              <span className="text-muted"> · 활용형(시제·인칭)으로 바꿔 썼다면 괜찮아요</span>
            </p>
          )}
          {mine.trim() && !ai.fb && (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="soft" disabled={ai.busy} onClick={() => void askAi()} data-testid="mysentence-ai">
                {ai.busy ? '보는 중… (보통 30초~2분)' : '✨ 자연스러운지 봐 주기'}
              </Button>
              <span className="text-xs text-subtle">Gemini 무료 한도 안에서 1회 · 한도가 차면 멈춰요</span>
            </div>
          )}
          {ai.err && (
            <p className="text-sm text-danger" data-testid="mysentence-ai-error">
              {ai.err}
            </p>
          )}
          {ai.fb && (
            <div className={`rounded-2xl p-3.5 ${ai.fb.natural ? 'bg-ok-soft/60' : 'bg-warn-soft/60'}`} data-testid="mysentence-feedback">
              <p className="text-xs font-bold">{ai.fb.natural ? '✓ 자연스러워요' : '고치면 더 자연스러워요'}</p>
              {!ai.fb.natural && ai.fb.corrected && <p className="en mt-1 text-[17px] font-semibold">{ai.fb.corrected}</p>}
              <p className="mt-1 text-sm text-muted">{ai.fb.feedbackKo}</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {(['wrong', 'hard', 'easy'] as Rating[]).map((r) => (
              <Button key={r} variant={suggest === r ? 'primary' : 'secondary'} disabled={saving} onClick={() => void rate(r)} data-testid={`mysentence-rate-${r}`}>
                {MYSENTENCE_LABEL[r]}
              </Button>
            ))}
          </div>
          <p className="text-xs text-subtle">평가에 따라 다음 복습 날짜가 정해져요 (단계는 그대로).</p>
        </div>
      )}
    </Card>
  );
}

const VERDICT_TEXT = { common: 'text-ok', ok: 'text-info', awkward: 'text-danger' } as const;

/**
 * 💭 헷갈렸던 표현 — 암기 화면에서 이 줄에 대해 AI에게 묻고 ☆ 북마크한 것을 작게 보여 준다
 * - hintOnly: 정답 확인 전 (답을 미리 보여 주지 않고 있다는 것만)
 * - compact: 목록 줄 (접어 둠)
 */
function ConfusedNotes({ item, hintOnly, compact }: { item: BookmarkItem; hintOnly?: boolean; compact?: boolean }) {
  const all = useLiveData(() => questionStore.list(), []);
  const saved = questionsForBookmark(all ?? [], item).filter((q) => q.saved);
  if (!saved.length) return null;
  if (hintOnly)
    return (
      <p className="text-xs text-subtle" data-testid="confused-hint">
        💭 전에 헷갈렸던 표현 {saved.length}개 — 정답 확인 뒤에 보여요
      </p>
    );
  const list = (
    <ul className="space-y-1" data-testid="confused-list">
      {saved.map((q) => (
        <ConfusedRow key={q.id} q={q} />
      ))}
    </ul>
  );
  if (compact)
    return (
      <details className="mt-1.5 text-sm" data-testid="bookmark-row-confused">
        <summary className="cursor-pointer text-xs font-semibold text-butter-ink">💭 헷갈렸던 표현 {saved.length}개</summary>
        <div className="mt-1">{list}</div>
      </details>
    );
  return (
    <div className="rounded-xl border border-dashed border-line px-3 py-2" data-testid="confused-notes">
      <p className="mb-1 text-[11px] font-bold text-subtle">💭 헷갈렸던 표현</p>
      {list}
    </div>
  );
}

function ConfusedRow({ q }: { q: SentenceQuestion }) {
  const first = q.answerKo.split(/(?<=[.!?。])\s|(?<=요\.)\s/)[0];
  return (
    <li className="text-xs leading-relaxed text-muted" data-testid="confused-row">
      {q.mine ? (
        <>
          <span className="en text-[13px] font-semibold text-ink">{q.mine.en}</span> <b className={VERDICT_TEXT[q.mine.verdict]}>· {VERDICT_LABEL[q.mine.verdict]}</b>
          {q.mine.noteKo && <span className="block">{q.mine.noteKo}</span>}
        </>
      ) : (
        <>
          <span className="font-semibold text-ink">Q. {q.question}</span>
          <span className="block">{first}</span>
        </>
      )}
      {q.alternatives[0] && (
        <span className="block">
          다른 표현: <span className="en">{q.alternatives.map((a) => a.en).join(' / ')}</span>
        </span>
      )}
    </li>
  );
}
