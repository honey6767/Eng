/**
 * 오늘의 수다 핵심 루틴 E2E (아이패드 화면) — 가짜 YouTube·가짜 Gemini, 외부 호출 없음
 * 홈 카드 → 오늘의 주제 5개(AI 없음 · 🔄 다른 주제) → 3턴 대화(규칙·배지 없음) → 원어민 버전 다듬기(AI 1회)
 * → ➕ 5단계 암기하기 → 외우기 › 수다 대화문 탭에 누적 → 복습 탭 '추가 훈련' 접힘
 * → AI 한도일 때: 대화는 앱 기본 대답, 다듬기는 지어내지 않고 이유만
 * 사용법: npm run build && node scripts/e2e-chat.mjs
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
const PORT = 4232;
const BASE = `http://localhost:${PORT}`;

function startServer() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], {
    stdio: 'pipe',
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ACCESS_CODE')), YOUTUBE_API_KEY: '', YOUTUBE_API_MOCK: '1', AI_GEMINI_MOCK: '1', GEMINI_API_KEY: '', YOUTUBE_QUOTA_FILE: join(tmpdir(), `mes-e2e-chat-quota-${process.pid}.json`) },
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

const listDialogues = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const r = db.transaction('dialogues').objectStore('dialogues').getAll();
          r.onsuccess = () => (db.close(), resolve(r.result));
        };
      }),
  );

async function say(page, text, n) {
  await page.getByTestId('chat-input').fill(text);
  await page.getByTestId('chat-send').tap();
  await page.waitForFunction((k) => document.querySelectorAll('[data-testid="chat-msg"][data-role="me"]').length === k, n, { timeout: 15000 });
  await page.waitForFunction((k) => document.querySelectorAll('[data-testid="chat-msg"][data-role="friend"]').length === k + 1, n, { timeout: 15000 });
}

const server = await startServer();
const browser = await chromium.launch();
const errors = [];
const aiTasks = [];
try {
  const ctx = await browser.newContext({ ...devices['iPad (gen 7)'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));
  page.on('request', (r) => {
    if (r.url().includes('/api/ai/extract') && r.method() === 'POST') aiTasks.push(JSON.parse(r.postData() || '{}').task);
  });

  // ── 홈 ──
  await page.goto(`${BASE}/`);
  await page.getByTestId('course').waitFor();
  await page.getByTestId('course-more-toggle').tap();
  await page.getByTestId('course-extra-chat').tap();
  await page.getByTestId('home-chat').waitFor();
  check('홈 › ➕ 더 해보기 › 💬 오늘의 수다 → 대화문 만들기', (await page.getByTestId('course-extra-open').getAttribute('data-step')) === 'chat' && (await page.getByTestId('home-chat').innerText()).includes('오늘의 수다 → 대화문 만들기'));
  await page.screenshot({ path: `${SHOTS}/chat-01-home.png` });
  await page.getByTestId('home-chat-open').tap();
  await page.getByTestId('chat-topics').waitFor();

  // ── 오늘의 주제 ──
  const ids = async () => page.getByTestId('chat-topic').evaluateAll((els) => els.map((e) => e.getAttribute('data-id')));
  const t0 = await ids();
  check('오늘의 주제 5개 · AI 요청 없음', t0.length === 5 && aiTasks.length === 0, t0.join(','));
  check('AI 사용 안내: 대화 3회 + 다듬기 1회', (await page.getByTestId('chat-usage').innerText()).includes('대화 3회 + 다듬기 1회'));
  check('🎲 자동 선택 · 🔄 다른 주제 버튼', (await page.getByTestId('chat-topic-random').count()) === 1 && (await page.getByTestId('chat-topic-reroll').count()) === 1);
  await page.getByTestId('chat-topic-reroll').tap();
  const t1 = await ids();
  check('🔄 다른 주제: 겹치지 않는 새 5개 (AI 요청 없음)', t1.length === 5 && t1.every((x) => !t0.includes(x)) && aiTasks.length === 0, t1.join(','));
  await page.reload();
  await page.getByTestId('chat-topics').waitFor();
  check('같은 날 다시 열면 같은 주제 5개', JSON.stringify(await ids()) === JSON.stringify(t0));
  await page.screenshot({ path: `${SHOTS}/chat-02-topics.png` });

  // ── 3턴 대화 ──
  const topicText = await page.getByTestId('chat-topic').first().innerText();
  await page.getByTestId('chat-topic').first().tap();
  await page.getByTestId('chat-room').waitFor();
  check('주제를 고르면 대화 시작 · 친구가 주제 질문으로 먼저 (앱 기본 대사)', (await page.getByTestId('chat-topic-title').innerText()).includes(topicText.split('\n')[0]) && (await page.locator('[data-testid="chat-msg"][data-role="friend"]').first().getAttribute('data-local')) === '1' && aiTasks.length === 0);
  check('표현 배지·미션 없음', (await page.getByTestId('chat-badge').count()) === 0 && (await page.getByTestId('chat-badges').count()) === 0);
  const todayChunks = await page.getByTestId('chat-today-chunk').allInnerTexts();
  check('📌 오늘 꼭 써먹을 청크 1~2개 + 🎭 한 줄 상황극 태그 (위에 고정)', todayChunks.length >= 1 && todayChunks.length <= 2 && /🎭 .+듯이/.test(await page.getByTestId('chat-situation').innerText()) && (await page.getByTestId('chat-today').evaluate((el) => getComputedStyle(el).position)) === 'sticky', todayChunks.join(' | ').replace(/\n/g, ' '));
  const sit1 = await page.getByTestId('chat-situation').innerText();
  await page.getByTestId('chat-situation-next').tap();
  check('🎭 ↻ 다른 상황극', (await page.getByTestId('chat-situation').innerText()) !== sit1);
  const firstChunk = await page.getByTestId('chat-today-chunk').first().locator('.en').innerText();
  await page.getByTestId('chat-input').fill('Honestly,');
  await page.getByTestId('chat-today-chunk').first().tap();
  check('청크 배지를 누르면 입력칸에 바로 끼워짐', (await page.getByTestId('chat-input').inputValue()) === `Honestly, ${firstChunk}`, await page.getByTestId('chat-input').inputValue());
  check('아직 안 썼으면 ✓ 없음', (await page.getByTestId('chat-today-chunk').first().getAttribute('data-used')) === '0');
  check('입력칸 맞춤법 검사 꺼짐', (await page.getByTestId('chat-input').evaluate((el) => el.spellcheck)) === false);
  await say(page, 'I think I go to pilates after work maybe.', 1);
  await say(page, '음 7시쯤? I am so tired today though.', 2);
  check('친구 대답 (AI) · 첨삭·별점 없음', (await page.locator('[data-testid="chat-msg"][data-role="friend"][data-local="0"]').count()) === 2 && (await page.getByTestId('chat-feedback').count()) === 0 && (await page.getByTestId('chat-turn').innerText()).includes('3/3'));
  await page.screenshot({ path: `${SHOTS}/chat-03-talk.png` });
  await say(page, `Maybe I will just chill at home and ${firstChunk.replace(/[.!?]+$/, '')}.`, 3);
  check('보낸 말에 청크를 쓰면 배지에 ✓', (await page.getByTestId('chat-today-chunk').first().getAttribute('data-used')) === '1');
  check('대화 3회 = AI 요청 3회 (가벼운 모델)', aiTasks.filter((t) => t === 'chat').length === 3, aiTasks.join(','));

  // ── 원어민 버전 ──
  await page.getByTestId('chat-polished').waitFor({ timeout: 20000 });
  const lines = await page.getByTestId('chat-polished-lines').locator('li').count();
  check('대화가 끝나면 원어민 버전으로 자동 다듬기 (AI 1회)', aiTasks.filter((t) => t === 'chatdlg').length === 1 && lines >= 4, `${lines}줄`);
  const pol = await page.getByTestId('chat-polished').innerText();
  check('A/B 대화 + 한국어 해석 + 핵심 Chunk', pol.includes('[가짜] 수다 대화문') && pol.includes('솔직히') && (await page.getByTestId('chat-polished-chunks').locator('li').count()) >= 1 && (await page.getByTestId('chat-polished-lines').locator('.bg-key').count()) >= 1);
  check('내가 한 말이 B 줄에 살아 있음', pol.includes('I think I go to pilates after work maybe.'));
  check('➕ 이 대화문으로 5단계 암기하기 버튼 (크게)', (await page.getByTestId('chat-save').innerText()).includes('이 대화문으로 5단계 암기하기'));
  await page.screenshot({ path: `${SHOTS}/chat-04-polished.png`, fullPage: true });
  check('저장 전에는 외우기에 대화문이 없음', (await listDialogues(page)).filter((d) => d.origin === 'chat').length === 0);
  await page.reload();
  await page.getByTestId('chat-polished').waitFor({ timeout: 5000 });
  check('새로고침해도 다듬은 결과 그대로 (AI 다시 안 부름)', aiTasks.filter((t) => t === 'chatdlg').length === 1);

  // ── 5단계 암기로 ──
  await page.getByTestId('chat-save').tap();
  await page.waitForURL(/\/dialogues\/dlg-chat-.+\/memorize/, { timeout: 10000 });
  await page.getByTestId('memorize-page').waitFor();
  const saved = (await listDialogues(page)).filter((d) => d.origin === 'chat');
  check('누르면 바로 5단계 암기 화면 · 외우기에 저장 (빈칸 자료 · Chunk)', saved.length === 1 && !!saved[0].blankPlan && saved[0].chunkUsages.length >= 1 && saved[0].kind === 'combined', saved[0]?.id);
  await page.getByTestId('step-2').tap();
  await page.waitForTimeout(300);
  check('2단계: 핵심 Chunk 빈칸', (await page.getByTestId('blank').count()) > 0, `${await page.getByTestId('blank').count()}개`);
  await page.screenshot({ path: `${SHOTS}/chat-05-memorize.png` });

  await page.goto(`${BASE}/dialogues`);
  await page.getByTestId('tab-chat').waitFor();
  check('외우기: 수다 대화문 탭이 먼저 열림 · 1개 · ‘수다’ 배지', (await page.getByTestId('tab-chat').getAttribute('aria-selected')) === 'true' && (await page.locator('[data-testid="dialogue-row"][data-origin="chat"]').count()) === 1 && (await page.getByTestId('dialogue-row').first().innerText()).includes('수다'));
  await page.getByTestId('tab-original').tap();
  check('Day 대화문 탭에는 섞이지 않음', (await page.locator('[data-testid="dialogue-row"][data-origin="chat"]').count()) === 0);
  await page.screenshot({ path: `${SHOTS}/chat-06-dialogues.png` });

  await page.goto(`${BASE}/chat`);
  await page.getByTestId('chat-topics').waitFor();
  check('저장한 뒤 수다 화면: 새 주제 고르기 · 오늘 만든 대화문 1개 · 한 주제 ✓', (await page.getByTestId('chat-saved-today').innerText()).includes('1개') && (await page.getByText('✓ 오늘 함').count()) === 1);
  await page.goto(`${BASE}/?step=chat`);
  await page.getByTestId('home-chat-done').waitFor();
  check('홈 더 해보기 › 오늘의 수다: 수다 대화문을 저장하면 ✓ 표시', (await page.getByTestId('course-extra-open').getAttribute('data-step')) === 'chat' && (await page.getByTestId('home-chat-done').count()) === 1);
  check('홈: ✓ 오늘 대화문 1개', (await page.getByTestId('home-chat-done').innerText()).includes('1개') && (await page.getByTestId('home-chat-open').innerText()).includes('한 번 더'));

  // ── 복습 탭: 추가 훈련 접힘 ──
  await page.goto(`${BASE}/review`);
  await page.getByTestId('extra-training').waitFor();
  check('복습 탭: 복습 게임·실전 영작은 ‘추가 훈련’ 안에 접혀 있음', !(await page.getByTestId('review-game-start').isVisible()) && !(await page.getByTestId('extra-training').evaluate((el) => el.open)));
  await page.getByTestId('extra-training-toggle').tap();
  check('추가 훈련을 펼치면 복습 게임 그대로', await page.getByTestId('review-game-start').isVisible());
  await page.screenshot({ path: `${SHOTS}/chat-07-review.png` });

  // ── AI 한도: 대화는 앱 기본 대답 · 다듬기는 지어내지 않음 ──
  await page.goto(`${BASE}/chat`);
  await page.getByTestId('chat-topic-random').tap();
  await page.getByTestId('chat-room').waitFor();
  await say(page, '[한도] I had a long day.', 1);
  check('AI 한도: 안내 + 앱 기본 대답으로 이어 감', (await page.getByTestId('chat-ai-note').innerText()).includes('AI 없이 이어 가요') && (await page.locator('[data-testid="chat-msg"][data-role="friend"]').last().getAttribute('data-local')) === '1');
  const before = aiTasks.filter((t) => t === 'chat').length;
  await say(page, 'Then I watched a movie.', 2);
  await say(page, 'It was fun.', 3);
  check('한도 뒤에는 이번 수다를 AI 없이 (요청 안 보냄)', aiTasks.filter((t) => t === 'chat').length === before);
  await page.getByTestId('chat-polish-error').waitFor({ timeout: 15000 });
  check('다듬기 실패: 이유 + 다시 다듬기 · 대화문을 지어내지 않음', (await page.getByTestId('chat-polish-error').innerText()).includes('지어내지 않았어요') && (await page.getByTestId('chat-polish-retry').count()) === 1 && (await page.getByTestId('chat-save').count()) === 0 && (await listDialogues(page)).filter((d) => d.origin === 'chat').length === 1);
  await page.screenshot({ path: `${SHOTS}/chat-08-limit.png` });
  await ctx.close();
} catch (e) {
  check('예외 없이 끝남', false, String(e?.stack ?? e));
} finally {
  await browser.close();
  server.kill();
}
check('콘솔 오류 없음', errors.length === 0, errors.join(' | '));
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} 통과`);
process.exit(bad.length ? 1 : 0);
