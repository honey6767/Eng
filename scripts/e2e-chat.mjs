/**
 * 오늘의 수다 E2E (아이패드 화면) — 가짜 YouTube·가짜 Gemini, 외부 호출 없음
 * 빈 상태 · 메뉴(사이드바·하단 탭) → 보관함 채우기 → 오늘의 표현 배지 → 앱 기본 첫 인사 → 3턴(AI 1회씩) → 배지 ✓·⭐·🏆
 * → 새로고침해도 기록 그대로 → 한도 초과 시 앱 기본 대답으로 이어 가기
 * 사용법: npm run build && node scripts/e2e-chat.mjs
 *
 * (아래 준비 도우미는 복습 게임 E2E와 같다)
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
const watch = (page, tag) => {
  page.on('pageerror', (e) => errors.push(`${tag} pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`${tag} console: ${m.text()}`));
  page.on('request', (r) => {
    if (!r.url().includes('/api/ai/extract')) return;
    const b = JSON.parse(r.postData() || '{}');
    aiTasks.push({ task: b.task ?? 'extract', key: r.headers()['idempotency-key'], body: b });
  });
};
const friendCount = (p) => p.locator('[data-testid="chat-msg"][data-role="friend"]').count();
async function say(p, text) {
  const before = await friendCount(p);
  await p.getByTestId('chat-input').fill(text);
  await p.getByTestId('chat-send').click();
  for (let t = 0; t < 60 && (await friendCount(p)) <= before; t++) await p.waitForTimeout(300);
}
const badges = async (p) => p.getByTestId('chat-badge').evaluateAll((els) => els.map((e) => ({ t: e.innerText.replace(/[✓⭐…]/g, '').trim(), used: e.dataset.used })));

try {
  // ── 빈 상태 ──
  const c0 = await browser.newContext({ ...devices['iPad (gen 7)'] });
  const p0 = await c0.newPage();
  watch(p0, 'p0');
  await p0.goto(`${BASE}/chat`);
  await p0.getByTestId('chat-page').waitFor();
  await p0.waitForTimeout(500);
  check('오늘의 표현이 없으면 안내 (가짜 버튼 없음 · 외우기/복습으로 가는 링크)', (await p0.getByTestId('chat-empty').count()) === 1 && (await p0.getByTestId('chat-start').count()) === 0);
  check('하단 탭에 "수다" 메뉴', (await p0.locator('nav[aria-label="하단 메뉴"] a[href="/chat"]').innerText()).includes('수다'));
  await c0.close();

  // ── 넓은 화면 사이드바 메뉴 ──
  const cw = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const pw = await cw.newPage();
  watch(pw, 'pw');
  await pw.goto(`${BASE}/`);
  await pw.locator('aside nav').first().waitFor();
  check('사이드바 주 메뉴에 "오늘의 수다"', (await pw.locator('aside nav a[href="/chat"]').innerText()).includes('오늘의 수다'));
  await cw.close();

  // ── 수다 3턴 (가짜 Gemini) ──
  const ctx = await browser.newContext({ ...devices['iPad (gen 7)'] });
  const page = await ctx.newPage();
  watch(page, 'p1');
  await page.goto(`${BASE}/settings`);
  await page.locator('main').first().waitFor();
  await page.waitForTimeout(500);
  await seed(page, '');
  const items = await fillBox(page);
  check('준비: 보관함 문장 3개', items.length === 3);
  await page.goto(`${BASE}/chat`);
  await page.getByTestId('chat-badges').waitFor();
  const b0 = await badges(page);
  check('오늘의 표현 배지 (보관함 핵심 표현)', b0.length >= 3 && ['could use', 'run out of', 'go grab'].every((c) => b0.some((b) => b.t === c)) && b0.every((b) => b.used === '0'), b0.map((b) => b.t).join(' / '));
  check('시작 전 AI 사용 안내 (내 말마다 1회 · 최대 3회 · 남은 횟수)', /최대 3회/.test(await page.getByTestId('chat-usage').innerText()) && /남은 16\/16회/.test(await page.getByTestId('chat-usage').innerText()));
  await page.getByTestId('chat-start').click();
  await page.getByTestId('chat-room').waitFor();
  const opener = page.locator('[data-testid="chat-msg"][data-role="friend"]').first();
  check('첫 인사는 앱 기본 대사 (AI 요청 없음)', (await opener.getAttribute('data-local')) === '1' && aiTasks.length === 0 && (await page.getByTestId('chat-turn').innerText()).includes('1/3'));
  await page.screenshot({ path: `${SHOTS}/chat-01-start.png`, fullPage: true });

  await page.getByTestId('chat-input').fill('I could really use a coffee right now.');
  const typing = await page.getByTestId('chat-badge').evaluateAll((els) => els.map((e) => e.innerText));
  check('입력하는 동안 쓴 표현 배지가 미리 표시(…)', typing.some((t) => t.startsWith('…') && t.includes('could use')), typing.join(' / '));
  await say(page, 'I could really use a coffee right now.');
  const f1 = page.locator('[data-testid="chat-msg"][data-role="friend"]').nth(1);
  const b1 = await badges(page);
  check('1턴: AI 친구 대답 + 피드백 ⭐ + 배지 ✓ (could use)', (await f1.getAttribute('data-local')) === '0' && (await f1.innerText()).includes('[친구]') && b1.find((b) => b.t === 'could use')?.used === '1' && (await page.getByTestId('chat-used').first().innerText()).includes('⭐ +1'), (await page.getByTestId('chat-feedback').first().innerText()).replace(/\n/g, ' / '));
  await say(page, "We ran out of milk, so let's go grab some.");
  const b2 = await badges(page);
  check('2턴: 표현 2개 더 → 배지 ✓ 3개', b2.filter((b) => b.used === '1').length === 3, b2.map((b) => `${b.t}:${b.used}`).join(' '));
  await say(page, 'Thanks, talk to you later!');
  await page.getByTestId('chat-reward').waitFor();
  const stars = await page.getByTestId('chat-stars').innerText();
  const allUsed = b2.length === 3;
  check('3턴 끝: 보상 (⭐ 표현 수) · 입력칸 닫힘', stars.includes('3/') && (await page.getByTestId('chat-input').count()) === 0, stars);
  check('배지를 모두 채우면 🏆 (표현이 3개일 때)', !allUsed || (await page.getByTestId('chat-trophy').count()) === 1, `배지 ${b2.length}개`);
  const lastFriend = page.locator('[data-testid="chat-msg"][data-role="friend"]').last();
  check('마지막 친구 대답은 마무리 인사', (await lastFriend.innerText()).includes('Talk to you tomorrow'));
  await page.screenshot({ path: `${SHOTS}/chat-02-reward.png`, fullPage: true });
  const chatTasks = aiTasks.filter((t) => t.task === 'chat');
  check('AI 요청: 내 말마다 1회 = 3회 · 차례 1→2→3 · 대화 기록 함께', chatTasks.length === 3 && chatTasks.map((t) => t.body.turn).join() === '1,2,3' && chatTasks[2].body.history.length === 5 && aiTasks.every((t) => t.task === 'chat'));
  const usage = await page.evaluate(async () => (await fetch('/api/ai/usage', { method: 'POST' })).json());
  check('서버 사용량: 가벼운 모델 몫 3/16 · 영상 분석 0', usage.text?.used === 3 && usage.requests === 0, JSON.stringify(usage.text));

  // 새로고침 → 오늘 수다 결과 그대로 · 누적 기록
  await page.reload();
  await page.getByTestId('chat-reward').waitFor();
  check('새로고침해도 오늘 수다·보상 그대로 · 누적 기록', (await page.getByTestId('chat-msg').count()) === 7 && /수다 1번 · ⭐ 3개/.test(await page.getByTestId('chat-totals').innerText()), await page.getByTestId('chat-totals').innerText());

  // ── AI 실패 → 앱 기본 대답으로 이어 가기 ──
  await page.getByTestId('chat-again').click();
  await page.getByTestId('chat-turn').waitFor();
  check('한 번 더: 새 수다 · 배지 ✓ 초기화', (await badges(page)).every((b) => b.used === '0') && (await page.getByTestId('chat-msg').count()) === 1);
  const before = aiTasks.length;
  await say(page, 'I could use a break [한도]');
  const note = await page.getByTestId('chat-ai-note').innerText().catch(() => '');
  const f2 = page.locator('[data-testid="chat-msg"][data-role="friend"]').nth(1);
  check('한도 초과: "AI 없이 이어 가요" 안내 · 앱 기본 대답 · 표현 사용은 앱이 확인(⭐)', note.includes('AI 없이 이어 가요') && (await f2.getAttribute('data-local')) === '1' && (await page.getByTestId('chat-feedback').last().getAttribute('data-ai')) === '0' && (await badges(page)).find((b) => b.t === 'could use')?.used === '1', note.slice(0, 80));
  check('이후 이번 수다는 AI 없이 (다시 요청하지 않음)', (await page.getByTestId('chat-turn').innerText()).includes('AI 없이'));
  await say(page, 'We ran out of snacks.');
  check('AI 없이 보낸 말은 AI 요청 없음', aiTasks.length - before === 1, `요청 ${aiTasks.length - before}`);
  await page.screenshot({ path: `${SHOTS}/chat-03-fallback.png`, fullPage: true });
  await ctx.close();
  check('콘솔·페이지 오류 없음', errors.length === 0, errors.slice(0, 3).join(' / '));
} catch (e) {
  check('실행 중 오류 없음', false, String(e?.stack ?? e).slice(0, 500));
} finally {
  await browser.close();
  server.kill();
}
const ok = results.filter((r) => r.ok).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
