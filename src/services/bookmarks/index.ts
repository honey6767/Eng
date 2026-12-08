import { bookmarkStore } from '@/repositories';
import { qaDeps } from '@/services/qa';
import type { CoachDeps } from './bookmarkCoach';

/** 북마크 예문·내 문장 봐 주기 — AI 작업 기록은 AI 부가 기록 DB(qa)에, 예문은 북마크 저장소에 */
export const coachDeps: CoachDeps = { store: qaDeps.store, client: qaDeps.client, bookmarks: bookmarkStore };
