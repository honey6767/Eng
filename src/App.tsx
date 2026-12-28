import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { ConfirmProvider } from '@/hooks/useConfirm';
import { ToastProvider } from '@/hooks/useToast';
import { useAppInit } from '@/hooks/useAppInit';
import { Loading } from '@/components/ui/Loading';
import { DashboardPage } from '@/pages/DashboardPage';
import { VideosPage } from '@/pages/VideosPage';
import { VideoDetailPage } from '@/pages/VideoDetailPage';
import { DialoguesPage } from '@/pages/DialoguesPage';
import { DialogueDetailPage } from '@/pages/DialogueDetailPage';
import { CombineDialoguePage } from '@/pages/CombineDialoguePage';
import { MemorizePage } from '@/pages/MemorizePage';
import { ReviewPage } from '@/pages/ReviewPage';
import { ExpressionsPage } from '@/pages/ExpressionsPage';
import { FavoritesPage } from '@/pages/FavoritesPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { MorePage } from '@/pages/MorePage';
import { CollectionPage } from '@/pages/CollectionPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { ExtractionPage } from '@/pages/ExtractionPage';
import { DraftReviewPage } from '@/pages/DraftReviewPage';
import { DaysPage } from '@/pages/DaysPage';
import { AccessGate } from '@/components/access/AccessGate';
import { ReviewGamePage } from '@/pages/ReviewGamePage';
import { NotesDialoguePage } from './pages/NotesDialoguePage';
import { SituPracticePage } from './pages/SituPracticePage';
import { ChatPage } from '@/pages/ChatPage';
import { PracticePage } from '@/pages/PracticePage';
import { DrillPage } from '@/pages/DrillPage';
import { SpeakPage } from '@/pages/SpeakPage';
import { MineSentencePage } from '@/pages/MineSentencePage';
import { RecallPage } from '@/pages/RecallPage';
import { useEffect } from 'react';
import { prepController } from '@/services/prep';

export default function App() {
  const { ready, error } = useAppInit();

  // 학습 자료 자동 생성: 앱을 열 때·네트워크가 돌아올 때·다시 화면에 보일 때 대기열을 이어 간다 (같은 요청 식별자로 이어서 확인)
  useEffect(() => {
    if (!ready) return;
    void prepController.resume();
    const again = () => void prepController.resume();
    const onVisible = () => document.visibilityState === 'visible' && again();
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ready]);

  if (error) {
    return (
      <div className="mx-auto max-w-md p-6 text-center">
        <h1 className="text-lg font-bold text-danger">데이터 저장소를 열 수 없어요</h1>
        <p className="mt-2 text-sm text-muted">
          브라우저의 IndexedDB를 사용할 수 없는 환경일 수 있습니다(사생활 보호 모드 등).
        </p>
        <p className="mt-2 rounded-lg bg-surface p-2 font-mono text-xs text-muted">{error}</p>
      </div>
    );
  }
  if (!ready) return <Loading label="학습 데이터를 준비하는 중…" />;

  return (
    <ToastProvider>
      <ConfirmProvider>
        <AccessGate>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<DashboardPage />} />
            <Route path="videos" element={<VideosPage />} />
            <Route path="videos/:id" element={<VideoDetailPage />} />
            <Route path="dialogues" element={<DialoguesPage />} />
            <Route path="dialogues/combine" element={<CombineDialoguePage />} />
            <Route path="dialogues/:id/memorize" element={<MemorizePage />} />
            <Route path="dialogues/:id" element={<DialogueDetailPage />} />
            <Route path="review" element={<ReviewPage />} />
            <Route path="expressions" element={<ExpressionsPage />} />
            <Route path="favorites" element={<FavoritesPage />} />
            {/* 틀린 표현 보관함은 복습 탭의 통합 보관함으로 합쳤다 (예전 주소는 그쪽으로) */}
            <Route path="mistakes" element={<Navigate to="/review?filter=wrong" replace />} />
            <Route path="bookmarks" element={<Navigate to="/review?filter=bookmark" replace />} />
            <Route path="review/game" element={<ReviewGamePage />} />
            <Route path="review/situ/:itemId" element={<SituPracticePage />} />
            <Route path="chat" element={<ChatPage />} />
            <Route path="practice" element={<PracticePage />} />
            <Route path="speak" element={<SpeakPage />} />
            <Route path="mine" element={<MineSentencePage />} />
            <Route path="recall" element={<RecallPage />} />
            <Route path="drill" element={<DrillPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="collection" element={<CollectionPage />} />
            <Route path="more" element={<MorePage />} />
            <Route path="extraction" element={<ExtractionPage />} />
            <Route path="extraction/draft/:id" element={<DraftReviewPage />} />
            <Route path="extraction/notes" element={<NotesDialoguePage />} />
            <Route path="days" element={<DaysPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
        </AccessGate>
      </ConfirmProvider>
    </ToastProvider>
  );
}
