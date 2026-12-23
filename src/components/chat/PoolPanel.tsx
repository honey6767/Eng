import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { poolStore } from '@/repositories';
import type { MyChunk, PoolDraft } from '@/repositories/poolStore';
import { MY_CHUNK_MAX } from '@/repositories/poolStore';
import { createPoolDialogue, loadPool, pickNext, POOL_PICK_DEFAULT, POOL_PICK_MAX, POOL_PICK_MIN, POOL_SOURCE_LABEL, POOL_SOURCES, poolRound, savePoolDialogue, usageLabel, usedInDialogue, type PoolEntry, type PoolSource } from '@/services/pool';
import { fetchAiUsage } from '@/services/integrations/aiClient';
import type { AiUsageResponse } from '@/types/aiApi';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';
import { Card } from '@/components/ui/Card';
import { Button, LinkButton } from '@/components/ui/Button';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Loading } from '@/components/ui/Loading';
import { DialoguePreview } from './DialoguePreview';

const SOURCE_TONE: Record<PoolSource, BadgeTone> = { mine: 'brand', bookmark: 'info', wrong: 'danger' };
/** 목록 순서 = 고르는 순서 (덜 쓴 → 오래전에 쓴 → 먼저 모은) */
const byTurn = (a: PoolEntry, b: PoolEntry) => a.count - b.count || (a.lastUsedAt ?? '').localeCompare(b.lastUsedAt ?? '') || a.addedAt.localeCompare(b.addedAt) || a.key.localeCompare(b.key);

/**
 * 🧩 내 표현으로 — [통합 표현 풀 → 중복 없는 대화문 → 5단계 누적 암기]
 * ① 내 청크 리스트(직접 적기) ② 북마크·☆ 즐겨찾기 ③ 틀린 표현 → 같은 표현은 하나로
 * 🎲 다음 n개: 아직 안 쓴 표현부터 세 출처를 골고루, 다 쓰면 가장 오래전에 쓴 표현부터(다음 바퀴)
 * 대화문 만들기 = AI 1회 (표현 모음 → 대화문과 같은 작업) → 미리 보기 → ➕ 외우기(수다 대화문)에 저장 + 바로 5단계 암기
 */
export function PoolPanel() {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const [pool, setPool] = useState<PoolEntry[] | null>(null);
  const [chunks, setChunks] = useState<MyChunk[]>([]);
  const [draft, setDraft] = useState<PoolDraft | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [n, setN] = useState(POOL_PICK_DEFAULT);
  const [en, setEn] = useState('');
  const [ko, setKo] = useState('');
  const [addNote, setAddNote] = useState('');
  const [busy, setBusy] = useState<'make' | 'save' | null>(null);
  const [wait, setWait] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [usage, setUsage] = useState<AiUsageResponse | null | undefined>(undefined);
  const [showChunks, setShowChunks] = useState(false);
  // 🃏 한→영 뒤집어 보기 (AI 없음) — 뜻이 있는 내 청크만, 섞은 순서
  const [flip, setFlip] = useState(false);
  const [flipOrder, setFlipOrder] = useState<string[]>([]);
  const [opened, setOpened] = useState<string[]>([]);

  const reload = async () => {
    const [p, c] = await Promise.all([loadPool(), poolStore.listChunks()]);
    setPool(p);
    setChunks(c);
    return p;
  };
  useEffect(() => {
    void Promise.all([reload(), poolStore.getDraft()]).then(([p, d]) => {
      setDraft(d);
      if (d) setChecked(d.picked);
      else setChecked(pickNext(p, POOL_PICK_DEFAULT).map((e) => e.key));
      if (!(p.length > 0)) setShowChunks(true);
    });
    void fetchAiUsage().then(setUsage);
  }, []);

  const flipCards = useMemo(() => {
    const withKo = chunks.filter((c) => c.ko);
    const rank = new Map(flipOrder.map((id, i) => [id, i]));
    return [...withKo].sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
  }, [chunks, flipOrder]);
  const startFlip = () => {
    const ids = chunks.map((c) => c.id);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    setFlipOrder(ids);
    setOpened([]);
    setFlip(true);
  };
  const sorted = useMemo(() => [...(pool ?? [])].sort(byTurn), [pool]);
  if (!pool) return <Loading />;
  const round = poolRound(pool);
  const counts = POOL_SOURCES.map((s) => [s, pool.filter((e) => e.sources.includes(s)).length] as const);
  const picked = checked.map((k) => pool.find((e) => e.key === k)).filter((e): e is PoolEntry => !!e);
  const need = Math.min(POOL_PICK_MIN, pool.length);
  const left = usage?.text ? Math.max(0, usage.text.cap - usage.text.used) : null;

  const auto = (count = n) => {
    // '다음' n개 — 지금 고른 것과 겹치지 않게 (남은 표현이 모자라면 전체에서)
    const rest = pool.filter((e) => !checked.includes(e.key));
    const from = rest.length >= count ? rest : pool;
    setChecked(pickNext(from, count, `${Date.now()}`).map((e) => e.key));
  };
  const toggle = (k: string) =>
    setChecked((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : cur.length >= POOL_PICK_MAX ? cur : [...cur, k]));

  const add = async () => {
    const r = await poolStore.addChunk(en, ko);
    if (!r.ok) {
      setAddNote(r.reason === 'exists' ? '이미 있는 표현이에요.' : r.reason === 'too_long' ? `${MY_CHUNK_MAX}자 이내로 적어 주세요.` : '영어 표현을 적어 주세요.');
      return;
    }
    setEn('');
    setKo('');
    setAddNote(r.revived ? '지웠던 표현을 다시 넣었어요 (사용 기록은 그대로).' : '');
    const p = await reload();
    // 고른 표현이 n개보다 적으면 (빈 풀에서 처음 적을 때 등) 다음 표현으로 채워 둔다
    if (!draft && checked.length < n) setChecked([...checked, ...pickNext(p.filter((e) => !checked.includes(e.key)), n - checked.length).map((e) => e.key)]);
  };
  const remove = async (c: MyChunk) => {
    const ok = await confirm({ title: '내 청크에서 지울까요?', message: `“${c.en}” — 내 청크 리스트에서만 빠져요. 이 표현으로 만든 대화문과 암기·복습 기록은 그대로예요.`, confirmLabel: '지우기', danger: true });
    if (!ok) return;
    await poolStore.removeChunk(c.id);
    await reload();
    toast('내 청크에서 지웠어요');
  };

  const make = async () => {
    if (picked.length < need || busy) return;
    setBusy('make');
    setError(null);
    setWait('');
    try {
      const r = await createPoolDialogue(picked, { onWait: setWait });
      if (r.ok) setDraft(r.draft);
      else setError(r.message);
    } finally {
      setBusy(null);
      void fetchAiUsage().then(setUsage);
    }
  };
  const save = async () => {
    if (!draft || busy) return;
    setBusy('save');
    try {
      const r = await savePoolDialogue(draft, pool);
      navigate(`/dialogues/${encodeURIComponent(r.dialogueId)}/memorize`);
    } finally {
      setBusy(null);
    }
  };
  const discard = async () => {
    const ok = await confirm({ title: '이 대화문을 버릴까요?', message: '아직 외우기에 저장하지 않은 대화문이에요. 버리면 다시 만들 때 AI 요청이 1회 더 들어요. 고른 표현의 사용 기록은 바뀌지 않아요.', confirmLabel: '버리기', danger: true });
    if (!ok) return;
    await poolStore.setDraft(null);
    setDraft(null);
  };

  // 고른 표현 중 대화문에 실제로 들어가지 않은 것 (저장해도 사용 기록에 넣지 않음 → 다음에 다시 뽑힘)
  const draftPicked = draft ? draft.picked.map((k, i) => pool.find((e) => e.key === k) ?? { key: k, text: draft.dialogue.sourceExpressions?.[i] ?? k }) : [];
  const draftUsed = draft ? usedInDialogue(draft.dialogue, draftPicked) : [];
  const unusedInDraft = draftPicked.filter((p) => !draftUsed.includes(p.key)).map((p) => p.text).join(', ');

  return (
    <div className="space-y-4" data-testid="pool-panel">
      {/* ① 내 청크 리스트 */}
      <Card className="space-y-3 p-5" data-testid="pool-chunks">
        <button type="button" className="flex w-full items-center justify-between text-left" onClick={() => setShowChunks((v) => !v)} data-testid="pool-chunks-toggle" aria-expanded={showChunks}>
          <span>
            <span className="font-extrabold">내 청크 리스트</span> <span className="text-sm text-muted">{chunks.length}개</span>
          </span>
          <span className="text-sm font-semibold text-brand">{showChunks ? '접기 ▾' : '추가·보기 ▸'}</span>
        </button>
        {showChunks && (
          <>
            <form
              className="grid gap-2 sm:grid-cols-[1.4fr_1fr_auto]"
              onSubmit={(e) => {
                e.preventDefault();
                void add();
              }}
            >
              <input value={en} onChange={(e) => {
                  setEn(e.target.value);
                  setAddNote('');
                }} maxLength={MY_CHUNK_MAX} placeholder="핵심 뼈대만 (예: stay up late + ~ing)" aria-label="영어 표현" spellCheck={false} autoCorrect="off" autoCapitalize="off" className="en h-12 rounded-xl border border-line bg-surface px-3 text-[16px]" data-testid="pool-add-en" />
              <input value={ko} onChange={(e) => setKo(e.target.value)} maxLength={120} placeholder="뜻 (선택, 예: ~하느라 늦게까지 안 자다)" aria-label="한국어 뜻" className="h-12 rounded-xl border border-line bg-surface px-3 text-[16px]" data-testid="pool-add-ko" />
              <Button type="submit" disabled={!en.trim()} data-testid="pool-add">
                추가
              </Button>
            </form>
            <p className="text-xs text-subtle" data-testid="pool-add-hint">
              문장 전체 말고 다른 문장에도 끼워 쓸 수 있는 <b>핵심 뼈대</b>로 적어요. 바뀌는 자리는 <span className="en">~</span>, 이어지는 꼴은 <span className="en">+ ~ing</span>처럼.
            </p>
            {addNote && (
              <p className="text-sm text-warn" data-testid="pool-add-note">
                {addNote}
              </p>
            )}
            {chunks.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant={flip ? 'secondary' : 'soft'} onClick={() => (flip ? setFlip(false) : startFlip())} data-testid="pool-flip-toggle" aria-pressed={flip}>
                  {flip ? '목록으로' : '🃏 한→영 뒤집어 보기'}
                </Button>
                {flip && (
                  <>
                    <Button size="sm" variant="ghost" onClick={startFlip} data-testid="pool-flip-shuffle">
                      🔀 섞기
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setOpened([])} data-testid="pool-flip-reset">
                      모두 가리기
                    </Button>
                  </>
                )}
              </div>
            )}
            {flip && chunks.length > 0 ? (
              <div className="space-y-2" data-testid="pool-flip">
                <p className="text-xs text-subtle">
                  한국어 뜻을 보고 영어를 떠올린 뒤 카드를 탭해요 · 뒤집은 카드 <b data-testid="pool-flip-count">{opened.length}</b>/{flipCards.length}
                  {chunks.length > flipCards.length && <span data-testid="pool-flip-skipped"> · 뜻을 안 적은 표현 {chunks.length - flipCards.length}개는 빠져요</span>}
                </p>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {flipCards.map((c) => {
                    const on = opened.includes(c.id);
                    return (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => setOpened((o) => (on ? o.filter((x) => x !== c.id) : [...o, c.id]))}
                          className={`flex min-h-[76px] w-full flex-col items-start justify-center rounded-2xl border px-4 py-3 text-left transition ${on ? 'border-brand bg-brand-soft/50' : 'border-line bg-surface hover:border-brand'}`}
                          data-testid="pool-flip-card"
                          data-open={on ? '1' : '0'}
                          aria-label={on ? `${c.ko} — ${c.en}` : `${c.ko} — 탭해서 영어 보기`}
                        >
                          <span className={on ? 'text-sm text-muted' : 'text-[16px] font-semibold'}>{c.ko}</span>
                          {on ? <span className="en mt-0.5 text-[17px] font-bold text-brand">{c.en}</span> : <span className="mt-0.5 text-xs text-subtle">탭해서 영어 보기</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : (
              chunks.length > 0 && (
              <ul className="divide-y divide-line rounded-xl border border-line">
                {chunks.map((c) => (
                  <li key={c.id} className="flex items-center gap-2 px-3 py-2" data-testid="pool-chunk">
                    <span className="min-w-0 flex-1">
                      <span className="en font-semibold">{c.en}</span>
                      {c.ko && <span className="ml-2 text-sm text-muted">{c.ko}</span>}
                    </span>
                    <Button size="sm" variant="ghost" onClick={() => void remove(c)} data-testid="pool-chunk-del" aria-label={`${c.en} 지우기`}>
                      지우기
                    </Button>
                  </li>
                ))}
              </ul>
              )
            )}
          </>
        )}
      </Card>

      {/* ② 통합 표현 풀 */}
      <Card className="space-y-3 p-5" data-testid="pool-list-card">
        <div>
          <p className="font-extrabold">내 표현 풀</p>
          <p className="text-sm text-muted" data-testid="pool-summary">
            {counts.map(([s, c]) => `${POOL_SOURCE_LABEL[s]} ${c}`).join(' · ')} → 겹치는 표현을 합쳐 <b>{pool.length}개</b>
            {pool.length > 0 && (
              <>
                {' '}· {round.round}바퀴째, 이번 바퀴 남은 표현 <b data-testid="pool-left">{round.left}</b>개
              </>
            )}
          </p>
        </div>
        {pool.length === 0 ? (
          <p className="rounded-xl bg-canvas px-3 py-3 text-sm text-muted" data-testid="pool-empty">
            아직 모은 표현이 없어요. 위 <b>내 청크 리스트</b>에 적거나, 대화문에서 드래그해 북마크하거나, 암기 중 ‘틀렸어요’를 누르면 여기에 모여요.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={!!busy || !!draft} onClick={() => auto()} data-testid="pool-auto">
                🎲 다음 {n}개 자동 고르기
              </Button>
              <span className="flex items-center gap-1 text-sm text-muted" role="group" aria-label="고를 개수">
                {[2, 3, 4].map((k) => (
                  <button
                    key={k}
                    type="button"
                    disabled={!!busy || !!draft}
                    onClick={() => {
                      setN(k);
                      auto(k);
                    }}
                    className={`size-10 rounded-full text-sm font-bold ${n === k ? 'bg-ink text-white' : 'border border-line bg-surface'}`}
                    aria-pressed={n === k}
                    data-testid={`pool-n-${k}`}
                  >
                    {k}
                  </button>
                ))}
                개
              </span>
            </div>
            <p className="text-xs text-subtle">아직 안 쓴 표현부터 세 곳에서 골고루 골라요. 모두 한 번씩 쓰면 가장 오래전에 쓴 표현부터 다시 돌아요. 직접 체크해서 바꿔도 돼요 (최대 {POOL_PICK_MAX}개).</p>
            <ul className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1" data-testid="pool-list">
              {sorted.map((e) => {
                const on = checked.includes(e.key);
                return (
                  <li key={e.key}>
                    <label className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 ${on ? 'border-brand bg-brand-soft/40' : 'border-line bg-surface'}`} data-testid="pool-entry" data-key={e.key} data-checked={on ? '1' : '0'} data-count={e.count}>
                      <input type="checkbox" className="size-5 accent-[var(--color-brand)]" checked={on} disabled={!!busy || !!draft || (!on && checked.length >= POOL_PICK_MAX)} onChange={() => toggle(e.key)} />
                      <span className="min-w-0 flex-1">
                        <span className="en font-semibold">{e.text}</span>
                        {e.ko && <span className="ml-2 text-sm text-muted">{e.ko}</span>}
                        <span className="mt-1 flex flex-wrap items-center gap-1">
                          {e.sources.map((s) => (
                            <Badge key={s} tone={SOURCE_TONE[s]}>
                              {POOL_SOURCE_LABEL[s]}
                            </Badge>
                          ))}
                          <span className={`text-xs ${e.count ? 'text-ok' : 'text-subtle'}`} data-testid="pool-usage">
                            {usageLabel(e)}
                          </span>
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>

      {/* ③ 대화문 만들기 → 미리 보기 → 5단계 암기 */}
      {pool.length > 0 && (
        <Card className="space-y-3 p-5" data-testid="pool-make-card">
          {!draft ? (
            <>
              <p className="font-extrabold">
                고른 표현 {picked.length}개{picked.length ? ': ' : ''}
                <span className="en font-semibold text-brand" data-testid="pool-picked">
                  {picked.map((p) => p.text).join(' · ')}
                </span>
              </p>
              <Button size="lg" className="w-full" disabled={!!busy || picked.length < need} onClick={() => void make()} data-testid="pool-make">
                {busy === 'make' ? `대화문 만드는 중… ${wait}` : '대화문 만들기 (AI 1회)'}
              </Button>
              <p className="text-xs text-subtle" data-testid="pool-ai-usage">
                고른 표현이 모두 들어간 A/B 대화문(약 8줄) + 한국어 해석 + 핵심 Chunk를 만들어요. 가벼운 AI 하루 몫에서 1회{left !== null ? ` · 오늘 남은 ${left}/${usage!.text!.cap}회` : usage === null ? ' · 남은 횟수를 확인하지 못했어요' : ''}.
              </p>
              {error && (
                <p className="rounded-xl bg-warn-soft/60 px-3 py-2.5 text-sm text-warn" data-testid="pool-error">
                  대화문을 만들지 못했어요 — {error} 대화문을 지어내지 않았어요. 고른 표현은 그대로 있으니 잠시 뒤 다시 눌러 주세요.
                </p>
              )}
            </>
          ) : (
            <>
              <DialoguePreview d={draft.dialogue} testid="pool-preview" label="🧩 내 표현 대화문" />
              {unusedInDraft && (
                <p className="rounded-xl bg-warn-soft/60 px-3 py-2 text-sm text-warn" data-testid="pool-unused">
                  대화에 넣지 못한 표현: <span className="en">{unusedInDraft}</span> — 사용 기록에 넣지 않아서 다음에 다시 뽑혀요.
                </p>
              )}
              <Button size="xl" className="w-full" disabled={!!busy} onClick={() => void save()} data-testid="pool-save">
                ➕ 이 대화문으로 5단계 암기하기
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" disabled={!!busy} onClick={() => void discard()} data-testid="pool-discard">
                  버리고 다시 고르기
                </Button>
                <LinkButton to="/dialogues?tab=chat" variant="ghost" data-testid="pool-open-dialogues">
                  수다 대화문 보기
                </LinkButton>
              </div>
            </>
          )}
        </Card>
      )}
    </div>
  );
}
