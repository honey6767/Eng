import { SYNC_PATHS, type SyncPushRequest } from '@/types/syncApi';
import { integrationConfig } from '@/services/integrations/config';
import { accessCodeStore, canSendAccessCode } from '@/services/integrations/accessCode';
import { SyncHttpError, type SyncTransport } from './engine';

/** 브라우저 → 우리 서버 /api/sync/* (접근 코드는 다른 API와 같은 방식으로 헤더에만) */
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.body) headers['Content-Type'] = 'application/json';
  const code = accessCodeStore.get();
  if (code && canSendAccessCode(integrationConfig.apiBaseUrl)) headers.Authorization = `Bearer ${code}`;
  const base = (integrationConfig.apiBaseUrl ?? '').replace(/\/$/, '');
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { ...init, headers });
  } catch {
    throw new SyncHttpError(0, 'network', '동기화 서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.');
  }
  const body = (await res.json().catch(() => null)) as ({ ok?: boolean; code?: string; message?: string; epoch?: number } & T) | null;
  if (!res.ok || !body || body.ok !== true) {
    if (res.status === 401 && code) accessCodeStore.markRejected();
    const message =
      res.status === 401
        ? '접근 코드를 확인해 주세요.'
        : res.status === 503
          ? '동기화 서버가 아직 준비되지 않았어요.'
          : (body?.message ?? `동기화 서버 응답을 읽지 못했어요 (HTTP ${res.status}).`);
    throw new SyncHttpError(res.status, body?.code ?? 'http_error', message, body?.epoch);
  }
  return body;
}

export const httpSyncTransport: SyncTransport = {
  state: () => call(SYNC_PATHS.state),
  pull: (since, epoch, skipDevice) => call(`${SYNC_PATHS.pull}?${new URLSearchParams({ since: String(since), epoch: String(epoch), skipDev: skipDevice })}`),
  push: (req: SyncPushRequest) => call(SYNC_PATHS.push, { method: 'POST', body: JSON.stringify(req) }),
  reset: (device) => call(SYNC_PATHS.reset, { method: 'POST', body: JSON.stringify({ device, confirm: 'replace-server-with-this-device' }) }),
  lock: (name, owner, opts) => call(SYNC_PATHS.lock, { method: 'POST', body: JSON.stringify({ name, owner, ...opts }) }),
};
