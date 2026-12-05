# My English Study

유튜브 영어 학습 영상의 핵심 문장 5개를 **자연스러운 원어민 대화문**으로 재구성하고,
빈칸을 점점 늘려가며 **대화문 전체를 통째로 암기**하는 개인용 영어 학습 웹앱입니다.

## 실행

```bash
npm install
npm run dev        # 개발 서버 (http://localhost:5173)
npm run build      # 타입 검사 + 프로덕션 빌드
npm test           # 단위 테스트 (Vitest + fake-indexeddb)
npm run e2e        # 빌드 후 실행: 1단계 PC/모바일 E2E 점검 (Playwright)
npm run e2e:stage2 # 빌드 후 실행: 2단계 E2E 점검 (가짜 YouTube 응답 사용)
npm run e2e:stage3 # 빌드 후 실행: 3단계 E2E 점검 (아이패드 화면, 외부 서비스 호출 없음)
npm run e2e:stageA # 빌드 후 실행: A단계 E2E 점검 (iPad 세로·가로 메뉴/홈, 둘러보기 전후 DB 값 동일)
```

## YouTube 연동 (2단계) — 무료 구성

```
브라우저 ──/api/youtube/*──▶ 로컬 프록시 (npm run dev / preview 서버 안) ──X-Goog-Api-Key──▶ YouTube Data API v3
          (키를 모름)            (.env.local 의 YOUTUBE_API_KEY 사용)
```

1. `.env.example`을 `.env.local`로 복사하고 `YOUTUBE_API_KEY=`에 키를 넣습니다. (`.env.local`은 Git에 올라가지 않음)
2. `npm run dev`를 다시 실행합니다. 앱의 **설정 → YouTube API 키** 화면에 무료 발급 방법이 자세히 나와 있습니다.

| 모드 | 조건 | 가능한 것 |
|---|---|---|
| API 모드 | `YOUTUBE_API_KEY` 설정 | 재생목록 전체(페이지네이션), 제목·썸네일·길이, 자막 트랙 확인 |
| 제한 모드 | 키 없음 | 개별 영상: 제목·썸네일(oEmbed, 길이 없음) / 재생목록: 최근 15개(RSS) |
| 서버 없음 | 정적 호스팅 등 | 영상 URL의 ID와 공식 썸네일만 저장, 제목 직접 입력 |

- **비용**: YouTube Data API는 무료 할당량(기본 10,000 단위/일)을 넘으면 요청이 거부될 뿐 과금되지 않습니다.
  앱은 자체 상한(`YOUTUBE_DAILY_UNIT_CAP`, 기본 9,000)에서 먼저 호출을 멈추고, Google이 할당량 초과를 알리면 그날은 더 호출하지 않습니다.
  재생목록 100개 영상 ≈ 5단위, 개별 영상 1단위, 자막 확인 50단위.
- **키 보안**: 키는 서버에서만 읽고 Google에 헤더로 전달합니다. `VITE_` 접두사가 없어 브라우저 번들에 포함되지 않습니다(빌드 결과 검사로 확인).
  키 설정에서 **API 제한을 'YouTube Data API v3'만** 허용해 두세요.
- **자막**: 공식 API의 자막 다운로드(`captions.download`)는 OAuth와 영상 소유자/편집 권한이 필요합니다.
  그래서 이 앱은 `captions.list`로 자막 트랙 존재 여부만 확인하고, 내용은 사용자가 붙여넣습니다(SRT·VTT·타임스탬프 텍스트·일반 텍스트). 비공식 우회 방식은 쓰지 않습니다.
- **배포(선택)**: 휴대폰 등에서 인터넷으로 쓰려면 정적 호스팅 + 프록시가 필요합니다. `server/worker.ts`와 `wrangler.toml.example`은
  Cloudflare Workers **무료 플랜**용 템플릿입니다(배포하지 않았음). 배포 후 `VITE_API_BASE_URL`에 Worker 주소를 넣습니다.
  - Worker는 `ALLOWED_ORIGIN`(앱 주소)에서 온 요청만 받습니다. 설정이 비었거나 Origin 헤더가 없거나 다른 주소면 403.
    Origin 검사는 인증이 아니라서(위조 가능) 할당량 보호는 YouTube 무료 할당량(결제 계정 없음)·자체 상한이 함께 맡습니다.
  - 보안 헤더: `server/securityHeaders.ts` 한 곳에서 정의 → 빌드 때 Pages용 `dist/_headers` 생성, `npm run preview`에도 같은 헤더 적용.
  - 홈 화면 앱: `public/manifest.webmanifest` + 아이콘(`node scripts/generate-icons.mjs`로 생성). 오프라인 기능은 없습니다.
  - 점검: `npm run build && npm run e2e:deploy` (보안 헤더·CSP 위반·매니페스트·아이콘·빌드 결과물 키 검사)
  - **접근 코드**: Worker는 YouTube를 부르기 전에 `Authorization: Bearer <코드>`를 Secret `ACCESS_CODE`와 비교합니다
    (`npx wrangler secret put ACCESS_CODE`, 8자 이상). Secret이 없거나 짧으면 503, 코드가 없거나 틀리면 401(YouTube 호출 0회),
    같은 접속 주소에서 10분 안에 5번 틀리면 15분 동안 429. 확인 전용 경로 `/api/youtube/auth`는 YouTube를 부르지 않습니다.
    - 앱은 처음 열 때 코드를 묻고, 맞으면 **이 브라우저의 localStorage에만** 저장합니다(`mes:accessCode`). 서버·IndexedDB·백업 파일에는
      저장하지 않으며, 다른 기기·브라우저·iPad 홈 화면 앱은 각각 따로 입력합니다. 설정 → 접근 코드에서 바꾸기/지우기(로그아웃).
    - '지금은 건너뛰기'를 고르면 학습·백업은 그대로 쓰고 영상 정보 가져오기만 막힙니다(코드는 프록시 사용 권한이지 학습 데이터 잠금이 아님).
    - 한계: 기기를 쓸 수 있는 사람은 저장된 코드를 볼 수 있습니다. 코드를 아는 사람의 직접 호출은 막지 못하고, Origin 검사도 위조할 수 있습니다.
      실패 횟수 제한은 Worker 메모리 기준이라 인스턴스마다 따로 셉니다. 비용 보호는 YouTube 무료 할당량(결제 계정 없음)·자체 상한이 함께 맡습니다.
    - 로컬: `.env.local`에 `ACCESS_CODE`를 넣을 때만 미리보기도 같은 검사를 하고, 비워 두면 검사하지 않습니다. 점검: `npm run e2e:access`

## 디자인 시스템 · 홈 · 메뉴 (A단계)

- **톡톡 파스텔**: 라벤더(시작·진행), 민트(핵심 표현), 피치(Chunk), 버터(보상), 스카이(복습), 로즈(다시 보기·삭제).
  토큰은 `src/index.css`의 `@theme`에 있고, 기존 토큰 이름을 유지해 모든 화면이 같은 시스템을 씁니다.
- **글꼴**: 한국어 Pretendard, 영어·숫자 Plus Jakarta Sans — 둘 다 무료(OFL)이며 앱에 포함합니다(외부 글꼴 서비스 호출 없음).
- **마스코트 톡이**: 정복한 대화문 수로만 자라며 줄어들지 않습니다 (`src/components/brand/Toki.tsx`).
- **메뉴**: 홈 · 외우기 · 복습 · 컬렉션 (+ 좁은 화면은 더보기). 영상 관리·표현 노트·즐겨찾기·설정은 '콘텐츠 준비·내 기록·앱'으로 묶었습니다.
  iPad 세로(1024px 미만)는 하단 탭, 가로는 사이드바.
- **홈**: 오늘의 대화문(이어서 할 단계·예상 시간) → 오늘의 작은 목표 → 오늘 다시 만나면 좋아요(최대 3개) → 나의 성장 기록 → 바뀌는 응원 문구.
  틀린 횟수·남은 개수로 압박하지 않고, 쉬는 날은 표시하지 않습니다.
- **데이터**: A단계는 화면만 바꿨습니다. DB 스키마·마이그레이션·학습 로직 변경 없음 (`e2e:stageA`가 둘러보기 전후 DB 값을 비교).

## 핵심 문장 · 핵심 표현 (3단계)

- **핵심 문장 5개**: 영상 상세 → **핵심 문장** 탭에서 자막 줄을 눌러 선정합니다. 한 문장이 여러 줄로 나뉘어 있으면 앞·다음 줄을 포함하고,
  필요 없는 앞뒤 말은 단어를 눌러 뺄 수 있습니다(원문 글자는 바꾸지 않음). 자막이 없으면 직접 입력합니다.
- **원문 보호**: 영어 원문은 저장 후 수정할 수 없습니다. 학습·복습 기록이 있거나 대화문에서 쓰인 문장은 선정 취소도 막습니다.
- **핵심 표현 위치**: 문장에서 표현 부분을 저장합니다(5단계 빈칸 위치). `slipped my mind`처럼 형태가 바뀐 표현도 자동으로 찾고,
  못 찾으면 "위치 지정 필요"로 표시해 직접 지정합니다.
- **주요 표현 노트**: 뜻·뉘앙스·사용 상황·예문·비슷한 표현. `영상 설명` / `직접 입력` / `AI 보충(항상 확인 필요)`을 구분합니다.
- **AI 도움(추가 비용 없음)**: 앱은 AI API를 호출하지 않습니다. 요청문을 복사해 평소 쓰는 AI 채팅에 붙여넣고 답변(JSON)을 다시 붙여넣으면,
  검사 후 비어 있는 번역·상황 칸과 AI 보충 노트만 저장합니다.
- **데이터**: 스키마 버전 변경 없음(선택 필드 `expressionSpans`, `origin`만 추가). 기존 학습·복습 기록, 즐겨찾기, 어려움 표시는 건드리지 않습니다.

## 기기 간 동기화 · 틀린 표현 보관함 · 실전 영작

- **동기화**: 설정 → 동기화에서 이 기기를 연결합니다. 서버는 기존 Cloudflare Worker의 Durable Object(`SyncHub`, 무료 플랜)이고,
  접속 코드로만 쓸 수 있습니다. 앱을 열 때·변경 5초 뒤·60초마다(화면이 보일 때) 자동으로 맞춥니다.
  - 두 기기가 같은 기록을 바꾸면 기록 단위로 합칩니다 (단계 결과는 합치고, 그 밖에는 나중에 바꾼 쪽).
  - 한꺼번에 많이 지워지면(20개 이상·30% 초과) 멈추고 확인을 받습니다. 기기 데이터를 바꾸는 연결 방식은 먼저 스냅샷을 만들고, 서버 교체 시 서버의 이전 기록은 보관됩니다.
  - 동기화하지 않는 것: 샘플, AI 작업 기록, 자료 생성 진행 상태, ✨ 표현 분석(별도 DB).
  - 자료 생성은 같은 영상을 두 기기가 동시에 만들지 않도록 서버 잠금(15분)을 씁니다.
- **틀린 표현 보관함**(`/mistakes`): 5단계 암기 2~5단계에서 정답을 본 뒤 틀린 단어를 한 번 더 누르면 그 Chunk/표현(밖이면 단어)이,
  4·5단계의 ‘✗ 이 줄 틀렸어요’는 문장 전체가 담깁니다. 다시 누르면 취소됩니다. `appMeta.mistakeBox` 한 레코드에 저장해 DB 구조 변경은 없습니다.
- **실전 영작 5문제**(`/practice`): 5단계를 마치면 그 대화문의 틀린 표현 → 핵심 Chunk → 추가 표현 순으로, 저장된 새 상황 예문을 한국어로 보여 주고 영작하게 합니다.
  보관함에서도 복습할 수 있습니다. AI 호출 없이 만들며, 모범 답안과 비교한 뒤 스스로 맞음/틀림을 고릅니다(표현 사용 여부·단어 일치율은 참고로 표시).

## Day 1~100 번호 문장 자동 찾기

- 문장이 하나도 없는 Day 1~100 영상(자막 번호 문장·예전 AI 문장·직접 넣은 문장 모두 없음)은 Gemini가 영상을 보고 **번호와 함께 가르친 영어 문장만** 찾습니다 (서버 작업 `daysentences`, 키는 서버에만).
- 하루 **자동 몫(6건) 안에서 차례대로** 자동으로 하고, 급한 영상은 영상 화면의 **지금 먼저 찾기**로 먼저 처리합니다(직접 누른 요청은 자동 몫과 별개, 하루 전체 상한은 그대로).
- 찾은 문장은 영상 원문 후보로 추가되고 **‘Gemini가 영상에서 찾음 · 확인 필요’**로 표시됩니다. 기본으로 Day 자료에 포함되며, 틀린 문장은 뺄 수 있습니다. 문장을 고쳐 쓰지는 않습니다.
- 그 사이 문장이 생겼으면(직접 입력·다른 기기) 찾은 문장을 저장하지 않습니다. 영상 길이를 모르는 영상은 찾지 않습니다.
- 번호 문장을 못 찾으면 ‘번호 문장 못 찾음’으로 두고 자동으로 다시 보내지 않습니다 (**다시 찾기**를 누르면 새로 요청).
- 대화문(Day 자료)은 지금처럼 문장을 확인한 뒤 **Day 자료 만들기**를 눌러야 만들어집니다.

## 기술 스택

React 19 · TypeScript · Vite · Tailwind CSS v4 · IndexedDB(Dexie) · React Router

## 폴더 구조

```
src/
├─ types/models.ts          도메인 모델 (8단계 전체에 필요한 데이터 구조)
├─ types/youtubeApi.ts      브라우저 ↔ 프록시 응답 형식
├─ db/
│  ├─ database.ts           IndexedDB(Dexie) 정의 — 저장소 계층에서만 사용
│  └─ migrations.ts         버전별 스키마/데이터 마이그레이션 (기존 데이터 보존 규칙)
├─ repositories/
│  ├─ types.ts              저장소 인터페이스 (UI·서비스는 여기에만 의존)
│  ├─ indexeddb.ts          IndexedDB 구현
│  └─ index.ts              앱 전역 저장소 (Supabase 이전 시 여기서 교체)
├─ services/
│  ├─ scheduler.ts          에빙하우스 기반 간격 반복 · 복습 우선순위 (순수 함수)
│  ├─ statsService.ts       대시보드 통계 계산
│  ├─ seedService.ts        최초 실행 초기화 · 샘플 데이터
│  ├─ transcriptParser.ts   자막 파서 (SRT/VTT/타임스탬프 텍스트/일반 텍스트, 형식 자동 감지)
│  ├─ videoImportService.ts 재생목록·개별 영상 등록(영상 ID 기준 중복 방지), 자막 트랙 확인
│  ├─ keySentenceService.ts 핵심 문장 5개 선정(원문 보호·중복 방지·선정 취소 제한), 핵심 표현 연결·위치
│  ├─ expressionNoteService.ts 핵심 표현 노트, 무료 AI 도움(요청문 생성·답변 검사·빈 칸만 채우기)
│  ├─ studyQueue.ts         신규 영상 무작위 학습 순서 (회차·재셔플, IndexedDB 저장)
│  └─ integrations/         외부 연동 설정·상태, youtubeClient(프록시 호출)
server/
├─ youtube/handler.ts       YouTube 프록시 핸들러 (Vite 서버·Cloudflare Worker 공용)
├─ youtube/quota.ts         무료 할당량 추적·자체 상한
├─ youtube/mock.ts          테스트 전용 가짜 응답 (YOUTUBE_API_MOCK=1)
├─ vitePlugin.ts            npm run dev/preview 안에서 /api/youtube/* 처리
└─ worker.ts                (선택) Cloudflare Workers 무료 플랜 배포용
├─ hooks/                   useLiveData(데이터 구독), useConfirm(확인 창), useToast, useAppInit
├─ components/
│  ├─ layout/               AppShell(PC 사이드바 + 모바일 하단 탭), PageHeader
│  ├─ ui/                   Button, Card, Badge, ProgressBar, ConfirmDialog, PlannedNotice …
│  ├─ dialogue/             DialogueView (화자별 말풍선, 핵심 문장 표시)
│  └─ video/                VideoThumb
├─ pages/                   대시보드, 영상, 영상 상세, 대화문, 대화문 상세, 복습, 표현, 즐겨찾기, 설정
├─ data/sampleContent.ts    테스트용 샘플 콘텐츠 (실제 재생목록 내용 아님)
└─ utils/                   날짜, 텍스트 정규화, id, 라벨
```

## 설계 원칙

- **저장소 계층 분리**: UI는 `repos.*` 인터페이스만 사용합니다. Supabase로 옮길 때는 같은 인터페이스를 구현해
  `repositories/index.ts`만 교체합니다. 모든 id는 UUID, 날짜는 ISO 문자열이라 Postgres로 그대로 이전할 수 있습니다.
- **마이그레이션**: 배포된 `db.version(n)`은 수정하지 않고 `version(n+1)`과 `upgrade()`를 추가해 기존 데이터를 변환합니다.
- **비밀정보 보호**: YouTube/AI API 키는 클라이언트에 두지 않습니다. 브라우저는 서버 프록시(`VITE_API_BASE_URL`, 예: Supabase Edge Function)만 호출합니다.
- **가짜 기능 금지**: 구현되지 않은 기능은 `PlannedNotice` / `PlannedButton`(비활성 + "n단계 예정")으로 표시합니다.
  연동 상태는 `services/integrations/status.ts` 한 곳에서 관리합니다.
- **샘플 데이터 분리**: 샘플은 모두 `isSample=true`이며, 설정에서 사용자 데이터를 건드리지 않고 삭제할 수 있습니다.
- **위험한 작업 확인**: 샘플 삭제는 확인 창, 전체 초기화는 확인 문구("초기화") 입력이 필요합니다.

## 개발 단계

| 단계 | 내용 | 상태 |
|---|---|---|
| 1 | 기본 구조, 대시보드, 반응형, IndexedDB, 테스트 데이터 | ✅ 완료 (승인됨) |
| 2 | 재생목록·영상 등록, 수동 자막 입력 | ✅ 완료 (승인 대기) |
| 3 | 주요 표현 정리, 핵심 문장 관리 | ✅ 완료 |
| A | 디자인 시스템 · 홈 · 메뉴 개편 (데이터 변경 없음) | ✅ 완료 (승인 대기) |
| 4 | 핵심 문장 → 대화문 재구성 (최대 3개) | 예정 |
| 5 | 대화문 5단계 암기 | 예정 |
| 6 | 취약 표현 누적, 복습 일정 | 예정 |
| 7 | 취약 표현 조합 대화문 생성 (AI) | 예정 |
| 8 | 랜덤 테스트, 즐겨찾기 학습, 통계, 백업 | 예정 |
