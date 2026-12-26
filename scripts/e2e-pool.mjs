/**
 * 🧩 내 표현으로 E2E (아이패드 화면) — 가짜 Gemini, 외부 호출 없음
 * 내 청크 리스트 추가·중복·지우기(확인) → 통합 풀(내 청크 + 북마크 + 틀린 표현, 중복 합침)
 * → 🎲 다음 3개(세 출처 골고루) → 대화문 만들기(AI 1회) → 미리 보기 → ➕ 5단계 암기 → 수다 대화문 탭
 * → 사용 기록(1회 완료) · 다음엔 안 쓴 표현만 → 대화에 못 넣은 표현은 기록 안 함 → 한도일 때 지어내지 않음
 * 사용법: npm run build && node scripts/e2e-pool.mjs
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
const PORT = 4236;
const BASE = `http://localhost:${PORT}`;

function startServer() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], {
    stdio: 'pipe',
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ACCESS_CODE')), YOUTUBE_API_KEY: '', YOUTUBE_API_MOCK: '1', AI_GEMINI_MOCK: '1', GEMINI_API_KEY: '', YOUTUBE_QUOTA_FILE: join(tmpdir(), `mes-e2e-pool-quota-${process.pid}.json`) },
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

const LONG = 'I was going to tell you that I could not make it to the party tonight';
/** 북마크 2개(하나는 내 청크와 겹침 · 하나는 9단어 넘는 문장) + 틀린 표현 3개(하나는 줄 전체 → 풀에서 빠짐) */
const seed = (page) =>
  page.evaluate(
    ({ LONG }) =>
      new Promise((resolve) => {
        const T = '2026-12-01T00:00:00.000Z';
        const rs = (id) => ({ id: `sentence:${id}`, itemType: 'sentence', itemId: id, correctCount: 0, wrongCount: 0, lastResult: null, lastStudiedAt: null, nextReviewAt: null, weakness: 50, streak: 0, intervalIndex: 0, reviewCount: 0, lastQuizzedAt: null });
        const bm = (id, text) => ({ id, text, contextEn: `${text}.`, contextKo: '뜻', start: 0, dialogueId: null, dialogueTitle: '테스트', lineIds: [], level: 1, review: rs(id), fromMistake: null, autoFromMistake: false, lastMistakeAt: null, removedAt: null, createdAt: T, updatedAt: T });
        const mk = (id, kind, text, ko) => ({ id, kind, text, usedAs: text, meaningKo: ko, sentenceEn: `${text}.`, sentenceKo: ko, dialogueId: 'none', dialogueTitle: '테스트', lineId: 'l', learningItemId: null, steps: [2], fromComposition: false, wrongCount: 1, rightStreak: 0, lastWrongAt: T, lastPracticedAt: null, resolvedAt: null, removedAt: null, createdAt: T, updatedAt: T });
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('appMeta', 'readwrite');
          const st = tx.objectStore('appMeta');
          st.put({ key: 'reviewBookmarks', value: { version: 1, items: { 'bm|i was swamped': bm('bm|i was swamped', 'I was swamped'), 'bm|call it a day': bm('bm|call it a day', 'call it a day'), 'bm|long': bm('bm|long', LONG) } } });
          st.put({
            key: 'mistakeBox',
            value: { version: 1, items: { w1: mk('w1', 'chunk', 'figure out', '알아내다'), w2: mk('w2', 'phrase', 'grab a bite', '간단히 먹다'), w3: mk('w3', 'line', 'This whole line was wrong today.', '줄 전체') } },
          });
          tx.oncomplete = () => (db.close(), resolve());
        };
      }),
    { LONG },
  );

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
const dialogues = (page) =>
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
const entries = (page) => page.getByTestId('pool-entry').evaluateAll((els) => els.map((e) => ({ key: e.getAttribute('data-key'), on: e.getAttribute('data-checked') === '1', count: Number(e.getAttribute('data-count')), text: e.innerText })));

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

  await page.goto(`${BASE}/?step=chat`);
  await page.getByTestId('home-chat').waitFor();
  await seed(page);
  await page.getByTestId('home-pool-open').tap();
  await page.waitForURL(/\/chat\?mode=pool/);
  await page.getByTestId('pool-panel').waitFor();
  check('홈 🧩 내 표현으로 → 오늘의 수다 › 내 표현으로 탭', (await page.getByTestId('chat-mode-pool').getAttribute('aria-selected')) === 'true');

  // ── 내 청크 리스트 ──
  if ((await page.getByTestId('pool-add-en').count()) === 0) await page.getByTestId('pool-chunks-toggle').tap();
  check('입력칸 맞춤법 검사 꺼짐', (await page.getByTestId('pool-add-en').evaluate((el) => el.spellcheck)) === false);
  for (const [en, ko] of [
    ['end up ~ing', '결국 ~하게 되다'],
    ['be swamped with', '~로 정신없다'],
    ['to be removed', ''],
  ]) {
    await page.getByTestId('pool-add-en').fill(en);
    await page.getByTestId('pool-add-ko').fill(ko);
    await page.getByTestId('pool-add').tap();
    await page.waitForFunction((t) => [...document.querySelectorAll('[data-testid="pool-chunk"]')].some((e) => e.textContent.includes(t)), en);
  }
  check('내 청크 3개 추가 (영어 + 뜻 선택)', (await page.getByTestId('pool-chunk').count()) === 3);
  // 북마크에 이미 있는 표현(call it a day)을 내 청크에 적으면 → 북마크 하나로 합침 (북마크 뜻이 비어 있으면 채움)
  await page.getByTestId('pool-add-en').fill('Call it a day.');
  await page.getByTestId('pool-add-ko').fill('오늘은 여기까지 하다');
  await page.getByTestId('pool-add').tap();
  await page.getByTestId('pool-add-note').filter({ hasText: '북마크 하나로 합쳤어요' }).waitFor();
  const callBm = Object.values((await meta(page, 'reviewBookmarks')).items).find((b) => b.text === 'call it a day');
  check('북마크에 있는 표현을 내 청크에 적으면 북마크 하나로 합침 (빈 뜻 채움 · 내 청크 목록엔 안 생김)', (await page.getByTestId('pool-chunk').count()) === 3 && callBm.meaningKo === '오늘은 여기까지 하다' && !callBm.removedAt);
  await page.getByTestId('pool-add-en').fill('END UP ~ING');
  await page.getByTestId('pool-add').tap();
  await page.getByTestId('pool-add-note').waitFor();
  check('같은 표현은 다시 안 들어감 (이미 있어요)', (await page.getByTestId('pool-add-note').innerText()).includes('이미 있는') && (await page.getByTestId('pool-chunk').count()) === 3);
  await page.getByTestId('pool-add-en').fill('');
  const del = page.getByTestId('pool-chunk').filter({ hasText: 'to be removed' }).getByTestId('pool-chunk-del');
  await del.tap();
  await page.getByRole('alertdialog').waitFor();
  await page.getByRole('alertdialog').getByRole('button', { name: '취소' }).tap();
  check('지우기는 확인을 먼저 묻고, 취소하면 그대로', (await page.getByTestId('pool-chunk').count()) === 3);
  await del.tap();
  await page.getByRole('alertdialog').getByRole('button', { name: '지우기' }).tap();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="pool-chunk"]').length === 2);
  const mc = await meta(page, 'myChunks');
  check('지우기 = 표시만 (동기화 때 되살아나지 않게) · 2개 남음 (합친 것·지운 것은 표시만)', Object.values(mc.items).filter((c) => c.removedAt).length === 2 && Object.keys(mc.items).length === 4);
  await page.screenshot({ path: `${SHOTS}/pool-01-chunks.png` });

  // ── 통합 풀 ──
  const all = await entries(page);
  const keys = all.map((e) => e.key);
  const summary = await page.getByTestId('pool-summary').innerText();
  check(
    '통합 풀: 내 청크 + 북마크 + 틀린 표현 · 겹치는 표현은 하나로 · 줄 전체 틀림은 빠짐',
    keys.filter((k) => k === 'call it a day').length === 1 && keys.includes('i was swamped') && keys.includes('figure out') && keys.includes('grab a bite') && !keys.includes('this whole line was wrong today') && !keys.includes('to be removed'),
    summary,
  );
  const callIt = all.find((e) => e.key === 'call it a day');
  check('합친 표현은 북마크 하나 (뜻 포함) · 사용 기록 ‘아직 안 씀’', !callIt.text.includes('내 청크') && callIt.text.includes('북마크') && callIt.text.includes('오늘은 여기까지 하다') && callIt.text.includes('아직 안 씀'));
  const firstPick = all.filter((e) => e.on).map((e) => e.key);
  check('처음 열면 다음 3개가 미리 골라져 있음 (내 청크·북마크·틀린 표현 하나씩)', firstPick.length === 3, firstPick.join(', '));

  await page.getByTestId('pool-n-4').tap();
  check('개수 4로 바꾸면 4개', (await entries(page)).filter((e) => e.on).length === 4);
  await page.getByTestId('pool-n-2').tap();
  check('개수 2로 바꾸면 2개', (await entries(page)).filter((e) => e.on).length === 2);
  await page.getByTestId('pool-n-3').tap();
  const before = (await entries(page)).filter((e) => e.on).map((e) => e.key);
  await page.getByTestId('pool-auto').tap();
  const after = (await entries(page)).filter((e) => e.on).map((e) => e.key);
  check('🎲 다음 3개: 방금 고른 것과 겹치지 않는 3개 · AI 요청 없음', after.length === 3 && after.every((k) => !before.includes(k)) && aiTasks.length === 0, `${before.join(',')} → ${after.join(',')}`);
  // 직접 체크: 하나 빼고 다른 것 넣기
  const LK = 'i was going to tell you that i could not make it to the party tonight';
  const off = after.includes(LK) ? LK : after[0];
  await page.locator(`[data-testid="pool-entry"][data-key="${off}"]`).tap();
  const add = (await entries(page)).find((e) => !e.on && e.key !== off && e.key !== LK);
  await page.locator(`[data-testid="pool-entry"][data-key="${add.key}"]`).tap();
  const picked = (await entries(page)).filter((e) => e.on).map((e) => e.key);
  check('직접 체크해서 바꿀 수 있음', picked.length === 3 && !picked.includes(off) && picked.includes(add.key), picked.join(', '));
  await page.screenshot({ path: `${SHOTS}/pool-02-pool.png`, fullPage: true });

  // ── 대화문 만들기 → 미리 보기 ──
  await page.getByTestId('pool-make').tap();
  await page.getByTestId('pool-preview').waitFor({ timeout: 20000 });
  check('대화문 만들기 = AI 1회 (표현 모음 → 대화문 작업 재사용)', aiTasks.length === 1 && aiTasks[0] === 'notesdlg', aiTasks.join(','));
  const prev = await page.getByTestId('pool-preview').innerText();
  check('A/B 대화문 + 한국어 + 핵심 Chunk 3개 (고른 표현 모두)', prev.includes('내 표현 대화문') && (await page.getByTestId('pool-preview-chunks').locator('li').count()) === 3 && (await page.getByTestId('pool-preview-lines').locator('.bg-key').count()) >= 3 && (await page.getByTestId('pool-unused').count()) === 0);
  check('저장 전에는 외우기에 없음 · 사용 기록도 아직 없음', (await dialogues(page)).filter((d) => d.origin === 'pool').length === 0 && !(await meta(page, 'poolUsage')));
  await page.screenshot({ path: `${SHOTS}/pool-03-preview.png`, fullPage: true });
  await page.reload();
  await page.getByTestId('pool-preview').waitFor({ timeout: 5000 });
  check('새로고침해도 미리 보기 그대로 (AI 다시 안 부름)', aiTasks.length === 1);

  // ── 저장 → 5단계 암기 ──
  await page.getByTestId('pool-save').tap();
  await page.waitForURL(/\/dialogues\/dlg-pool-.+\/memorize/, { timeout: 10000 });
  await page.getByTestId('memorize-page').waitFor();
  const saved = (await dialogues(page)).filter((d) => d.origin === 'pool');
  check('➕ 누르면 바로 5단계 암기 · 외우기에 저장 (빈칸 자료 · 고른 표현)', saved.length === 1 && !!saved[0].blankPlan && saved[0].sourceExpressions.length === 3);
  await page.getByTestId('step-2').tap();
  await page.waitForTimeout(300);
  check('2단계: 고른 표현이 빈칸', (await page.getByTestId('blank').count()) > 0);
  const usage = await meta(page, 'poolUsage');
  check('사용 기록: 고른 3개 모두 1회', Object.keys(usage.items).sort().join(',') === [...picked].sort().join(',') && Object.values(usage.items).every((u) => u.count === 1));

  await page.goto(`${BASE}/dialogues`);
  await page.getByTestId('tab-chat').waitFor();
  check('외우기 › 수다 대화문 탭에 ‘내 표현’ 배지로 쌓임', (await page.getByTestId('tab-chat').getAttribute('aria-selected')) === 'true' && (await page.locator('[data-testid="dialogue-row"][data-origin="pool"]').innerText()).includes('내 표현'));
  await page.screenshot({ path: `${SHOTS}/pool-04-dialogues.png` });

  // ── 다음 바퀴: 안 쓴 표현만 ──
  await page.goto(`${BASE}/chat?mode=pool`);
  await page.getByTestId('pool-list').waitFor();
  const e2 = await entries(page);
  const next = e2.filter((e) => e.on);
  check('다시 열면 이미 쓴 표현은 빼고 안 쓴 표현에서 다음 3개', next.length === 3 && next.every((e) => e.count === 0) && next.every((e) => !picked.includes(e.key)), next.map((e) => e.key).join(', '));
  check('쓴 표현에 ‘1회 완료 · 날짜’ 표시 · 목록 맨 뒤로', e2.filter((e) => picked.includes(e.key)).every((e) => /1회 완료 · \d\d\/\d\d/.test(e.text)) && picked.every((k) => e2.findIndex((e) => e.key === k) >= e2.length - 3));

  // 대화에 못 들어간 표현은 기록 안 함 (가짜 Gemini는 9단어 넘는 표현을 빼먹는다)
  const longKey = 'i was going to tell you that i could not make it to the party tonight';
  for (const e of next) await page.locator(`[data-testid="pool-entry"][data-key="${e.key}"]`).tap();
  const two = e2.filter((e) => e.count === 0 && e.key !== longKey).slice(0, 1);
  for (const k of [longKey, ...two.map((e) => e.key)]) await page.locator(`[data-testid="pool-entry"][data-key="${k}"]`).tap();
  await page.getByTestId('pool-make').tap();
  await page.getByTestId('pool-preview').waitFor({ timeout: 20000 });
  check('대화에 못 넣은 표현은 미리 보기에 안내', (await page.getByTestId('pool-unused').innerText()).includes('I was going to tell you'));
  // 버리기 (확인)
  await page.getByTestId('pool-discard').tap();
  await page.getByRole('alertdialog').getByRole('button', { name: '버리기' }).tap();
  await page.getByTestId('pool-make').waitFor();
  check('버리기는 확인 후 · 외우기·사용 기록은 그대로', (await dialogues(page)).filter((d) => d.origin === 'pool').length === 1 && Object.keys((await meta(page, 'poolUsage')).items).length === 3);
  await page.getByTestId('pool-make').tap();
  await page.getByTestId('pool-preview').waitFor({ timeout: 20000 });
  await page.getByTestId('pool-save').tap();
  await page.waitForURL(/\/memorize/);
  const u2 = (await meta(page, 'poolUsage')).items;
  check('저장하면 실제로 들어간 표현만 1회 · 못 넣은 표현은 다음에 다시', !!u2[two[0].key] && !u2[longKey]);

  // ── AI 한도: 지어내지 않음 ──
  await page.goto(`${BASE}/chat?mode=pool`);
  await page.getByTestId('pool-list').waitFor();
  if ((await page.getByTestId('pool-add-en').count()) === 0) await page.getByTestId('pool-chunks-toggle').tap();
  await page.getByTestId('pool-add-en').fill('[한도] limit test');
  await page.getByTestId('pool-add').tap();
  await page.locator('[data-testid="pool-entry"][data-key="한도 limit test"], [data-testid="pool-entry"][data-key="limit test"]').first().waitFor();
  const cur = (await entries(page)).filter((e) => e.on);
  for (const e of cur) await page.locator(`[data-testid="pool-entry"][data-key="${e.key}"]`).tap();
  const lim = (await entries(page)).find((e) => e.text.includes('[한도] limit test'));
  await page.locator(`[data-testid="pool-entry"][data-key="${lim.key}"]`).tap();
  await page.locator(`[data-testid="pool-entry"][data-count="0"]`).filter({ hasNotText: '[한도]' }).first().tap();
  const nBefore = (await dialogues(page)).length;
  await page.getByTestId('pool-make').tap();
  await page.getByTestId('pool-error').waitFor({ timeout: 20000 });
  check('AI 한도: 이유만 보여 주고 대화문을 지어내지 않음 · 고른 표현 그대로', (await page.getByTestId('pool-error').innerText()).includes('지어내지 않았어요') && (await page.getByTestId('pool-preview').count()) === 0 && (await dialogues(page)).length === nBefore && (await entries(page)).filter((e) => e.on).length === 2);
  await page.screenshot({ path: `${SHOTS}/pool-05-limit.png` });

  // 주제 수다 탭은 그대로
  await page.getByTestId('chat-mode-topic').tap();
  await page.getByTestId('chat-topics').waitFor();
  check('💬 주제 수다 탭은 그대로', (await page.getByTestId('chat-topic').count()) === 5);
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
