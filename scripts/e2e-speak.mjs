/**
 * 홈 오늘의 코스(한 번에 한 단계) · 🎤 바로 말하기(순발력 → 바꿔 말하기 → 내 얘기로 대답) E2E (아이패드 화면) — AI 요청 0회
 * 사용법: npm run build && node scripts/e2e-speak.mjs
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const SHOTS = 'e2e-screenshots';
mkdirSync(SHOTS, { recursive: true });
const PORT = 4239;
const BASE = `http://localhost:${PORT}`;

function startServer() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], {
    stdio: 'pipe',
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ACCESS_CODE')), YOUTUBE_API_KEY: '', YOUTUBE_API_MOCK: '1', AI_GEMINI_MOCK: '1', GEMINI_API_KEY: '', YOUTUBE_QUOTA_FILE: join(tmpdir(), `mes-e2e-speak-quota-${process.pid}.json`) },
  });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('preview server timeout')), 15000);
    server.stdout.on('data', (d) => {
      if (String(d).includes(String(PORT))) {
        clearTimeout(t);
        resolve(server);
      }
    });
  });
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ` — ${detail}` : ''}`);
}
/** appMeta 값 읽기·쓰기 (테스트 준비용) */
const meta = (page, key) =>
  page.evaluate(
    (key) =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const r = db.transaction('appMeta').objectStore('appMeta').get(key);
          r.onsuccess = () => (db.close(), resolve(r.result?.value ?? null));
        };
      }),
    key,
  );
const putMeta = (page, key, value) =>
  page.evaluate(
    ([key, value]) =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('appMeta', 'readwrite');
          tx.objectStore('appMeta').put({ key, value });
          tx.oncomplete = () => (db.close(), resolve(true));
        };
      }),
    [key, value],
  );
const activeChunks = async (page) => Object.values((await meta(page, 'myChunks'))?.items ?? {}).filter((c) => !c.removedAt);
const activeBookmarks = async (page) => Object.values((await meta(page, 'reviewBookmarks'))?.items ?? {}).filter((b) => !b.removedAt);
const waitFor = async (fn, tries = 40, ms = 150) => {
  for (let i = 0; i < tries; i++) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, ms));
  }
  return false;
};


/** 가짜 음성 인식 (브라우저 음성 인식 서버 대신) — window.__say 문장을 들은 것처럼 */
const FAKE_RECOGNITION = () => {
  class FakeRecognition {
    start() {
      setTimeout(() => {
        this.onresult?.({ results: [Object.assign([{ transcript: window.__say ?? '' }], { isFinal: true })] });
        this.onend?.();
      }, 50);
    }
    stop() {
      this.onend?.();
    }
    abort() {}
  }
  window.SpeechRecognition = FakeRecognition;
  window.webkitSpeechRecognition = FakeRecognition;
};
const NO_RECOGNITION = () => {
  delete window.SpeechRecognition;
  delete window.webkitSpeechRecognition;
  Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined });
};
const course = (page) => page.$$eval('[data-testid^="course-step-"]', (els) => Object.fromEntries(els.map((e) => [e.dataset.testid.replace('course-step-', ''), e.dataset.status])));
const studyLogs = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const r = db.transaction('studyLogs').objectStore('studyLogs').getAll();
          r.onsuccess = () => (db.close(), resolve(r.result));
        };
      }),
  );
const DAY = 86400000;

const server = await startServer();
const browser = await chromium.launch();
const errors = [];
const aiCalls = [];
try {
  const ctx = await browser.newContext({ ...devices['iPad (gen 7)'] });
  await ctx.addInitScript(FAKE_RECOGNITION);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));
  page.on('request', (r) => r.url().includes('/api/ai/') && r.method() === 'POST' && aiCalls.push(r.url()));

  // ── 1. 홈 = 오늘의 루틴 3단계 (샘플 데이터) ──
  await page.goto(`${BASE}/`);
  await page.getByTestId('course').waitFor();
  await waitFor(async () => (await page.getByTestId('course-open').count()) === 1);
  const st0 = await course(page);
  check('홈: 한 줄기 루틴 3단계 = 오늘의 대화문 → 내 문장 만들기 → 한글 보고 영어로', JSON.stringify(Object.keys(st0)) === JSON.stringify(['dialogue', 'mine', 'recall']), JSON.stringify(st0));
  check('아직 안 한 첫 단계(오늘의 대화문)만 크게 · 저장한 내 문장이 없으면 3단계는 ‘오늘 없음’', (await page.getByTestId('course-open').getAttribute('data-step')) === 'dialogue' && (await page.getByTestId('today-dialogue').count()) === 1 && st0.mine === 'todo' && st0.recall === 'none', JSON.stringify(st0));
  check('다음 단계 미리보기 한 줄', /내 문장 만들기/.test(await page.getByTestId('course-next-preview').innerText()));
  check('진행 n/3', (await page.getByTestId('course-progress').innerText()) === '0/3' || (await page.getByTestId('course-progress').innerText()) === '1/3', await page.getByTestId('course-progress').innerText());
  check('예전 코스(뒤집기·복습·바로 말하기·수다)는 ‘더 해보기’ 안에 접혀 있음', !(await page.getByTestId('course-extra-speak').isVisible()) && (await page.getByTestId('today-review').count()) === 0 && (await page.getByTestId('home-chat').count()) === 0);
  await page.screenshot({ path: `${SHOTS}/speak-01-home-course.png` });
  // 건너뛰기 → 다음 단계 · 취소
  await page.getByTestId('course-skip').tap();
  await waitFor(async () => (await page.getByTestId('course-open').getAttribute('data-step')) === 'mine');
  check('‘오늘은 건너뛰기’ → 대화문은 건너뜀 표시 · 다음 단계(내 문장 만들기)가 열림', (await page.getByTestId('course-step-dialogue').getAttribute('data-status')) === 'skip' && (await page.getByTestId('course-mine').count()) === 1 && (await page.getByTestId('course-mine-open').getAttribute('href')) === '/mine');
  check('건너뛰기 표시는 이 기기에만 (courseDay)', (await meta(page, 'courseDay'))?.marks?.dialogue === 'skip');
  await page.getByTestId('course-step-dialogue').tap();
  await page.getByTestId('course-unskip').tap();
  await waitFor(async () => (await page.getByTestId('course-step-dialogue').getAttribute('data-status')) === 'todo');
  check('단계 칩을 누르면 그 단계를 열어 볼 수 있고, 건너뛰기 취소 가능', (await page.getByTestId('course-step-dialogue').getAttribute('data-status')) === 'todo' && (await page.getByTestId('today-dialogue').count()) === 1);
  await page.getByTestId('course-more-toggle').tap();
  const extras = ['flip', 'review', 'speak', 'chat', 'training'];
  check('➕ 더 해보기: 1분 뒤집기 · 대화문 복습 · 바로 말하기 · 오늘의 수다 · 추가 훈련', (await Promise.all(extras.map((x) => page.getByTestId(`course-extra-${x}`).isVisible()))).every(Boolean) && (await page.getByTestId('course-extra-training').getAttribute('href')) === '/review#extra');
  await page.getByTestId('course-extra-speak').tap();
  await page.getByTestId('course-speak').waitFor();
  check('🎤 바로 말하기: 3라운드 안내 + 시작 버튼 → /speak', /순발력/.test(await page.getByTestId('course-speak').innerText()) && /because·but·so·when/.test(await page.getByTestId('course-speak').innerText()) && (await page.getByTestId('course-speak-open').getAttribute('href')) === '/speak');
  check('더 해보기 항목을 열어도 루틴 카드는 닫힘 (한 번에 하나)', (await page.getByTestId('course-open').count()) === 0);
  await page.screenshot({ path: `${SHOTS}/speak-02-home-speak-step.png` });

  // ── 2. 5단계 암기 화면 → 바로 말하기 ──
  await page.goto(`${BASE}/?step=dialogue`);
  await page.getByTestId('today-memorize').tap();
  await page.waitForURL(/\/dialogues\/([^/]+)\/memorize$/);
  const dlgId = decodeURIComponent(page.url().match(/\/dialogues\/([^/]+)\/memorize$/)[1]);
  await page.getByTestId('speak-open').waitFor();
  check('5단계 암기 화면에 ‘🎤 이 대화문 표현으로 바로 말하기’', (await page.getByTestId('speak-open').getAttribute('href')) === `/speak?dialogue=${encodeURIComponent(dlgId)}`);
  await page.getByTestId('speak-open').tap();
  await page.getByTestId('speak-intro').waitFor();
  const n = Number(await page.getByTestId('speak-count').innerText());
  check('그 대화문 표현으로 말하기 카드 (1~6장)', n >= 1 && n <= 6, `${n}장`);
  await page.screenshot({ path: `${SHOTS}/speak-03-intro.png` });

  // ── 3. ① 순발력 ──
  await page.getByTestId('speak-start').tap();
  let card = page.locator('[data-testid="speak-card"][data-round="recall"]');
  await card.waitFor();
  const t0 = Date.now();
  check('⏱ 목표는 “5초 안에 말해 보기”', /5초 안에 말해 보기/.test(await page.getByTestId('speak-goal').innerText()));
  const cushions = await page.getByTestId('speak-cushion').allInnerTexts();
  check('쿠션어 칩 5개 (영어 + 뜻)', cushions.length === 5 && /Hmm, let me think/.test(cushions[0]) && /음, 잠깐만/.test(cushions[0]), cushions.join(' | ').replace(/\n/g, ' '));
  await page.getByTestId('speak-cushion').first().tap();
  check('① 한국어 문장 + 생각 시간 막대 + 정답은 아직 숨김', (await page.getByTestId('speak-prompt').innerText()).length > 0 && (await page.getByTestId('speak-timer').count()) === 1 && (await page.getByTestId('speak-answer').count()) === 0);
  // 🎙 (가짜 음성 인식)
  if (await page.getByTestId('speak-hint').count()) await page.getByTestId('speak-hint').tap();
  const chunk1 = await card.locator('.en').first().innerText();
  await page.evaluate((t) => (window.__say = `well I think ${t} sometimes`), chunk1);
  await page.getByTestId('speak-mic').tap();
  await page.getByTestId('speak-used').waitFor();
  check('🎙 말하기 → 내가 한 말 글자로 + 표현을 썼으면 ✓', (await page.getByTestId('speak-transcript').innerText()).includes(chunk1) && (await page.getByTestId('speak-used').innerText()).includes('✓'), chunk1);
  await page.evaluate(() => (window.__say = 'I have no idea'));
  await page.getByTestId('speak-mic').tap();
  await waitFor(async () => (await page.getByTestId('speak-transcript').innerText()).includes('no idea'));
  check('표현을 안 쓰면 ✓ 없음', !(await page.getByTestId('speak-used').innerText()).includes('✓'));
  await page.waitForTimeout(Math.max(0, 5600 - (Date.now() - t0)));
  check('5초가 지나도 정답은 아직 안 뜸 · 쿠션어로 버티라는 안내 · 정답 보기 버튼', (await page.getByTestId('speak-answer').count()) === 0 && /정답이 열려요/.test(await page.getByTestId('speak-goal').innerText()) && (await page.getByTestId('speak-reveal').innerText()).includes('정답 보기'));
  await page.waitForTimeout(Math.max(0, 10400 - (Date.now() - t0)));
  check('10초가 되면 정답 자동 공개', (await page.getByTestId('speak-revealed').count()) === 1 && (await page.getByTestId('speak-reveal').count()) === 0, `${Date.now() - t0}ms`);
  check('정답 공개: 영어 문장 + 표현 강조 + 🔊 듣기', (await page.getByTestId('speak-answer').innerText()).length > 0 && (await page.getByTestId('speak-chunk').count()) <= 1 && (await page.getByTestId('speak-tts').count()) === 1);
  await page.getByTestId('speak-tts').tap();
  await page.screenshot({ path: `${SHOTS}/speak-04-recall-revealed.png` });
  const grades = ['fast', 'slow', 'fail'];
  const keys = [];
  for (let i = 0; i < n; i++) {
    card = page.locator('[data-testid="speak-card"][data-round="recall"]');
    await card.waitFor();
    if (await page.getByTestId('speak-reveal').count()) await page.getByTestId('speak-reveal').tap();
    await page.getByTestId(`speak-grade-${grades[i % 3]}`).tap();
    await waitFor(async () => Object.keys((await meta(page, 'speakStats'))?.items ?? {}).length === i + 1);
  }
  const stats = Object.values((await meta(page, 'speakStats'))?.items ?? {});
  const byGrade = (g) => stats.filter((s) => s[g] === 1);
  const gap = (s) => Math.round((Date.parse(s.nextAt) - Date.now()) / DAY);
  check('평가가 표현별 말하기 기록으로 저장 (speakStats)', stats.length === n, `${stats.length}/${n}`);
  check('바로 나옴 → 1칸 · 1일 뒤 / 버벅임·못 함 → 0칸 · 내일 다시', byGrade('fast').every((s) => s.level === 1 && gap(s) === 1) && [...byGrade('slow'), ...byGrade('fail')].every((s) => s.level === 0 && gap(s) === 1));

  // ── 4. ② 바꿔 말하기 ──
  const twist = page.locator('[data-testid="speak-card"][data-round="twist"]');
  const hasTwist = await twist.waitFor({ timeout: 3000 }).then(
    () => true,
    () => false,
  );
  const MK = ['because', 'but', 'so', 'when', 'mine'];
  check('② 바꿔 말하기: 같은 표현 + 미션 배지 딱 1개', hasTwist && MK.includes(await page.getByTestId('speak-mission').getAttribute('data-kind')) && (await page.getByTestId('speak-mission').count()) === 1 && /^🎯 (because 붙여서 \(이유|but 붙여서 \(반전|so 붙여서 \(결과|when 붙여서 \(상황|내 얘기로 이어 말하기 \(한 문장 더)/.test(await page.getByTestId('speak-mission').innerText()) && !/과거형|부정문|의문문/.test(await twist.innerText()));
  check('상황극 태그·힌트 예문·긴 안내 없음', (await page.locator('[data-testid="speak-situation"], [data-testid="speak-example-toggle"]').count()) === 0 && !/오늘의 일기처럼/.test(await twist.innerText()));
  let twists = 0;
  const twistKinds = [];
  while (await twist.count()) {
    twistKinds.push(await page.getByTestId('speak-mission').getAttribute('data-kind'));
    if (twists === 0) {
      await page.screenshot({ path: `${SHOTS}/speak-05-twist.png` });
      const before = twistKinds[0];
      await page.getByTestId('speak-mission-next').tap();
      check('↻ 다른 미션', MK.includes(await page.getByTestId('speak-mission').getAttribute('data-kind')) && (await page.getByTestId('speak-mission').getAttribute('data-kind')) !== before);
    }
    await page.getByTestId('speak-next').tap();
    twists++;
    await page.waitForTimeout(80);
  }
  check('바꿔 말하기 최대 3개 · 표현마다 다른 미션', twists >= 1 && twists <= 3 && new Set(twistKinds).size === twistKinds.length, `${twists}개 ${twistKinds.join(', ')}`);

  // ── 5. ③ 내 얘기로 대답 ──
  const mine = page.locator('[data-testid="speak-card"][data-round="mine"]');
  await mine.waitFor();
  check('③ 영어 질문 + 오늘 표현 칩(1~2개) + 🔊', /\?$|\.$/.test((await page.getByTestId('speak-question').innerText()).trim()) && (await page.getByTestId('speak-use-chip').count()) >= 1 && (await page.getByTestId('speak-use-chip').count()) <= 2 && (await mine.getByTestId('speak-tts').count()) === 1);
  await page.getByTestId('speak-frame-toggle').tap();
  check('막히면 답변 틀 (… 자리를 채우는 틀 · 같은 표현 반복 없음)', /because/.test(await page.getByTestId('speak-frame').innerText()) && !/And then, I/.test(await page.getByTestId('speak-frame').innerText()));
  const chips = await page.getByTestId('speak-use-chip').locator('.en').allInnerTexts();
  await page.evaluate((c) => (window.__say = `yesterday ${c.join(' and then ')} because I was tired`), chips);
  await page.getByTestId('speak-mic').tap();
  await waitFor(async () => (await page.getByTestId('speak-used').count()) === 1);
  check('🎙 대답에 쓴 표현마다 ✓', ((await page.getByTestId('speak-used').innerText()).match(/✓/g) ?? []).length === chips.length, chips.join(', '));
  await page.screenshot({ path: `${SHOTS}/speak-06-mine.png` });
  let mines = 0;
  while (await mine.count()) {
    await page.getByTestId('speak-next').tap();
    mines++;
    await page.waitForTimeout(80);
  }
  await page.getByTestId('speak-done').waitFor();
  const sum = await page.getByTestId('speak-summary').innerText();
  const counts = (sum.match(/\d+/g) ?? []).map(Number);
  check('끝: 바로 나옴·버벅임·못 함 요약 = 평가 수', counts.reduce((a, b) => a + b, 0) === n && counts[0] === byGrade('fast').length, sum);
  await page.screenshot({ path: `${SHOTS}/speak-07-done.png` });
  const logs = await studyLogs(page);
  check('학습 기록 1번 (speaking)', logs.filter((l) => l.activity === 'speaking').length === 1);
  check('오늘의 코스: 바로 말하기 완료', (await meta(page, 'courseDay'))?.marks?.speak === 'done');
  await page.getByTestId('speak-home').tap();
  await page.getByTestId('course').waitFor();
  check('홈으로 돌아와도 루틴은 3단계 그대로 (바로 말하기는 더 해보기 안)', Object.keys(await course(page)).join(',') === 'dialogue,mine,recall');

  // ── 6. 다음 날: 기한이 된 표현이 먼저 다시 나옴 ──
  const box = await meta(page, 'speakStats');
  const failed = Object.values(box.items).find((s) => s.fail === 1) ?? Object.values(box.items)[0];
  box.items[failed.id] = { ...failed, nextAt: new Date(Date.now() - DAY).toISOString() };
  await putMeta(page, 'speakStats', box);
  await page.goto(`${BASE}/speak`);
  await page.getByTestId('speak-intro').waitFor();
  check('다시 말할 때가 된 표현 안내', /다시 말할 때가 된 표현 1/.test(await page.getByTestId('speak-intro').innerText()));
  await page.getByTestId('speak-start').tap();
  await page.locator('[data-testid="speak-card"][data-round="recall"]').waitFor();
  check('기한이 된 표현이 첫 카드 (‘다시 말할 때’)', /다시 말할 때/.test(await page.locator('[data-testid="speak-card"]').innerText()));

  // ── 7. 음성 인식이 없는 브라우저: 소리 내어 말하고 스스로 평가 ──
  const ctx2 = await browser.newContext({ ...devices['iPad (gen 7)'] });
  await ctx2.addInitScript(NO_RECOGNITION);
  const p2 = await ctx2.newPage();
  await p2.goto(`${BASE}/speak`);
  await p2.getByTestId('speak-intro').waitFor();
  check('음성 인식 미지원: 안내 + 🎙 버튼 없이도 그대로 진행', /지원하지 않아요/.test(await p2.getByTestId('speak-intro').innerText()));
  await p2.getByTestId('speak-start').tap();
  await p2.getByTestId('speak-reveal').waitFor();
  check('🎙 버튼 없음 · 정답 보기 · 평가는 그대로', (await p2.getByTestId('speak-mic').count()) === 0);
  await p2.getByTestId('speak-reveal').tap();
  check('평가 버튼 3개', (await p2.locator('[data-testid^="speak-grade-"]').count()) === 3);
  await ctx2.close();

  // ── 8. ＋ 빠른 표현 추가 (어느 화면에서나) ──
  await page.goto(`${BASE}/dialogues`);
  await page.getByTestId('quick-add').tap();
  await page.getByTestId('quick-add-dialog').waitFor();
  check('상단 ＋ 빠른 기록 → 처음엔 ‘영어로 뭐라 하지?’ 탭', (await page.getByTestId('memo-tab').count()) === 1);
  await page.getByTestId('quick-tab-direct').tap();
  check('✏️ 직접 입력 탭 → 영어·뜻 두 칸', (await page.getByTestId('quick-add-en').count()) === 1 && (await page.getByTestId('quick-add-ko').count()) === 1);
  await page.getByTestId('quick-add-en').fill("I'm running a bit behind today.");
  await page.getByTestId('quick-add-ko').fill('오늘 좀 늦어지고 있어 (약속에 늦을 때)');
  await page.getByTestId('quick-add-save').tap();
  await page.getByTestId('quick-add-dialog').waitFor({ state: 'detached' });
  const mineNow = Object.values((await meta(page, 'myChunks'))?.items ?? {}).filter((c) => !c.removedAt);
  check('완성형 문장도 내 청크 리스트에 저장', mineNow.some((c) => c.en === "I'm running a bit behind today." && c.ko === '오늘 좀 늦어지고 있어 (약속에 늦을 때)'));
  await page.getByTestId('quick-add').tap();
  check('마지막으로 쓴 탭(직접 입력)으로 열림', (await page.getByTestId('direct-tab').count()) === 1);
  await page.getByTestId('quick-add-en').fill("  i'm running a bit BEHIND today  ");
  await page.getByTestId('quick-add-save').tap();
  await page.getByTestId('quick-add-msg').waitFor();
  check('한국어 뜻이 비면 저장 안 함 · 뜻을 적어 달라고 알림', /한국어 뜻을 적어/.test(await page.getByTestId('quick-add-msg').innerText()));
  await page.getByTestId('quick-add-ko').fill('늦어');
  await page.getByTestId('quick-add-save').tap();
  await page.getByTestId('quick-add-msg').waitFor();
  check('같은 표현(대소문자·공백·끝 마침표 무시) → 이미 있다고 알림 · 저장 안 함', /이미 내 문장에 있어요/.test(await page.getByTestId('quick-add-msg').innerText()) && Object.values((await meta(page, 'myChunks')).items).filter((c) => !c.removedAt).length === mineNow.length);
  const bmBox = (await meta(page, 'reviewBookmarks')) ?? { version: 1, items: {} };
  const at = new Date().toISOString();
  bmBox.items['bm|call it a day'] = { id: 'bm|call it a day', text: 'Call it a day', meaningKo: '', contextEn: "Let's call it a day.", contextKo: '오늘은 여기까지 하자.', removedAt: null, createdAt: at, updatedAt: at };
  await putMeta(page, 'reviewBookmarks', bmBox);
  await page.reload();
  await page.getByTestId('quick-add').tap();
  await page.getByTestId('quick-add-en').fill('call it a day.');
  await page.getByTestId('quick-add-ko').fill('그만하자');
  await page.getByTestId('quick-add-save').tap();
  await page.getByTestId('quick-add-msg').waitFor();
  check('북마크에 있는 표현 → 이미 북마크에 있다고 알림', /이미 북마크에 있어요/.test(await page.getByTestId('quick-add-msg').innerText()));
  await page.screenshot({ path: `${SHOTS}/speak-08-quick-add.png` });
  await page.getByTestId('quick-add-cancel').tap();

  check('AI 요청 0회', aiCalls.length === 0, aiCalls.join(', '));
  await ctx.close();
} catch (e) {
  check('예외 없이 끝남', false, String(e?.stack ?? e));
} finally {
  await browser.close();
  server.kill();
}
check('콘솔·페이지 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 통과`);
process.exit(failed.length ? 1 : 0);
