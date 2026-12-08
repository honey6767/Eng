import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import { contentStore, extractionStore, repos } from '@/repositories';
import { StudyContentPanel } from '@/components/content/StudyContentPanel';
import { DayCandidatesCard, DayMaterialCard, DayNumberedHeldCard, VideoPrepStatus } from '@/components/prep/PrepStatus';
import { daySeriesOf, includedDaySentences, userSentencesOf, withSubtitleCandidates } from '@/services/days/daySeries';
import { currentTranscriptOf, extractNumberedSentences } from '@/services/days/numberedSentences';
import { normalizeExpressionKey } from '@/utils/text';
import { dayUserRecordsOf, dayViewOf, type DayMaterialView } from '@/services/days/dayView';
import { useLiveData } from '@/hooks/useLiveData';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Loading } from '@/components/ui/Loading';
import { EmptyState } from '@/components/ui/EmptyState';
import { VideoThumb } from '@/components/video/VideoThumb';
import { VideoStatusControl } from '@/components/video/VideoStatusControl';
import { YouTubePlayer, type SeekRequest } from '@/components/video/YouTubePlayer';
import { TranscriptPanel } from '@/components/video/TranscriptPanel';
import { KeySentenceManager } from '@/components/sentences/KeySentenceManager';
import { ExpressionNotesPanel } from '@/components/sentences/ExpressionNotesPanel';
import { Button, LinkButton } from '@/components/ui/Button';
import { DialogueView } from '@/components/dialogue/DialogueView';
import { UsefulPanel, useUseful } from '@/components/dialogue/UsefulPanel';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { useYouTubeStatus } from '@/hooks/useYouTubeStatus';
import { startVideo } from '@/services/studyQueue';
import { formatDateKo, formatDuration } from '@/utils/date';
import { TRANSCRIPT_STATUS } from '@/utils/labels';
import type { Dialogue, DialogueComposition, DialogueProgress, Expression, KeySentence, LearningItem, Playlist } from '@/types/models';
import { NotFoundPage } from './NotFoundPage';
import { prepController } from '@/services/prep';

const TABS = [
  { key: 'sentences', label: '원문·Chunk' },
  { key: 'dialogues', label: '대화문' },
  { key: 'transcript', label: '자막' },
  { key: 'preview', label: '주요 표현' },
] as const;
type TabKey = (typeof TABS)[number]['key'];

export function VideoDetailPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const { status: proxy, refresh: refreshProxy } = useYouTubeStatus();
  const [seek, setSeek] = useState<SeekRequest | null>(null);
  const tabParam = TABS.find((t) => t.key === params.get('tab'))?.key as TabKey | undefined;

  const data = useLiveData(async () => {
    const video = await repos.videos.get(id);
    if (!video) return null;
    const [transcript, notes, sentences, dialogues, composition, playlists, expressions, learningItems, contentCtx, dayTask, dayExcluded, dayConfirmed] = await Promise.all([
      repos.transcripts.getByVideo(id),
      repos.expressionNotes.listByVideo(id),
      repos.keySentences.listByVideo(id),
      repos.dialogues.listByVideo(id),
      repos.compositions.getByVideo(id),
      repos.playlists.list(),
      repos.expressions.list(),
      extractionStore.listLearningItems(id),
      contentStore.readVideo(id),
      // Day 자료 요청 기록들 (읽기만) — 자료마다 그때 보낸 문장 번호로 보여 준다 (처음 만들기 + 다시 만들기)
      contentStore.listTasks(`dayuser:${id}`),
      // Day 자료에서 뺀 문장 (appMeta 'dayExclusions', 읽기만)
      contentStore.getDayExcluded(id),
      // 확인 필요 자막 번호 문장 중 사용자가 확인하고 넣은 문장 (appMeta 'dayReviewConfirmed', 읽기만)
      contentStore.getDayReviewConfirmed(id),
    ]);
    // Day 대화문(현재·보관)의 암기 진도 (읽기만 — 확인 창·보관 자료 표시용)
    const dayDialogues = dialogues.filter((d) => d.kind === 'original' && d.generatedBy === 'ai');
    const dayProgress = new Map((await Promise.all(dayDialogues.map((d) => repos.dialogueProgress.get(d.id)))).filter((p): p is DialogueProgress => !!p).map((p) => [p.dialogueId, p]));
    return { video, transcript, notes, sentences, dialogues, composition, playlists, expressions, learningItems, day: contentCtx?.day, dayRecords: dayUserRecordsOf(dayTask, id), dayExcluded, dayConfirmed, dayProgress };
  }, [id]);

  if (data === undefined) return <Loading />;
  if (data === null) return <NotFoundPage message="영상을 찾을 수 없어요." />;

  const { video, transcript, notes, sentences, dialogues, composition, playlists, expressions, learningItems, day, dayRecords, dayExcluded, dayConfirmed, dayProgress } = data;
  // AI가 뽑은 핵심 표현 (B1-d로 자동 적용된 것) — 기존 표현 노트와 따로 보여 준다
  const aiItems = learningItems.filter((li) => li.origin === 'ai_extracted' && (li.kind === 'key' || li.kind === 'chunk'));
  // 직접 고른 핵심 문장(5개 선정 화면)과 AI 원문 문장은 따로 보여 준다
  const manualSentences = sentences.filter((s) => s.origin !== 'ai_extracted');
  // Day 1~100 영상: 사용자 문장으로 만드는 Day 자료 (예전 AI 추출 문장은 참고로 접어 둠)
  const series = daySeriesOf(video, day);
  const isDay = !video.isSample && series.isDay;
  // Day 재료 계산용 문장: 저장된 문장 + 자막의 번호 문장(아직 저장 전 — 화면에만, DB에 쓰지 않음)
  const material = isDay ? withSubtitleCandidates(video.id, sentences, currentTranscriptOf(transcript ? [transcript] : []), dayConfirmed) : sentences;
  const dayView = isDay ? dayViewOf(material, learningItems, dialogues, dayRecords, dayExcluded) : null;
  // 기존 자료 보관하고 새로 만들기 확인 창용: 현재 자료의 제목·문장·암기 진도
  const rebuildInfo =
    dayView?.current
      ? {
          dialogueTitle: dayView.current.dialogue.title,
          savedTexts: material.filter((s) => dayView.current!.numbering.has(s.id) || dayView.current!.refs.includes(s.id)).map((s) => s.english),
          savedCount: dayView.current.savedSentenceCount,
          progressLabel: progressLabelOf(dayProgress.get(dayView.current.dialogue.id)),
        }
      : undefined;
  // 자막 번호 목록이 모호해 자동으로 넣지 않은 경우의 안내 (읽기만)
  const numberedHeld = isDay ? extractNumberedSentences(currentTranscriptOf(transcript ? [transcript] : [])) : null;
  const seekTo = (sec: number) => {
    setSeek({ sec, nonce: Date.now() });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const playlistById = new Map<string, Playlist>(playlists.map((p) => [p.id, p]));
  // 실제 영상은 2단계 기능인 자막 탭을 기본으로 연다
  const tab: TabKey = tabParam ?? (video.isSample ? 'preview' : 'sentences');
  const counts: Record<TabKey, number | null> = {
    preview: new Set(notes.map((n) => n.expression)).size + aiItems.length,
    sentences: sentences.length,
    dialogues: dialogues.length,
    transcript: null,
  };

  return (
    <div>
      <PageHeader back={{ to: '/videos', label: '영상 목록' }} title={video.title} />

      <div className="mb-5 grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div>
          {video.youtubeVideoId ? (
            <YouTubePlayer
              videoId={video.youtubeVideoId}
              title={video.title}
              thumbnailUrl={video.thumbnailUrl}
              seek={seek}
              onPlay={() => setSeek({ sec: 0, nonce: Date.now() })}
            />
          ) : (
            <VideoThumb title={video.title} thumbnailUrl={video.thumbnailUrl} className="w-full" />
          )}
        </div>
        <Card className="space-y-3 p-4 text-sm">
          <div>
            <p className="mb-1.5 text-xs font-semibold text-muted">학습 상태</p>
            <VideoStatusControl video={video} />
          </div>
          {video.status === 'new' && (
            <Button
              size="sm"
              onClick={async () => {
                await startVideo(repos, video);
                void prepController.enqueue([video.id], { manual: true });
                toast('이 영상으로 학습을 시작했어요');
              }}
            >
              이 영상으로 학습 시작
            </Button>
          )}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-muted">
            <dt>길이</dt>
            <dd className="text-ink" data-testid="video-duration">
              {formatDuration(video.durationSec)}
            </dd>
            {video.channelTitle && (
              <>
                <dt>채널</dt>
                <dd className="text-ink">{video.channelTitle}</dd>
              </>
            )}
            <dt>자막</dt>
            <dd>
              <Badge tone={TRANSCRIPT_STATUS[transcript?.status ?? 'none'].tone}>{TRANSCRIPT_STATUS[transcript?.status ?? 'none'].label}</Badge>
            </dd>
            <dt>출처</dt>
            <dd className="space-y-0.5 text-ink" data-testid="video-sources">
              {video.isSample && <p>샘플 데이터 (실제 YouTube 영상 아님)</p>}
              {!video.isSample &&
                (video.sources ?? []).map((s, i) => (
                  <p key={i}>
                    {s.kind === 'playlist'
                      ? `재생목록 ‘${playlistById.get(s.playlistId)?.title ?? '알 수 없음'}’${s.position != null ? ` ${s.position + 1}번째` : ''}`
                      : '개별 URL 등록'}{' '}
                    <span className="text-xs text-subtle">· {formatDateKo(s.addedAt)}</span>
                  </p>
                ))}
            </dd>
            <dt>원본</dt>
            <dd className="min-w-0 truncate text-ink">
              {video.url ? (
                <a href={video.url} target="_blank" rel="noreferrer" className="text-brand underline underline-offset-2">
                  YouTube에서 보기
                </a>
              ) : (
                <span className="text-subtle">URL 없음 (샘플)</span>
              )}
            </dd>
          </dl>
          {video.metadataSource && ['oembed', 'rss', 'manual'].includes(video.metadataSource) && (
            <p className="rounded-lg bg-warn-soft px-2.5 py-2 text-xs text-warn">
              {video.metadataSource === 'manual'
                ? '서버 연결 없이 ID만으로 등록한 영상입니다. 서버를 연결한 뒤 같은 URL을 다시 등록하면 제목·길이가 보강됩니다.'
                : 'API 키 없이 제한 모드로 가져와 영상 길이를 확인하지 못했습니다. API 키 설정 후 다시 등록하면 보강됩니다.'}
            </p>
          )}
        </Card>
      </div>

      <div className="sticky top-14 z-20 -mx-4 mb-4 border-b border-line bg-canvas/95 px-4 backdrop-blur sm:-mx-6 sm:px-6 lg:top-0 lg:-mx-10 lg:px-10">
        <div className="flex gap-1 overflow-x-auto" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setParams({ tab: t.key }, { replace: true })}
              className={`-mb-px shrink-0 border-b-2 px-3 py-3 text-[15px] font-semibold transition-colors ${
                tab === t.key ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              {t.label}
              {counts[t.key] != null && <span className="ml-1 text-xs opacity-70">{counts[t.key]}</span>}
            </button>
          ))}
        </div>
      </div>

      {tab === 'preview' && (
        <div className="space-y-4">
          {aiItems.length > 0 && (
            <AiExpressionList
              items={aiItems}
              expressions={expressions}
              onSeek={(sec) => {
                setSeek({ sec, nonce: Date.now() });
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          )}
          <ExpressionNotesPanel video={video} notes={notes} sentences={sentences} expressions={expressions} />
        </div>
      )}
      {tab === 'sentences' && isDay && dayView && (
        <div className="mb-4 space-y-4" data-testid="day-video">
          <DayMaterialCard videoId={video.id} dayNumber={series.dayNumber!} sentences={material} hasMaterial={dayView.hasMaterial} excludedIds={dayExcluded} savedCount={dayView.savedSentenceCount} rebuildInfo={rebuildInfo} />
          {dayView.mode === 'old_ai' ? (
            // 예전 방식으로 이미 만든 Day 자료 — 그대로 보여 준다 (다시 만들거나 바꾸지 않음)
            <StudyContentPanel video={video} day={day} sentences={sentences} items={learningItems} expressions={expressions} dialogues={dialogues} onSeek={video.youtubeVideoId ? seekTo : undefined} />
          ) : (
            dayView.mode === 'user' && (
              <StudyContentPanel video={video} day={day} sentences={material} items={dayView.userItems} expressions={expressions} dialogues={dialogues} numbering={dayView.numbering} onSeek={video.youtubeVideoId ? seekTo : undefined} />
            )
          )}
          {dayView.mode !== 'old_ai' && (
            <DayCandidatesCard
              videoId={video.id}
              candidates={dayView.candidates}
              excludedIds={dayExcluded}
              hasMaterial={dayView.hasMaterial}
              materialTexts={dayView.hasMaterial ? new Set(material.filter((s) => dayView.numbering.has(s.id)).map((s) => normalizeExpressionKey(s.english))) : undefined}
            />
          )}
          {dayView.mode !== 'old_ai' && numberedHeld && numberedHeld.held.length > 0 && <DayNumberedHeldCard lists={numberedHeld.held} reason={numberedHeld.heldReason} />}
          <section data-testid="day-sentences">
            <KeySentenceManager video={video} transcript={transcript} sentences={manualSentences} dialogues={dialogues} expressions={expressions} onSeek={seekTo} day linkedIds={dayView.linkedIds} excludedIds={dayExcluded} hasMaterial={dayView.hasMaterial} dayIncludedCount={includedDaySentences(material, dayExcluded).length} daySavedCount={dayView.savedSentenceCount} />
          </section>
          {dayView.archived.length > 0 && (
            <DayArchivedMaterials videoId={video.id} archived={dayView.archived} sentences={material} progress={dayProgress} current={dayView.current ? { title: dayView.current.dialogue.title, count: dayView.current.savedSentenceCount } : null} />
          )}
          {dayView.mode !== 'old_ai' && dayView.aiSentences.length > 0 && (
            <details className="rounded-2xl border border-line p-3" data-testid="old-ai-sentences">
              <summary className="cursor-pointer text-sm font-semibold text-muted">예전 AI 추출 문장 (참고) {dayView.aiSentences.length}개</summary>
              <p className="mt-2 text-xs text-subtle">예전에 AI가 뽑아 둔 문장이에요. 지우거나 고치지 않고 그대로 보관하며, Day 자료 재료로는 쓰지 않아요.</p>
              <div className="mt-3">
                <StudyContentPanel video={video} day={day} sentences={dayView.aiSentences} items={dayView.oldItems} expressions={expressions} dialogues={[]} onSeek={video.youtubeVideoId ? seekTo : undefined} />
              </div>
            </details>
          )}
        </div>
      )}
      {tab === 'sentences' && !video.isSample && !isDay && (
        <div className="mb-4 space-y-4">
          <VideoPrepStatus videoId={video.id} />
          <StudyContentPanel video={video} day={day} sentences={sentences} items={learningItems} expressions={expressions} dialogues={dialogues} onSeek={video.youtubeVideoId ? seekTo : undefined} />
        </div>
      )}
      {tab === 'sentences' && !video.isSample && !isDay && (
        <details className="mt-2" data-testid="manual-sentences">
          <summary className="cursor-pointer text-sm font-semibold text-muted">직접 고른 핵심 문장 (예전 방식) {manualSentences.length}개</summary>
          <div className="mt-3">
            <KeySentenceManager
              video={video}
              transcript={transcript}
              sentences={manualSentences}
              dialogues={dialogues}
              expressions={expressions}
              onSeek={seekTo}
            />
          </div>
        </details>
      )}
      {tab === 'sentences' && video.isSample && (
        <KeySentenceManager
          video={video}
          transcript={transcript}
          sentences={manualSentences}
          dialogues={dialogues}
          expressions={expressions}
          onSeek={(sec) => {
            setSeek({ sec, nonce: Date.now() });
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      )}
      {tab === 'dialogues' && (
        <div className="space-y-4">
          {!video.isSample && !isDay && !dialogues.some((d) => d.generatedBy === 'ai' && d.kind === 'original') && <VideoPrepStatus videoId={video.id} />}
          {isDay && dayView && !dayView.hasMaterial && <DayMaterialCard videoId={video.id} dayNumber={series.dayNumber!} sentences={material} hasMaterial={false} excludedIds={dayExcluded} />}
          <DialogueList dialogues={dialogues} composition={composition} sentences={sentences} numbering={dayView?.mode === 'user' ? dayView.numbering : undefined} archivedNumbering={new Map((dayView?.archived ?? []).map((a) => [a.dialogue.id, a.numbering]))} />
        </div>
      )}
      {tab === 'transcript' && (
        <TranscriptPanel
          video={video}
          transcript={transcript}
          proxy={proxy}
          onUsageChanged={refreshProxy}
          onSeek={(sec) => {
            setSeek({ sec, nonce: Date.now() });
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      )}
    </div>
  );
}

function AiExpressionList({ items, expressions, onSeek }: { items: LearningItem[]; expressions: Expression[]; onSeek: (sec: number) => void }) {
  const byId = new Map(expressions.map((e) => [e.id, e]));
  const sorted = [...items].sort((a, b) => (a.timestampSec ?? 1e9) - (b.timestampSec ?? 1e9));
  return (
    <Card className="p-4" data-testid="ai-expressions">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="font-bold">AI가 찾은 핵심 표현 {sorted.length}개</h3>
        <Badge tone="brand">AI 추출</Badge>
      </div>
      <ul className="divide-y divide-line">
        {sorted.map((li) => {
          const e = byId.get(li.expressionId);
          return (
            <li key={li.id} className="py-2.5">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-semibold text-ink">{e?.text ?? '(표현)'}</span>
                {e?.meaningKo && <span className="text-sm text-muted">{e.meaningKo}</span>}
                {li.status === 'needs_review' && <Badge tone="warn">확인 권장</Badge>}
                {li.onScreen && <Badge>화면 글자</Badge>}
                {li.timestampSec != null && (
                  <button type="button" className="text-xs text-brand underline underline-offset-2" onClick={() => onSeek(li.timestampSec!)}>
                    {formatDuration(li.timestampSec)}
                  </button>
                )}
              </div>
              {li.sourceText && <p className="mt-1 text-sm text-subtle">“{li.sourceText}”</p>}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function DialogueList({
  dialogues,
  composition,
  sentences,
  numbering,
  archivedNumbering,
}: {
  dialogues: Dialogue[];
  composition: DialogueComposition | undefined;
  sentences: KeySentence[];
  /** Day 자료(사용자 문장): 요청 때의 문장 번호 */
  numbering?: Map<string, number>;
  /** 보관된 Day 자료: 대화문 id → 그 자료의 요청 때 번호 */
  archivedNumbering?: Map<string, Map<string, number>>;
}) {
  if (dialogues.length === 0) {
    return (
      <div className="space-y-3">
        <Card>
          <EmptyState icon="chat" title="대화문이 아직 없어요">
            원문 문장과 공통 핵심 Chunk로 만든 통합 대화문이 학습 자료 자동 생성에서 만들어지면 여기에 표시돼요.
          </EmptyState>
        </Card>
      </div>
    );
  }
  const leftovers = sentences.filter((s) => composition?.leftoverSentenceIds.includes(s.id));
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">
        핵심 문장 {sentences.length}개를 대화문 {dialogues.length}개로 구성했습니다.
      </p>
      {dialogues.filter((d) => d.generatedBy === 'ai' && !d.archivedAt).map((d) => (
        // 보관된 Day 자료가 있을 때만 '현재 자료' 배지 (일반 영상·보관 자료가 없는 Day 화면은 그대로)
        <DayDialogueInline key={d.id} dialogue={d} sentences={sentences} numbering={numbering} current={dialogues.some((x) => x.generatedBy === 'ai' && !!x.archivedAt)} />
      ))}
      {dialogues.some((d) => d.generatedBy === 'ai' && d.archivedAt) && (
        <section className="space-y-3 rounded-2xl border border-dashed border-line-strong p-3" data-testid="archived-dialogues">
          <p className="text-sm font-semibold text-muted">보관된 Day 대화문 · 오늘 복습에는 나오지 않아요 (암기 연습은 계속할 수 있어요)</p>
          {dialogues
            .filter((d) => d.generatedBy === 'ai' && d.archivedAt)
            .map((d) => (
              <DayDialogueInline key={d.id} dialogue={d} sentences={sentences} numbering={archivedNumbering?.get(d.id)} archived />
            ))}
        </section>
      )}
      {dialogues.filter((d) => d.generatedBy !== 'ai').map((d) => {
        const keyCount = d.lines.flatMap((l) => l.segments).filter((s) => s.kind === 'key').length;
        return (
          <Link key={d.id} to={`/dialogues/${d.id}`} className="block">
            <Card className="p-4 transition-colors hover:border-line-strong">
              <div className="flex items-center gap-2">
                <Badge tone="brand">대화문 {d.orderInVideo}</Badge>
                <span className="text-xs text-muted">핵심 문장 {keyCount}개 포함</span>
              </div>
              <p className="mt-2 font-bold">{d.title}</p>
              <p className="mt-0.5 text-sm text-muted">{d.situation}</p>
              {d.compositionNote && <p className="mt-2 rounded-lg bg-canvas px-3 py-2 text-xs text-muted">{d.compositionNote}</p>}
            </Card>
          </Link>
        );
      })}
      {leftovers.length > 0 && (
        <Card className="p-4">
          <p className="text-sm font-semibold">별도 연습 대상 문장</p>
          <ul className="mt-1 text-sm text-muted">
            {leftovers.map((s) => (
              <li key={s.id} className="en">
                {s.english}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/** Day 통합 대화문 — 영상 화면에서 바로 읽고 암기로 이어 간다 */
function DayDialogueInline({ dialogue, sentences, numbering, archived = false, current = false }: { dialogue: Dialogue; sentences: KeySentence[]; numbering?: Map<string, number>; archived?: boolean; current?: boolean }) {
  const [showKorean, setShowKorean] = useState(true);
  const useful = useUseful(dialogue);
  const [openRef, setOpenRef] = useState<string | null>(null);
  const used = new Set(dialogue.lines.map((l) => l.sourceSentenceId).filter(Boolean));
  // 사용자 문장으로 만든 Day 자료면 그 문장들(1번부터), 예전 자료면 AI 원문 문장
  // Day 자료 번호(요청 때 번호)가 있으면 그 문장들(원문 후보 + 사용자 문장), 없으면 예전 방식대로
  const byRequest = !!numbering?.size;
  const fromUser = !byRequest && sentences.some((s) => s.origin !== 'ai_extracted' && used.has(s.id));
  const ai = byRequest
    ? sentences.filter((s) => numbering!.has(s.id)).sort((a, b) => numbering!.get(a.id)! - numbering!.get(b.id)!)
    : fromUser
      ? userSentencesOf(sentences)
      : sentences.filter((s) => s.origin === 'ai_extracted' || used.has(s.id)).sort((a, b) => (a.aiNumber ?? a.order) - (b.aiNumber ?? b.order));
  const numberOf = (s: KeySentence, i: number) => (byRequest ? numbering!.get(s.id)! : fromUser ? i + 1 : (s.aiNumber ?? s.order));
  return (
    <Card className={`space-y-3 p-4 ${archived ? 'bg-canvas' : ''}`} data-testid={archived ? 'archived-day-dialogue' : 'day-dialogue'}>
      <div className="flex flex-wrap items-center gap-2">
        {archived ? <Badge>보관된 자료 · {formatArchivedAt(dialogue.archivedAt)}</Badge> : current ? <Badge tone="ok">현재 자료</Badge> : null}
        <Badge tone="brand">통합 대화문</Badge>
        {dialogue.sourceDays?.map((d) => (
          <Badge key={d} tone="info">
            Day {d}
          </Badge>
        ))}
        <span className="ml-auto" />
        <button type="button" className="text-sm font-semibold text-brand" onClick={() => setShowKorean((v) => !v)}>
          한국어 {showKorean ? '숨기기' : '보기'}
        </button>
      </div>
      <div>
        <p className="font-bold">{dialogue.title}</p>
        <p className="mt-0.5 text-sm text-muted">{dialogue.situation}</p>
      </div>
      <DialogueView lines={dialogue.lines} sentences={sentences} showKorean={showKorean} highlightKeys useful={useful.model} openRef={openRef} onOpen={setOpenRef} bookmark={{ dialogueId: dialogue.id, title: dialogue.title }} />
      <UsefulPanel dialogue={dialogue} useful={useful} onOpen={(k) => {
        setOpenRef(k);
        document.getElementById(`dl-${k.split(':').pop()}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }} />
      {ai.length > 0 && (
        <div className="rounded-xl bg-canvas p-3 text-sm" data-testid="source-map">
          <p className="mb-1 text-xs font-semibold text-subtle">원문 문장 연결</p>
          <ul className="space-y-0.5">
            {ai.map((s, idx) => {
              const lineNos = dialogue.lines.filter((l) => l.sourceSentenceId === s.id).map((l) => l.order);
              return (
                <li key={s.id} className={lineNos.length ? '' : 'text-subtle'}>
                  <b>{numberOf(s, idx)}</b> <span className="en">{s.english}</span> → {lineNos.length ? `대화 ${lineNos.join(', ')}번째 줄` : '대화에 쓰지 않음'}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {(dialogue.chunkUsages?.length ?? 0) > 0 && (
        <ul className="space-y-2" data-testid="day-chunk-usages">
          {[...dialogue.chunkUsages!].sort((x, y) => (x.kind === 'extra' ? 1 : 0) - (y.kind === 'extra' ? 1 : 0)).map((u) => (
            <li key={u.learningItemId} className="rounded-xl border border-line p-3 text-sm">
              <p className="flex flex-wrap items-center gap-1.5">
                <mark className={`en rounded px-1 font-bold text-ink ${u.kind === 'extra' ? 'bg-brand-soft underline decoration-dashed decoration-brand underline-offset-4' : 'bg-key'}`}>{u.text}</mark>
                {u.kind === 'extra' && <Badge tone="info">✨ 유용한 회화 표현</Badge>}
                {u.kind === 'core' && <Badge tone="key">★ 핵심 Chunk</Badge>}
                <span className="text-xs text-subtle">대화 속 형태: {u.usedAs}</span>
              </p>
              {u.meaningInContext && <p className="mt-1"><span className="text-xs font-semibold text-subtle">이 대화의 의미 · </span>{u.meaningInContext}</p>}
              {u.nuance && <p><span className="text-xs font-semibold text-subtle">뉘앙스 · </span>{u.nuance}</p>}
              {u.whyUsed && <p><span className="text-xs font-semibold text-subtle">쓴 이유 · </span>{u.whyUsed}</p>}
              {u.example.en && <p className="mt-1"><span className="text-xs font-semibold text-subtle">응용 · </span><span className="en">{u.example.en}</span> <span className="text-muted">— {u.example.ko}</span></p>}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <LinkButton to={`/dialogues/${dialogue.id}/memorize`} data-testid="start-memorize">
          5단계 암기 시작
        </LinkButton>
        <LinkButton to={`/dialogues/${dialogue.id}`} variant="secondary">
          대화문 상세
        </LinkButton>
      </div>
    </Card>
  );
}

/** 암기 진도 한 줄 요약 (확인 창·보관 자료 표시) */
function progressLabelOf(p: DialogueProgress | undefined): string {
  if (!p) return '암기 시작 전';
  if (p.memorized) return '암기 완료';
  return p.highestCompletedStep > 0 ? `암기 ${p.highestCompletedStep}/5단계까지 완료` : '암기 시작 전';
}

const formatArchivedAt = (iso: string | undefined) => (iso ? new Date(iso).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' }) + ' 보관' : '보관됨');

/**
 * 이전 Day 자료 (보관됨) — 지우지 않고 보관한 자료. 원문 문장(그 자료의 번호)·암기 진도를 보여 주고,
 * 대화문 보기·암기 연습(진도는 그 대화문에만 기록)과 '이 자료로 되돌리기'(확인 창)를 제공한다
 */
function DayArchivedMaterials({
  videoId,
  archived,
  sentences,
  progress,
  current,
}: {
  videoId: string;
  archived: DayMaterialView[];
  sentences: KeySentence[];
  progress: Map<string, DialogueProgress>;
  current: { title: string; count: number } | null;
}) {
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <details className="rounded-2xl border border-dashed border-line-strong bg-canvas p-3" data-testid="archived-materials">
      <summary className="cursor-pointer text-sm font-semibold text-muted">이전 Day 자료 (보관됨) {archived.length}개 · 오늘 복습에는 나오지 않아요</summary>
      <p className="mt-2 text-xs text-subtle">지우지 않고 보관한 자료예요. 대화문·암기 진도·복습 기록은 그대로이고, 암기 연습은 계속할 수 있어요 (진도는 그 대화문에만 기록돼요). 되돌리면 복습 기록을 이어서 써요.</p>
      <div className="mt-3 space-y-3">
        {archived.map((a) => {
          const list = sentences.filter((s) => a.numbering.has(s.id)).sort((x, y) => a.numbering.get(x.id)! - a.numbering.get(y.id)!);
          return (
            <Card key={a.dialogue.id} className="p-3" data-testid="archived-material">
              <div className="flex flex-wrap items-center gap-2">
                <Badge>보관된 자료 · {formatArchivedAt(a.dialogue.archivedAt)}</Badge>
                <span className="text-xs text-muted">문장 {a.savedSentenceCount}개 · {progressLabelOf(progress.get(a.dialogue.id))}</span>
              </div>
              <p className="mt-1.5 font-bold">{a.dialogue.title}</p>
              <ol className="mt-2 space-y-1 text-sm">
                {list.map((s) => (
                  <li key={s.id} className="en">
                    {a.numbering.get(s.id)}. {s.english}
                  </li>
                ))}
              </ol>
              <div className="mt-3 flex flex-wrap gap-2">
                <LinkButton to={`/dialogues/${a.dialogue.id}`} size="sm" variant="secondary">
                  대화문 보기
                </LinkButton>
                <LinkButton to={`/dialogues/${a.dialogue.id}/memorize`} size="sm" variant="secondary" data-testid="archived-memorize">
                  암기 연습
                </LinkButton>
                <Button
                  size="sm"
                  variant="soft"
                  disabled={busy}
                  data-testid="archived-restore"
                  onClick={async () => {
                    const ok = await confirm({
                      title: '이 자료로 되돌릴까요?',
                      message: [
                        '되돌리면 현재 자료가 바뀌어요.',
                        `· 현재 자료가 될 자료: 보관된 “${a.dialogue.title}” (${formatArchivedAt(a.dialogue.archivedAt)} · 문장 ${a.savedSentenceCount}개)`,
                        current ? `· 보관될 자료: 지금 현재 자료 “${current.title}” (문장 ${current.count}개)` : '',
                        '',
                        '두 자료 모두 지우지 않고, 각자의 암기 진도와 복습 기록은 그대로예요. 보관된 자료는 오늘 복습에서만 빠져요.',
                      ].filter((x, i) => x || i === 3).join('\n'),
                      confirmLabel: '이 자료로 되돌리기',
                    });
                    if (!ok) return;
                    setBusy(true);
                    try {
                      const r = await prepController.restoreDay(videoId, a.dialogue.id);
                      toast(r === 'ok' ? '보관된 자료를 현재 자료로 되돌렸어요' : r === 'busy' ? 'Day 자료 요청이 대기·진행 중이라 지금은 되돌릴 수 없어요.' : r === 'already' ? '이미 현재 자료예요.' : '자료가 바뀌어 되돌리지 않았어요. 화면을 확인해 주세요.', r === 'ok' || r === 'already' ? 'success' : 'error');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  이 자료로 되돌리기
                </Button>
              </div>
            </Card>
          );
        })}
      </div>
    </details>
  );
}
