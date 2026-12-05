import { useEffect, useState } from 'react';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';
import { runJoin, runSync, syncEngine, syncView, type JoinInspection, type JoinMode, type SyncResult, type SyncView } from '@/services/sync';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';

export function useSyncView(): SyncView {
  const [v, setV] = useState(syncView.get());
  useEffect(() => syncView.subscribe(setV), []);
  return v;
}

const fmt = (iso: string) => new Date(iso).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function relativeSyncLabel(iso: string | null): string {
  if (!iso) return '아직 안 함';
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (min < 1) return '방금';
  if (min < 60) return `${min}분 전`;
  return fmt(iso);
}

function resultMessage(r: SyncResult): string {
  switch (r.kind) {
    case 'ok':
      return r.pulled || r.pushed ? `동기화했어요 · 받음 ${r.pulled} · 보냄 ${r.pushed}${r.merged ? ` · 합침 ${r.merged}` : ''}` : '이미 최신이에요';
    case 'error':
      return r.message;
    case 'needs_rejoin':
      return '다른 기기가 서버 기록을 새로 시작했어요. 아래에서 다시 연결해 주세요.';
    case 'confirm_deletes':
      return `이 기기에서 기록 ${r.count}개가 한꺼번에 지워졌어요. 확인이 필요해요.`;
    case 'busy':
      return '다른 탭에서 동기화하는 중이에요.';
    case 'not_joined':
      return '동기화가 꺼져 있어요.';
  }
}

/** 설정 → 기기 간 동기화 */
export function SyncPanel() {
  const { meta, running, last } = useSyncView();
  const confirm = useConfirm();
  const toast = useToast();
  const [inspection, setInspection] = useState<JoinInspection | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!meta) return null;
  const joined = meta.joined && !meta.needsRejoin;

  const inspect = async () => {
    setChecking(true);
    setError(null);
    try {
      setInspection(await syncEngine.inspect());
    } catch (e) {
      setError(e instanceof Error ? e.message : '서버 상태를 확인하지 못했어요.');
    } finally {
      setChecking(false);
    }
  };

  const join = async (mode: JoinMode) => {
    if (mode === 'use_server') {
      const ok = await confirm({
        title: '서버 기록으로 바꿀까요?',
        message: `이 기기의 학습 기록 ${inspection?.localCount ?? 0}개를 지우고 서버 기록(${inspection?.server.count ?? 0}개)을 받아요.\n지우기 전에 이 기기 안에 '임시 안전 복사본'을 만들어 둬요 (설정 → 백업 · 복원에서 파일로 내려받을 수 있어요).`,
        confirmLabel: '서버 기록 받기',
        danger: true,
        requireText: '받기',
      });
      if (!ok) return;
    }
    if (mode === 'use_local') {
      const ok = await confirm({
        title: '이 기기 기록으로 서버를 새로 시작할까요?',
        message: `서버 기록(${inspection?.server.count ?? 0}개)은 지우지 않고 서버 보관 표로 옮긴 뒤, 이 기기 기록(${inspection?.localCount ?? 0}개)으로 새로 시작해요.\n다른 기기들은 다음에 열 때 '다시 연결'을 해야 해요.`,
        confirmLabel: '이 기기 기록으로 시작',
        danger: true,
        requireText: '시작',
      });
      if (!ok) return;
    }
    const r = await runJoin(mode);
    setInspection(null);
    toast(r.kind === 'ok' ? '동기화를 켰어요' : resultMessage(r), r.kind === 'ok' ? undefined : 'error');
  };

  return (
    <Card className="space-y-3 p-4" data-testid="sync-panel">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-semibold">기기 간 동기화</p>
        {joined ? <Badge tone="ok">켜짐</Badge> : meta.needsRejoin ? <Badge tone="warn">다시 연결 필요</Badge> : <Badge>꺼짐</Badge>}
        {running && <Badge tone="info">동기화 중…</Badge>}
      </div>
      <p className="text-sm text-muted">
        학습 진도·복습 일정·학습 기록·틀린 표현 보관함·영상과 자료를 내 Cloudflare 서버(무료 플랜)에 두고 다른 기기와 맞춰요. 기록이 바뀌면 몇 초 뒤, 앱이 열려 있는 동안 1분마다 자동으로 동기화해요. 접근 코드를 입력한 기기에서만 쓸 수 있어요.
      </p>

      {joined && (
        <div className="space-y-2 text-sm" data-testid="sync-joined">
          <p>
            마지막 동기화: <b data-testid="sync-last">{relativeSyncLabel(meta.lastSyncAt)}</b>
            {meta.skipped > 0 && <span className="text-muted"> · 겹쳐서 건너뛴 기록 {meta.skipped}개</span>}
          </p>
          {meta.lastError && <p className="text-danger" data-testid="sync-error">{meta.lastError}</p>}
          {last && last.kind !== 'error' && <p className="text-muted" data-testid="sync-result">{resultMessage(last)}</p>}
          {meta.pendingDeletes > 0 && (
            <div className="space-y-2 rounded-xl bg-warn-soft p-3" data-testid="sync-confirm-deletes">
              <p>
                이 기기에서 기록 <b>{meta.pendingDeletes}개</b>가 한꺼번에 지워졌어요. 실수였다면 서버 기록을 다시 받을 수 있어요. 일부러 지운 거라면 다른 기기에서도 지워요.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    const ok = await confirm({ title: '다른 기기에서도 지울까요?', message: `기록 ${meta.pendingDeletes}개를 서버와 다른 기기에서도 지워요.`, confirmLabel: '지우기', danger: true });
                    if (ok) toast(resultMessage(await runSync({ allowMassDelete: true })));
                  }}
                >
                  다른 기기에서도 지우기
                </Button>
                <Button size="sm" variant="secondary" onClick={() => void join('use_server')}>
                  서버 기록 다시 받기
                </Button>
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={running} onClick={async () => toast(resultMessage(await runSync({ full: true })))} data-testid="sync-now">
              지금 동기화
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={running}
              onClick={async () => {
                const ok = await confirm({ title: '이 기기 동기화를 끌까요?', message: '이 기기의 학습 기록과 서버 기록은 그대로 남아요. 다시 켜면 어느 기록을 쓸지 고르게 돼요.', confirmLabel: '끄기' });
                if (!ok) return;
                await syncEngine.disconnect();
                toast('이 기기 동기화를 껐어요');
              }}
            >
              이 기기 동기화 끄기
            </Button>
          </div>
        </div>
      )}

      {!joined && (
        <div className="space-y-2 text-sm">
          {meta.needsRejoin && <p className="text-warn">다른 기기가 서버 기록을 새로 시작했어요. 이 기기 기록은 그대로 있어요. 어느 기록을 쓸지 골라 주세요.</p>}
          {!inspection && (
            <Button size="sm" disabled={checking || running} onClick={() => void inspect()} data-testid="sync-connect">
              {checking ? '서버 확인 중…' : meta.needsRejoin ? '다시 연결하기' : '동기화 켜기'}
            </Button>
          )}
          {error && <p className="text-danger" data-testid="sync-connect-error">{error}</p>}
          {inspection && (
            <div className="space-y-2 rounded-xl bg-canvas p-3" data-testid="sync-choices">
              <p>
                서버 기록 <b>{inspection.server.count}개</b> · 이 기기 학습 기록 <b>{inspection.localCount}개</b>
              </p>
              {inspection.suggested === 'upload' && (
                <>
                  <p className="text-muted">서버가 비어 있어요. 이 기기 기록을 올려서 시작해요 (이 기기 기록은 그대로).</p>
                  <Button size="sm" disabled={running} onClick={() => void join('upload')} data-testid="sync-upload">
                    이 기기 기록으로 시작
                  </Button>
                </>
              )}
              {inspection.suggested === 'download' && (
                <>
                  <p className="text-muted">이 기기에는 아직 학습 기록이 없어요. 서버 기록을 받아요.</p>
                  <Button size="sm" disabled={running} onClick={() => void join('download')} data-testid="sync-download">
                    서버 기록 받기
                  </Button>
                </>
              )}
              {inspection.suggested === 'choose' && (
                <>
                  <p className="text-muted">
                    양쪽에 모두 기록이 있어요. 두 기록을 자동으로 합치지는 않아요 (같은 영상이 두 번 생길 수 있어서). 보통은 <b>주로 쓰던 기기</b>에서 먼저 켜고, 다른 기기는 ‘서버 기록 받기’를 고르면 돼요.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" disabled={running} onClick={() => void join('use_server')} data-testid="sync-use-server">
                      서버 기록 받기 (이 기기 기록은 안전 복사본으로)
                    </Button>
                    <Button size="sm" variant="secondary" disabled={running} onClick={() => void join('use_local')} data-testid="sync-use-local">
                      이 기기 기록으로 서버 새로 시작
                    </Button>
                  </div>
                </>
              )}
              <Button size="sm" variant="ghost" onClick={() => setInspection(null)}>
                취소
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
