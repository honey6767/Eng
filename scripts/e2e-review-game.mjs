/**
 * 오늘의 복습 게임 E2E (아이패드 화면) — 가짜 YouTube·가짜 Gemini, 외부 호출 없음
 * 암기 화면 ✗ 표시로 보관함 채우기 → 복습 탭 [오늘의 복습 게임 시작] → R1 대화문(빈칸 70%) → R2 한국어 상황 5초 → R3 3연타 + AI 채점
 * → R4 보스전 → 결과(숙련도·다음 복습일) · AI 요청은 가벼운 모델 몫으로 3회 · 같은 날 다시 시작해도 재료 요청 없음
 * → 가벼운 모델 한도 초과 시 AI 없이 진행 (영상 분석 몫은 그대로)
 * 사용법: npm run build && node scripts/e2e-review-game.mjs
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
const PORT = 4231;
const BASE = `http://localhost:${PORT}`;

function startServer() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], {
    stdio: 'pipe',
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ACCESS_CODE')), YOUTUBE_API_KEY: '', YOUTUBE_API_MOCK: '1', AI_GEMINI_MOCK: '1', GEMINI_API_KEY: '', YOUTUBE_QUOTA_FILE: join(tmpdir(), `mes-e2e-game-quota-${process.pid}.json`) },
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

const NOW = new Date().toISOString();
const AGO = new Date(Date.now() - 3 * 86400000).toISOString();
const dialogue = (tag = '') => ({
  id: 'dlg1', kind: 'combined', videoId: null, sourceVideoIds: ['v1'], orderInVideo: 1, title: 'Day 11 · 커피가 필요해', situation: '피곤한 동료와의 대화', expressionIds: [], generatedBy: 'ai', isFavorite: false, sourceDays: [11],
  createdAt: NOW, updatedAt: NOW,
  lines: [
    { id: 'l1', order: 1, speaker: 'A', korean: '지금 커피 한 잔이 정말 필요해.', segments: [{ kind: 'connector', text: 'I' }, { kind: 'key', text: 'could really use', learningItemId: 'li1' }, { kind: 'connector', text: `a cup of coffee right now.${tag}` }] },
    { id: 'l2', order: 2, speaker: 'B', korean: '우리 커피 다 떨어졌어.', segments: [{ kind: 'connector', text: 'We' }, { kind: 'key', text: 'ran out of', learningItemId: 'li2' }, { kind: 'connector', text: 'coffee this morning.' }] },
    { id: 'l3', order: 3, speaker: 'A', korean: '그럼 나가서 좀 사 오자.', segments: [{ kind: 'connector', text: "Then let's" }, { kind: 'key', text: 'go grab', learningItemId: 'li3' }, { kind: 'connector', text: 'some.' }] },
  ],
  chunkUsages: [
    { learningItemId: 'li1', kind: 'core', expressionId: 'e1', text: 'could use', usedAs: 'could really use', dayNumber: 11, videoId: 'v1', meaningInContext: '~이 필요하다', nuance: '', whyUsed: '', example: { en: 'I could use some help.', ko: '도움이 필요해.' } },
    { learningItemId: 'li2', kind: 'core', expressionId: 'e2', text: 'run out of', usedAs: 'ran out of', dayNumber: 11, videoId: 'v1', meaningInContext: '~이 다 떨어지다', nuance: '', whyUsed: '', example: { en: 'We ran out of milk.', ko: '우유가 떨어졌어.' } },
    { learningItemId: 'li3', kind: 'core', expressionId: 'e3', text: 'go grab', usedAs: 'go grab', dayNumber: 11, videoId: 'v1', meaningInContext: '가서 ~을 사 오다', nuance: '', whyUsed: '', example: { en: "Let's go grab lunch.", ko: '점심 먹으러 가자.' } },
  ],
});

const seed = (page, tag, D0 = dialogue(tag)) =>
  page.evaluate(
    ({ D, NOW, AGO }) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['dialogues', 'dialogueProgress'], 'readwrite');
          tx.objectStore('dialogues').add(D);
          // 3일 전에 5단계 암기 완료 → 첫 복습(1일 뒤)이 오늘 차례
          tx.objectStore('dialogueProgress').put({ id: 'dlg1', dialogueId: 'dlg1', currentStep: 5, highestCompletedStep: 5, stepResults: [], memorized: true, memorizedAt: AGO, blankMastery: {}, updatedAt: AGO });
          tx.oncomplete = () => (db.close(), resolve(true));
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      }),
    { D: D0, NOW, AGO },
  );

const readMeta = (page, key) =>
  page.evaluate(
    (key) =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const r = db.transaction('appMeta').objectStore('appMeta').get(key);
          r.onsuccess = () => (db.close(), resolve(r.result?.value?.items ?? {}));
        };
      }),
    key,
  );
const readStore = (page, store) =>
  page.evaluate(
    (store) =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const r = db.transaction(store).objectStore(store).getAll();
          r.onsuccess = () => (db.close(), resolve(r.result));
        };
      }),
    store,
  );

/** 핵심 표현 정보가 전혀 없는 대화문 (Chunk 표시 없음) — 저장된 핵심 표현이 없는 문장으로 게임 */
const plainDialogue = (tag) => {
  const d = dialogue(tag);
  return { ...d, chunkUsages: [], lines: d.lines.map((l) => ({ ...l, segments: [{ kind: 'connector', text: l.segments.map((g) => g.text).join(' ') }] })) };
};

/** 암기 4단계에서 세 줄 모두 '✗ 이 줄 틀렸어요' + l2는 단어도 하나 더 틀림 → 보관함 3문장 */
async function fillBox(page) {
  await page.goto(`${BASE}/dialogues/dlg1/memorize`);
  await page.getByTestId('step-4').click();
  for (const l of ['l1', 'l2', 'l3']) {
    await page.locator(`[data-bm-line="${l}"]`).getByTestId('mark-line').click();
    await page.waitForTimeout(400);
  }
  let ri = {};
  for (let t = 0; t < 20 && Object.values(ri).filter((x) => !x.removedAt).length < 3; t++) {
    await page.waitForTimeout(300);
    ri = await readMeta(page, 'reviewItems');
  }
  return Object.values(ri).filter((x) => !x.removedAt);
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
    if (!r.url().includes('/api/ai/extract')) return;
    const b = JSON.parse(r.postData() || '{}');
    aiTasks.push({ task: b.task ?? 'extract', mode: b.mode, key: r.headers()['idempotency-key'], body: b });
  });
  await page.goto(`${BASE}/settings`);
  await page.locator('main').first().waitFor();
  await page.waitForTimeout(500);
  await seed(page, '');

  const items = await fillBox(page);
  check('보관함 준비: ✗ 틀린 줄 3문장 (오늘 복습할 차례)', items.length === 3 && items.every((x) => x.wrongCount >= 1 && Date.parse(x.nextReviewDate) <= Date.now() + 1000), `${items.length}개 · ${items.map((x) => x.coreChunk).join(' / ')}`);

  // ── 복습 탭 → 게임 시작 ──
  await page.goto(`${BASE}/review`);
  await page.getByTestId('extra-training-toggle').tap();
  await page.getByTestId('review-game').waitFor();
  await page.waitForTimeout(500);
  const counts = await page.getByTestId('review-game-counts').innerText();
  check('복습 탭 맨 위 게임 카드: 오늘 대화문 n개 · 오늘 문장 3개', /오늘 대화문 [1-9]\d*개/.test(counts) && counts.includes('오늘 문장 3개'), counts);
  await page.getByTestId('review-game-start').click();
  await page.getByTestId('game-intro').waitFor();
  await page.waitForTimeout(600);
  const usageText = await page.getByTestId('game-ai-usage').innerText();
  check('시작 화면: 4라운드 안내 · AI는 영상 분석과 따로 세는 ‘복습 게임’ 몫 · 남은 16/16회', (await page.getByTestId('game-intro').innerText()).includes('AI 돌발 상황극') && usageText.includes('오늘 남은 16/16회'), usageText.slice(0, 90));
  check('화면을 열기만 해서는 AI 요청 없음', aiTasks.length === 0);
  await page.screenshot({ path: `${SHOTS}/game-01-intro.png`, fullPage: true });
  await page.getByTestId('game-start').click();

  // ── R1 대화문 스피드 체크 ──
  await page.getByTestId('r1-dialogue').waitFor();
  const words = 'I could really use a cup of coffee right now. We ran out of coffee this morning. Then let\'s go grab some.'.match(/[A-Za-z0-9]+(?:'[A-Za-z]+)*/g).length;
  const blanks = await page.getByTestId('r1-blank').count();
  check('R1: 오늘 차례인 대화문 · 빈칸 70% 이상 · 첫 글자 힌트', blanks >= Math.floor(words * 0.7) - 1 && (await page.getByTestId('game-round').getAttribute('data-round')) === '1', `빈칸 ${blanks}/${words}`);
  await page.getByTestId('r1-blank').first().click();
  check('R1: 빈칸을 누르면 정답', (await page.getByTestId('r1-blank').count()) === blanks - 1);
  await page.getByTestId('r1-all-hidden').check();
  check('R1: 전부 가리기(5단계)', (await page.getByTestId('r1-blank').count()) >= words - 1);
  const r1Count = Number((await page.getByTestId('r1-dialogue').innerText()).match(/대화문 1\/(\d)/)?.[1] ?? 0);
  await page.getByTestId('r1-rate-easy').click();
  for (let i = 1; i < r1Count; i++) {
    await page.waitForTimeout(300);
    await page.getByTestId('r1-rate-hard').click();
  }
  await page.getByTestId('r2-card').waitFor();
  check('R1: 오늘 차례 대화문 최대 2개', r1Count >= 1 && r1Count <= 2, `${r1Count}개`);
  const rs = (await readStore(page, 'reviewStates')).find((x) => x.itemId === 'dlg1');
  check('R1 평가 → 대화문 복습 일정 저장 (다음 복습은 미래)', !!rs && Date.parse(rs.nextReviewAt) > Date.now() + 86400000, rs?.nextReviewAt);
  check('R1 하는 동안 AI 재료 1회 요청 (가벼운 모델 작업 game)', aiTasks.filter((t) => t.task === 'game').length >= 1 && new Set(aiTasks.filter((t) => t.task === 'game').map((t) => t.key)).size === 1);
  const gameBody = aiTasks.find((t) => t.task === 'game')?.body;
  check('재료 요청: 문장 3개 · 짧은 ref · 집중 공략 1개 · 보스전 2~3개 · 사용자 표시', gameBody?.items.length === 3 && gameBody.items.every((x) => /^i\d$/.test(x.ref)) && gameBody.bossRefs.length >= 2 && gameBody.origin === 'user' && !JSON.stringify(gameBody).includes('ri|'), JSON.stringify(gameBody?.items.map((x) => x.chunk)));

  // ── R2 속마음 트리거 퀴즈 ──
  const sit = page.getByTestId('r2-situation');
  check('R2: 영어 없이 한국어 상황만 (AI 재료)', (await sit.getAttribute('data-ai')) === '1' && /\[상황\]/.test(await sit.innerText()) && (await page.getByTestId('r2-answer').count()) === 0, await sit.innerText());
  const t0 = Number(await page.getByTestId('r2-timer').innerText());
  await page.screenshot({ path: `${SHOTS}/game-02-r2.png`, fullPage: true });
  await page.waitForTimeout(5600);
  check('R2: 5초 카운트다운이 끝나면 정답이 나옴', t0 >= 4 && (await page.getByTestId('r2-answer').count()) === 1, `시작 ${t0}`);
  const ans1 = await page.getByTestId('r2-answer').innerText();
  await page.getByTestId('r2-pass').click();
  // 두 번째: 직접 써 보고 정답 보기 → 핵심 표현 썼는지 표시 → 실패
  await page.getByTestId('r2-input').fill('We ran out of milk!');
  await page.getByTestId('r2-reveal').click();
  const used = await page.getByTestId('r2-used').innerText().catch(() => '');
  await page.getByTestId('r2-fail').click();
  await page.getByTestId('r2-reveal').click();
  await page.getByTestId('r2-pass').click();
  check('R2: 직접 쓴 답에 핵심 표현이 있는지 바로 표시', used.length > 0, `${ans1} · ${used}`);

  // ── R3 핵심 Chunk 3연타 ──
  await page.getByTestId('r3-card').waitFor();
  const chunk = (await page.getByTestId('r3-chunk').innerText()).trim();
  check('R3: 틀린 표현 하나를 고정하고 미션 3개', chunk.length > 0 && /1\/3/.test(await page.getByTestId('r3-mission').innerText()), chunk);
  const fc = chunk.replace(/\s*~\s*$/, '');
  for (const [k, a] of [`${fc} bowling tonight`, `${fc} a walk after lunch`, 'Pizza is good.'].entries()) {
    await page.getByTestId('r3-input').fill(a);
    if (k === 0) check('R3: 쓰는 동안 핵심 표현 사용 ✓ 표시', (await page.getByTestId('chunk-check').getAttribute('data-ok')) === '1');
    await page.getByTestId('r3-submit').click();
    if (k === 0) check('R3: 모범 답 바로 보기', (await page.getByTestId('r3-model').innerText()).includes('모범 답'));
    await page.getByTestId('r3-submit').click();
  }
  await page.getByTestId('r3-ai').click();
  await page.getByTestId('r3-score').waitFor({ timeout: 20000 });
  const okFlags = await page.getByTestId('r3-result').evaluateAll((els) => els.map((e) => e.dataset.ok));
  check('R3: AI 피드백 (3문장 한 번에 요청 1회) → 2/3 통과 · 라운드 클리어', JSON.stringify(okFlags) === '["1","1","0"]' && (await page.getByTestId('r3-score').innerText()).includes('2/3 통과 · 라운드 클리어') && aiTasks.filter((t) => t.task === 'gamecheck' && t.mode === 'slot').length >= 1, `${okFlags} · ${await page.getByTestId('r3-score').innerText()}`);
  await page.screenshot({ path: `${SHOTS}/game-03-r3.png`, fullPage: true });
  await page.getByTestId('r3-continue').click();

  // ── R4 보스전 ──
  await page.getByTestId('r4-card').waitFor();
  const targets = (await page.getByTestId('r4-target').allInnerTexts()).map((t) => t.replace(/^✓\s*/, '').trim());
  check('R4: AI 친구의 첫마디 + 꼭 쓸 표현 2~3개', (await page.getByTestId('r4-opener').innerText()).length > 5 && targets.length >= 2 && targets.length <= 3, targets.join(' / '));
  const reply = 'I could really use a break, honestly. We ran out of coffee at work!';
  await page.getByTestId('r4-input').fill(reply);
  const usedFlags = await page.getByTestId('r4-target').evaluateAll((els) => els.map((e) => e.dataset.used));
  check('R4: 쓰는 동안 쓴 표현에 ✓', usedFlags.filter((x) => x === '1').length >= 2, usedFlags.join(','));
  await page.getByTestId('r4-send').click();
  await page.getByTestId('r4-feedback').waitFor({ timeout: 20000 });
  check('R4: 친구의 대답 + 자연스러움 평가 → 보스전 클리어', (await page.getByTestId('r4-feedback').getAttribute('data-pass')) === '1' && (await page.getByTestId('r4-reply').innerText()).length > 3, (await page.getByTestId('r4-feedback').innerText()).replace(/\n/g, ' / '));
  await page.screenshot({ path: `${SHOTS}/game-04-r4.png`, fullPage: true });
  await page.getByTestId('r4-continue').click();

  // ── 결과 ──
  await page.getByTestId('game-done').waitFor();
  await page.waitForTimeout(500);
  const rows = await page.getByTestId('game-result-row').evaluateAll((els) => els.map((e) => e.dataset.rating));
  const after = Object.values(await readMeta(page, 'reviewItems')).filter((x) => !x.removedAt);
  const ups = after.filter((x) => x.masteryLevel > (items.find((y) => y.id === x.id)?.masteryLevel ?? 9));
  check('결과: 문장 3개 평가 · 보스전에서 쓴 문장은 숙련도 +1 · 다음 복습일은 미래', rows.length === 3 && rows.filter((r) => r === 'easy').length >= 2 && ups.length >= 2 && after.every((x) => Date.parse(x.nextReviewDate) > Date.now()), `${rows.join(',')} · 오른 문장 ${ups.length}`);
  check('결과 화면에 숙련도 변화·다음 복습일', /→/.test(await page.getByTestId('game-result-mastery').first().innerText()) && (await page.getByTestId('game-done').innerText()).includes('다음 복습'));
  const logs = (await readStore(page, 'studyLogs')).filter((l) => l.activity === 'sentence_review');
  check('학습 기록: 문장마다 1줄', logs.length === 3);
  await page.screenshot({ path: `${SHOTS}/game-05-done.png`, fullPage: true });

  const keys = (task, mode) => new Set(aiTasks.filter((t) => t.task === task && (!mode || t.mode === mode)).map((t) => t.key)).size;
  check('AI 요청: 재료 1 + R3 채점 1 + 보스전 1 = 3회 (그 밖 작업 없음)', keys('game') === 1 && keys('gamecheck', 'slot') === 1 && keys('gamecheck', 'boss') === 1 && aiTasks.every((t) => t.task === 'game' || t.task === 'gamecheck'));
  const usage = await page.evaluate(async () => (await fetch('/api/ai/usage', { method: 'POST' })).json());
  check('서버 사용량: 가벼운 모델 몫 3/16 · 영상 분석 요청 0', usage.text?.used === 3 && usage.text?.cap === 16 && usage.requests === 0, JSON.stringify(usage.text));

  // 같은 날 다시 시작: 같은 문장 묶음이면 재료를 다시 요청하지 않음
  const before = aiTasks.length;
  await page.goto(`${BASE}/review/game`);
  await page.getByTestId('game-start').click();
  await page.waitForTimeout(1500);
  const newGame = aiTasks.slice(before).filter((t) => t.task === 'game');
  check('같은 날 같은 문장 묶음으로 다시 시작 → 새 재료 요청 없음 (또는 문장이 바뀌었을 때만 1회)', newGame.length <= 1, `새 요청 ${newGame.length}`);
  await page.getByTestId('game-quit').click();
  await page.getByTestId('game-done').waitFor();
  check('여기까지 하고 결과 보기 → 한 라운드도 안 한 문장은 평가하지 않음', (await page.getByTestId('game-result-row').count()) === 0);
  await ctx.close();

  // ── 가벼운 모델 한도 초과 → AI 없이 진행 ──
  const ctx2 = await browser.newContext({ ...devices['iPad (gen 7)'] });
  const p2 = await ctx2.newPage();
  p2.on('pageerror', (e) => errors.push(`pageerror2: ${e.message}`));
  await p2.goto(`${BASE}/settings`);
  await p2.locator('main').first().waitFor();
  await p2.waitForTimeout(500);
  await seed(p2, ' [한도]');
  await fillBox(p2);
  await p2.goto(`${BASE}/review/game`);
  await p2.getByTestId('game-start').click();
  while (!(await p2.getByTestId('r2-card').count())) {
    await p2.getByTestId('r1-rate-hard').click();
    await p2.waitForTimeout(400);
  }
  await p2.waitForTimeout(500);
  const note = await p2.getByTestId('game-ai-note').innerText().catch(() => '');
  check('한도 초과: "AI 없이 진행해요" 안내 · 상황 대신 한국어 뜻', note.includes('AI 없이 진행해요') && (await p2.getByTestId('r2-situation').getAttribute('data-ai')) === '0' && HANGUL(await p2.getByTestId('r2-situation').innerText()), note.slice(0, 100));
  for (let i = 0; i < 3; i++) {
    await p2.getByTestId('r2-reveal').click();
    await p2.getByTestId(i === 0 ? 'r2-fail' : 'r2-pass').click();
  }
  await p2.getByTestId('r3-fallback').waitFor();
  for (let i = 0; i < 3; i++) {
    await p2.getByTestId('r3-input').fill('could use some sleep');
    await p2.getByTestId('r3-submit').click();
  }
  check('AI 없이 R3: 내 문장 3개 → 스스로 채점 (AI 버튼 없음)', (await p2.getByTestId('r3-ai').count()) === 0 && (await p2.getByTestId('r3-self-pass').count()) === 1);
  await p2.getByTestId('r3-self-pass').click();
  await p2.getByTestId('r4-fallback').waitFor();
  await p2.getByTestId('r4-input').fill('I could use a nap. We ran out of snacks too.');
  check('AI 없이 R4: 첫마디 없이 표현 넣어 이야기 → 보내기 버튼 없음 · 스스로 평가', (await p2.getByTestId('r4-send').count()) === 0);
  await p2.screenshot({ path: `${SHOTS}/game-06-fallback.png`, fullPage: true });
  await p2.getByTestId('r4-self-pass').click();
  await p2.getByTestId('game-done').waitFor();
  await p2.waitForTimeout(500);
  check('AI 없이도 결과 저장', (await p2.getByTestId('game-result-row').count()) === 3);
  const u2 = await p2.evaluate(async () => (await fetch('/api/ai/usage', { method: 'POST' })).json());
  check('한도 초과는 가벼운 모델 몫만 막음 (16/16) · 영상 분석 몫은 그대로 (0)', u2.text?.used === 16 && u2.requests === 0, JSON.stringify({ text: u2.text, requests: u2.requests }));
  await ctx2.close();

  // ── 핵심 표현이 저장되지 않은 문장 + AI 실패 → 그래도 R3·R4를 건너뛰지 않음 (앱이 고른 표현 · 앱 기본 질문) ──
  const ctx3 = await browser.newContext({ ...devices['iPad (gen 7)'] });
  const p3 = await ctx3.newPage();
  p3.on('pageerror', (e) => errors.push(`pageerror3: ${e.message}`));
  await p3.goto(`${BASE}/settings`);
  await p3.locator('main').first().waitFor();
  await p3.waitForTimeout(500);
  await seed(p3, ' [한도]', plainDialogue(' [한도]'));
  const items3 = await fillBox(p3);
  check('준비: 핵심 표현 없는 문장 3개', items3.length === 3 && items3.every((x) => !x.coreChunk && !x.focus), items3.map((x) => x.coreChunk || '-').join(','));
  await p3.goto(`${BASE}/review/game`);
  await p3.getByTestId('game-start').click();
  while (!(await p3.getByTestId('r2-card').count())) {
    await p3.getByTestId('r1-rate-hard').click();
    await p3.waitForTimeout(400);
  }
  for (let i = 0; i < 3; i++) {
    await p3.getByTestId('r2-reveal').click();
    await p3.getByTestId('r2-pass').click();
  }
  await p3.getByTestId('r3-card').waitFor({ timeout: 5000 });
  const chunk3 = (await p3.getByTestId('r3-chunk').innerText()).trim();
  check('AI 실패 + 핵심 표현 없음 → R3를 건너뛰지 않음 · 앱이 문장에서 고른 표현으로 3연타', chunk3.length > 2 && (await p3.getByTestId('r3-guessed').count()) === 1 && (await p3.getByTestId('r3-fallback').count()) === 1, chunk3);
  for (let i = 0; i < 3; i++) {
    await p3.getByTestId('r3-input').fill(`${chunk3.replace(/~/g, '')} today`);
    await p3.getByTestId('r3-submit').click();
  }
  await p3.getByTestId('r3-self-pass').click();
  await p3.getByTestId('r4-card').waitFor({ timeout: 5000 });
  const t3 = await p3.getByTestId('r4-target').allInnerTexts();
  check('R4도 건너뛰지 않음 · 앱 기본 질문(첫마디) + 꼭 쓸 표현 · 보내기(AI) 없이 스스로 평가', (await p3.getByTestId('r4-opener').innerText()).length > 5 && (await p3.getByTestId('r4-fallback').count()) === 1 && t3.length >= 1 && (await p3.getByTestId('r4-send').count()) === 0, t3.join(' / '));
  await p3.getByTestId('r4-input').fill(t3.map((t) => t.replace(/[✓~]/g, '').trim()).join('. '));
  await p3.screenshot({ path: `${SHOTS}/game-07-nochunk.png`, fullPage: true });
  await p3.getByTestId('r4-self-pass').click();
  await p3.getByTestId('game-done').waitFor();
  check('핵심 표현 없어도 결과 저장 (문장 3개)', (await p3.getByTestId('game-result-row').count()) === 3);
  await ctx3.close();
  check('콘솔·페이지 오류 없음', errors.length === 0, errors.slice(0, 3).join(' / '));
} catch (e) {
  check('실행 중 오류 없음', false, String(e?.stack ?? e).slice(0, 500));
} finally {
  await browser.close();
  server.kill();
}
function HANGUL(t) {
  return /[가-힣]/.test(t) && !/\[상황\]/.test(t);
}
const ok = results.filter((r) => r.ok).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
