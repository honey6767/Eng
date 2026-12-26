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

  // ── 1. 홈 = 오늘의 코스 (샘플 데이터) ──
  await page.goto(`${BASE}/`);
  await page.getByTestId('course').waitFor();
  await waitFor(async () => (await page.getByTestId('course-open').count()) === 1);
  const st0 = await course(page);
  check('홈: 오늘의 코스 5단계 순서 = 뒤집기 → 복습 → 대화문 → 바로 말하기 → 수다', JSON.stringify(Object.keys(st0)) === JSON.stringify(['flip', 'review', 'dialogue', 'speak', 'chat']), JSON.stringify(st0));
  const firstTodo = Object.entries(st0).find(([, v]) => v === 'todo')?.[0];
  check('한 번에 한 단계만 크게: 아직 안 한 첫 단계가 열림 (할 것이 없는 단계는 ‘오늘 없음’)', (await page.getByTestId('course-open').count()) === 1 && (await page.getByTestId('course-open').getAttribute('data-step')) === firstTodo && st0.flip === 'none' && firstTodo === 'review', JSON.stringify(st0));
  check('다른 단계 카드는 한꺼번에 안 보임 (복습만 · 대화문·수다 카드 없음)', (await page.getByTestId('today-review').count()) === 1 && (await page.getByTestId('today-dialogue').count()) === 0 && (await page.getByTestId('home-chat').count()) === 0);
  check('다음 단계 미리보기 한 줄', /오늘의 대화문 → .*바로 말하기 → .*오늘의 수다/.test(await page.getByTestId('course-next-preview').innerText()));
  check('진행 n/5', (await page.getByTestId('course-progress').innerText()) === '1/5');
  await page.screenshot({ path: `${SHOTS}/speak-01-home-course.png` });
  // 건너뛰기 → 다음 단계 · 취소
  await page.getByTestId('course-skip').tap();
  await waitFor(async () => (await page.getByTestId('course-open').getAttribute('data-step')) === 'dialogue');
  check('‘오늘은 건너뛰기’ → 복습은 건너뜀 표시 · 다음 단계(오늘의 대화문)가 열림', (await page.getByTestId('course-step-review').getAttribute('data-status')) === 'skip' && (await page.getByTestId('today-dialogue').count()) === 1);
  check('건너뛰기 표시는 이 기기에만 (courseDay)', (await meta(page, 'courseDay'))?.marks?.review === 'skip');
  await page.getByTestId('course-step-review').tap();
  await page.getByTestId('course-unskip').tap();
  await waitFor(async () => (await page.getByTestId('course-step-review').getAttribute('data-status')) === 'todo');
  check('단계 칩을 누르면 그 단계를 열어 볼 수 있고, 건너뛰기 취소 가능', (await page.getByTestId('course-step-review').getAttribute('data-status')) === 'todo' && (await page.getByTestId('today-review').count()) === 1);
  await page.getByTestId('course-step-speak').tap();
  await page.getByTestId('course-speak').waitFor();
  check('🎤 바로 말하기 단계: 3라운드 안내 + 시작 버튼 → /speak', /순발력/.test(await page.getByTestId('course-speak').innerText()) && (await page.getByTestId('course-speak-open').getAttribute('href')) === '/speak');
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
  await page.waitForTimeout(6300);
  check('6초가 지나면 ‘시간 끝 — 정답 보기’', /시간 끝/.test(await page.getByTestId('speak-reveal').innerText()));
  await page.getByTestId('speak-reveal').tap();
  await page.getByTestId('speak-revealed').waitFor();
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
  check('② 바꿔 말하기: 같은 표현 + 🎯 미션(과거형·의문문·because·부정문)', hasTwist && ['past', 'question', 'because', 'negative'].includes(await page.getByTestId('speak-mission').getAttribute('data-kind')));
  let twists = 0;
  while (await twist.count()) {
    if (await page.getByTestId('speak-reveal').count()) await page.getByTestId('speak-reveal').tap();
    if (twists === 0) {
      check('말한 뒤 ‘예시 보기’ → 패턴 예시 + 안내', (await page.getByTestId('speak-pattern').count()) >= 1 && /패턴 예시/.test(await twist.innerText()));
      await page.screenshot({ path: `${SHOTS}/speak-05-twist.png` });
    }
    await page.getByTestId('speak-next').tap();
    twists++;
    await page.waitForTimeout(80);
  }
  check('바꿔 말하기 최대 3개', twists >= 1 && twists <= 3, `${twists}개`);

  // ── 5. ③ 내 얘기로 대답 ──
  const mine = page.locator('[data-testid="speak-card"][data-round="mine"]');
  await mine.waitFor();
  check('③ 영어 질문 + 오늘 표현 칩(1~2개) + 🔊', /\?$|\.$/.test((await page.getByTestId('speak-question').innerText()).trim()) && (await page.getByTestId('speak-use-chip').count()) >= 1 && (await page.getByTestId('speak-use-chip').count()) <= 2 && (await mine.getByTestId('speak-tts').count()) === 1);
  await page.getByTestId('speak-frame-toggle').tap();
  check('막히면 답변 틀 (… 자리를 채우는 틀)', /because/.test(await page.getByTestId('speak-frame').innerText()));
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
  await waitFor(async () => (await course(page)).speak === 'done');
  check('홈: 🎤 바로 말하기 ✓ 완료', (await course(page)).speak === 'done' && (await page.getByTestId('course-progress').innerText()) === '2/5');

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
