/**
 * 홈 단순화 · 표현 노트(🃏 뒤집기 · ✍️ 내가 모은 표현 ✏️/🗑) · 사용한 Chunk ☆ E2E (아이패드 화면) — 모두 AI 요청 0회
 * 사용법: npm run build && node scripts/e2e-notebook.mjs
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
const PORT = 4238;
const BASE = `http://localhost:${PORT}`;

function startServer() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], {
    stdio: 'pipe',
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ACCESS_CODE')), YOUTUBE_API_KEY: '', YOUTUBE_API_MOCK: '1', AI_GEMINI_MOCK: '1', GEMINI_API_KEY: '', YOUTUBE_QUOTA_FILE: join(tmpdir(), `mes-e2e-notebook-quota-${process.pid}.json`) },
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

const server = await startServer();
const browser = await chromium.launch();
const errors = [];
const aiCalls = [];
try {
  const ctx = await browser.newContext({ ...devices['iPad (gen 7)'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));
  page.on('request', (r) => r.url().includes('/api/ai/') && r.method() === 'POST' && aiCalls.push(r.url()));

  // ── 1. 홈 ──
  await page.goto(`${BASE}/?step=review`);
  await page.getByTestId('today-review').waitFor();
  const review = page.getByTestId('today-review');
  check('홈 › 오늘의 코스 ① 1분 뒤집기 단계 칩 · 복습 카드 안에는 뒤집기 버튼 없음 (한 단계씩)', (await page.getByTestId('course-step-flip').count()) === 1 && (await review.getByTestId('home-flip').count()) === 0);
  check('밀린 날짜(N일 지남) 표시 없음', !/일 지남/.test(await review.innerText()));
  const rows = review.locator('[data-testid="review-due"], [data-testid="review-next-date"]');
  check('복습 항목은 눌러서 그 복습으로 가는 링크', (await rows.count()) === 0 || (await rows.first().evaluate((el) => el.tagName === 'A' && /\/dialogues\/.+\/memorize/.test(el.getAttribute('href')))), `${await rows.count()}개`);
  const growth = page.getByTestId('growth');
  const gText = (await growth.innerText()).replace(/\s+/g, ' ');
  const gBox = await growth.boundingBox();
  check('나의 성장 기록 → 한 줄 요약 (외운 대화문 · 모은 표현 · 이번 주)', /외운 대화문 \d+개/.test(gText) && /모은 표현 \d+개/.test(gText) && /이번 주 \d+번/.test(gText) && gBox.height < 80, `${gText} (${Math.round(gBox.height)}px)`);
  await page.screenshot({ path: `${SHOTS}/notebook-01-home.png` });
  await page.getByTestId('home-videos').tap();
  await page.waitForURL(/\/videos#video-list$/);
  await page.locator('#video-list').waitFor();
  await page.waitForTimeout(300);
  const pos = await page.locator('#video-list').evaluate((el) => ({ top: el.getBoundingClientRect().top, y: window.scrollY, bottom: window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2 }));
  check('🎬 영상 고르기 → 영상 화면의 영상 목록으로 바로 (목록이 화면 위쪽, 또는 끝까지 내려감)', pos.y > 0 && pos.top >= 0 && (pos.top < 200 || pos.bottom), JSON.stringify(pos));

  // ── 2. 준비: 내 청크 3개 + (가짜 Gemini로) 내 표현 대화문 1개 · 드래그로 저장된 듯한 북마크 ──
  await page.goto(`${BASE}/chat?mode=pool`);
  await page.getByTestId('pool-panel').waitFor();
  if ((await page.getByTestId('pool-add-en').count()) === 0) await page.getByTestId('pool-chunks-toggle').tap();
  for (const [en, ko] of [
    ['drift off', '스르르 잠들다'],
    ['call it a dya', '오늘은 여기까지 하다'],
    ['grab a bite', '간단히 먹다'],
  ]) {
    await page.getByTestId('pool-add-en').fill(en);
    await page.getByTestId('pool-add-ko').fill(ko);
    await page.getByTestId('pool-add').tap();
    await page.waitForFunction((t) => [...document.querySelectorAll('[data-testid="pool-chunk"]')].some((e) => e.textContent.includes(t)), en);
  }
  await page.getByTestId('pool-make').tap();
  await page.getByTestId('pool-preview').waitFor({ timeout: 20000 });
  await page.getByTestId('pool-save').tap();
  await page.waitForURL(/\/dialogues\/(dlg-pool-[^/]+)\/memorize/);
  const aiBase = aiCalls.length;
  const now = new Date().toISOString();
  const box = (await meta(page, 'reviewBookmarks')) ?? { version: 1, items: {} };
  const rs = (id) => ({ id: `sentence:${id}`, itemType: 'sentence', itemId: id, correctCount: 0, wrongCount: 0, lastResult: null, lastStudiedAt: null, nextReviewAt: now, weakness: 50, streak: 0, intervalIndex: 0, createdAt: now, updatedAt: now });
  box.items['bm|i drift off'] = { id: 'bm|i drift off', text: 'I drift off', contextEn: 'I drift off really fast once I hit the bed.', contextKo: '침대에 누우면 금방 잠들어.', start: 0, dialogueId: null, dialogueTitle: '테스트', lineIds: [], level: 1, review: rs('bm|i drift off'), removedAt: null, createdAt: now, updatedAt: now };
  // 내 청크 'grab a bite'와 같은 표현의 북마크 (뜻 없음) — 예전에 겹쳐 들어간 데이터 정리 확인용
  box.items['bm|grab a bite'] = { id: 'bm|grab a bite', text: 'grab a bite', contextEn: 'Want to grab a bite after work?', contextKo: '퇴근하고 간단히 뭐 먹을래?', start: 8, dialogueId: null, dialogueTitle: '테스트', lineIds: [], level: 2, review: rs('bm|grab a bite'), removedAt: null, createdAt: now, updatedAt: now };
  await putMeta(page, 'reviewBookmarks', box);
  const usage0 = (await meta(page, 'poolUsage'))?.items?.['grab a bite'] ?? null;
  await page.reload(); // 앱이 들고 있던 예전 값을 버리고 새로 읽게
  await page.waitForTimeout(500);

  // ── 3. 사용한 Chunk ☆ ──
  const target = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const r = db.transaction('dialogues').objectStore('dialogues').getAll();
          r.onsuccess = () => {
            db.close();
            const d = r.result.find((x) => x.origin === 'pool' && (x.chunkUsages ?? []).length >= 2);
            resolve(d ? { id: d.id, usages: d.chunkUsages.map((u) => ({ text: u.text, usedAs: u.usedAs, ko: u.meaningInContext })) } : null);
          };
        };
      }),
  );
  if (!target) throw new Error('Chunk가 있는 대화문이 없음');
  await page.goto(`${BASE}/dialogues/${encodeURIComponent(target.id)}`);
  await page.getByTestId('chunk-usages').waitFor();
  const stars = page.getByTestId('chunk-star');
  await stars.first().waitFor();
  check('사용한 Chunk 카드마다 ☆', (await stars.count()) === target.usages.length, `${await stars.count()}개`);
  const star = stars.first();
  const saveText = await star.getAttribute('data-text');
  const u0 = target.usages[0];
  check('저장할 글자 = 배운 형태(뼈대) 우선 · 끝 문장부호 없음 · 이미 내 청크면 ★', saveText === (u0.text || u0.usedAs).replace(/[.,!?;:…]+$/, '').trim() && !/[.,!?]$/.test(saveText) && (await star.getAttribute('data-saved')) === '1', saveText);
  await star.tap();
  check('★(내 청크) 누르면 내 청크에서 빠짐 → ☆', await waitFor(async () => (await star.getAttribute('data-saved')) === '0' && !(await activeChunks(page)).some((c) => c.en === saveText)));
  await star.tap();
  await waitFor(async () => (await star.getAttribute('data-saved')) === '1');
  const mine1 = await activeChunks(page);
  const saved = mine1.find((c) => c.en === saveText);
  check('☆ 누르면 드래그 없이 내 청크 리스트에 그 Chunk와 뜻 저장 → ★', !!saved && saved.ko === (u0.ko ?? '') && (await star.getAttribute('data-saved')) === '1', JSON.stringify(saved && { en: saved.en, ko: saved.ko }));
  await page.screenshot({ path: `${SHOTS}/notebook-02-chunk-star.png` });
  const dupBefore = (await activeChunks(page)).length;
  await page.reload();
  await page.getByTestId('chunk-star').first().waitFor();
  check('새로고침해도 ★ · 같은 표현은 한 번만 저장', (await page.getByTestId('chunk-star').first().getAttribute('data-saved')) === '1' && (await activeChunks(page)).filter((c) => c.en === saveText).length === 1 && dupBefore === (await activeChunks(page)).length);

  // ── 4. 표현 노트 🃏 ──
  await page.goto(`${BASE}/expressions`);
  await page.getByTestId('note-flip-box').waitFor();
  check('표현 노트: 🃏는 눌러야 열림 (처음엔 닫힘)', (await page.getByTestId('note-flip').count()) === 0);
  await page.getByTestId('note-flip-toggle').tap();
  await page.getByTestId('note-flip').waitFor();
  const cards = page.getByTestId('note-flip-card');
  const n = await cards.count();
  const faces = (await cards.allInnerTexts()).join(' | ');
  check('표현 노트에서 바로 🃏 뒤집기 — 한 번에 10장까지, 한국어만 보임', n >= 3 && n <= 10 && !/drift off|call it a dya/.test(faces) && /내 청크/.test(faces) && /북마크/.test(faces), `${n}장`);
  check('북마크는 줄 해석을 앞면에 (이 문장 속 표현)', /침대에 누우면 금방 잠들어\.[\s\S]*이 문장 속 표현/.test(faces), faces.replace(/\n/g, ' '));
  const c = cards.filter({ hasText: '스르르 잠들다' });
  await c.tap();
  check('탭하면 영어', (await c.getAttribute('data-open')) === '1' && /drift off/.test(await c.innerText()) && (await page.getByTestId('note-flip-count').innerText()) === '1');
  // 3단 랜덤 변형 미션 · 힌트 예문
  const li = page.locator('li', { has: c });
  const mission = li.getByTestId('note-flip-mission');
  const combo = async () => ({ pattern: await mission.getAttribute('data-pattern'), link: await mission.getAttribute('data-link'), form: await mission.getAttribute('data-form'), tense: await mission.getAttribute('data-tense') });
  const m1 = await combo();
  const PATTERNS = ['want to', 'like to', 'need to', 'have to', 'used to', 'try to', 'be going to', 'be able to', 'be ~ing', 'be supposed to', 'be used to'];
  check(
    '정답을 보면 3단 미션 배지 (시제·형태 / 필수 패턴 / 연결고리·문장 조합)',
    PATTERNS.includes(m1.pattern) && ['if', 'when', 'before / after', 'although, even though', 'because'].includes(m1.link) && ['현재', '과거', '미래', '조동사'].includes(m1.tense) && ['평서문', '부정문', '의문문', '육하원칙 의문문'].includes(m1.form) && /평서문 \+ (평서문|부정문)|의문문 \+ 평서문/.test(await li.getByTestId('note-flip-mission-link').innerText()),
    JSON.stringify(m1),
  );
  check('몰입 안내 + 🎭 상황극 태그', /오늘의 일기처럼, 실제로 나에게 있었던 일로 한 문장만 말해 보세요/.test(await li.innerText()) && /🎭 .+듯이/.test(await li.getByTestId('note-flip-situation').innerText()));
  check('가린 카드에는 미션 없음', (await page.getByTestId('note-flip-mission').count()) === 1);
  await li.getByTestId('note-flip-mission-next').tap();
  const m2 = await combo();
  check('↻ 다른 조합 → 필수 패턴이 다른 새 조합', PATTERNS.includes(m2.pattern) && m2.pattern !== m1.pattern, `${m1.pattern} → ${m2.pattern}`);
  check('힌트 예문은 눌러야 보임', (await li.getByTestId('note-flip-example').count()) === 0);
  await li.getByTestId('note-flip-example-toggle').tap();
  const fixedParts = await li.getByTestId('note-flip-example-fixed').allInnerTexts();
  const slots = await li.getByTestId('note-flip-example-slot').allInnerTexts();
  const fixedStyle = await li.getByTestId('note-flip-example-fixed').first().evaluate((el) => ({ w: getComputedStyle(el).fontWeight, c: getComputedStyle(el).color }));
  const slotStyle = await li.getByTestId('note-flip-example-slot').first().evaluate((el) => getComputedStyle(el).fontWeight);
  check('힌트 예문: 완성형 문장 + 한국어 · 연결고리가 뼈대에 들어 있음', fixedParts.length >= 2 && slots.length >= 1 && (await li.getByTestId('note-flip-example-ko').innerText()).length > 3 && fixedParts.some((f) => m2.link.split(/\s*[/,]\s*/).includes(f.toLowerCase())), `${fixedParts.join('|')} / ${slots.join('|')}`);
  check('뼈대는 굵은 빨간 글씨, 바꿔 끼울 부분은 [ ] 기본 글씨', Number(fixedStyle.w) >= 700 && /rgb\(217, 45, 32\)/.test(fixedStyle.c) && Number(slotStyle) < 600 && slots.every((t) => /^\[.+\]$/.test(t)), `${JSON.stringify(fixedStyle)} / ${slotStyle}`);
  check('안내: 강조된 틀은 그대로, [ ] 부분을 바꿔 말하기', /강조된 틀은 그대로 두고, \[ \] 부분을/.test(await li.getByTestId('note-flip-example').innerText()));
  const src = li.getByTestId('note-flip-example-source');
  check('내 청크: 그 표현으로 만든 대화문 속 줄을 원문 예문으로', (await src.count()) === 1 && /drift off/i.test(await src.innerText()), (await src.count()) ? await src.innerText() : '없음');
  await page.screenshot({ path: `${SHOTS}/notebook-03-flip.png` });
  const gc = cards.filter({ hasText: '간단히 먹다' });
  await gc.tap();
  const gli = page.locator('li', { has: gc });
  await gli.getByTestId('note-flip-example-toggle').tap();
  check('북마크: 저장한 줄을 원문 예문으로', /Want to grab a bite after work\?[\s\S]*퇴근하고 간단히 뭐 먹을래\?/.test(await gli.getByTestId('note-flip-example-source').innerText()));
  await c.tap();
  check('카드를 다시 가리면 미션·예문도 접힘', (await li.getByTestId('note-flip-mission').count()) === 0);

  // ── 5. ✍️ 내가 모은 표현: 비슷한 표현 · ✏️ · 🗑 ──
  await page.getByTestId('note-tab-mine').tap();
  await page.getByTestId('collected').waitFor();
  const row = (t) => page.getByTestId('collected-row').filter({ has: page.getByTestId('collected-en').getByText(t, { exact: true }) });
  check('내 청크 + 북마크가 한 목록에 (출처 표시)', (await row('I drift off').getAttribute('data-source')) === 'bookmark' && (await row('drift off').getAttribute('data-source')) === 'mine');
  const gRows = page.getByTestId('collected-row').filter({ has: page.getByTestId('collected-en').getByText('grab a bite', { exact: true }) });
  const gBm = (await activeBookmarks(page)).find((b) => b.text === 'grab a bite');
  const usage1 = (await meta(page, 'poolUsage'))?.items?.['grab a bite'] ?? null;
  check('예전에 겹쳐 있던 내 청크·북마크 같은 표현 → 북마크 하나로 (빈 뜻 채움 · 복습 단계 · 사용 기록 그대로)', (await gRows.count()) === 1 && (await gRows.getAttribute('data-source')) === 'bookmark' && !(await activeChunks(page)).some((c) => c.en === 'grab a bite') && gBm?.meaningKo === '간단히 먹다' && gBm?.level === 2 && JSON.stringify(usage1) === JSON.stringify(usage0), JSON.stringify({ usage0: usage0?.count, usage1: usage1?.count }));
  check('비슷한 표현 알림: I drift off ↔ drift off', /drift off/.test(await row('I drift off').getByTestId('collected-similar').innerText()) && /I drift off/.test(await row('drift off').getByTestId('collected-similar').innerText()));
  await page.screenshot({ path: `${SHOTS}/notebook-04-collected.png` });
  // 오타 고치기 (내 청크)
  await row('call it a dya').getByTestId('collected-edit').tap();
  await page.getByTestId('collected-edit-en').fill('call it a day');
  await page.getByTestId('collected-edit-save').tap();
  await row('call it a day').waitFor();
  const fixed = (await activeChunks(page)).find((c) => c.en === 'call it a day');
  check('✏️ 내 청크 고치기 (뜻은 그대로)', !!fixed && fixed.ko === '오늘은 여기까지 하다' && !(await activeChunks(page)).some((c) => c.en === 'call it a dya'));
  // 북마크 정리: I drift off → drift off + 뜻
  const review0 = (await activeBookmarks(page)).find((b) => b.text === 'I drift off').review;
  await row('I drift off').getByTestId('collected-edit').tap();
  await page.getByTestId('collected-edit-en').fill('drift off');
  await page.getByTestId('collected-edit-ko').fill('스르르 잠들다');
  await page.getByTestId('collected-edit-save').tap();
  await page.getByTestId('collected-edit-save').waitFor({ state: 'detached' });
  const bms = await activeBookmarks(page);
  const moved = bms.find((b) => b.text === 'drift off');
  check('✏️ 북마크 고치기: 주어 뺀 뼈대 + 뜻, 복습 일정 그대로, 줄 속 위치 다시', !!moved && !bms.some((b) => b.text === 'I drift off') && moved.meaningKo === '스르르 잠들다' && moved.start === 2 && JSON.stringify(moved.review) === JSON.stringify(review0));
  check('고친 뒤 비슷한 표현 알림이 사라짐', (await page.getByTestId('collected-similar').count()) === 0);
  check('고쳐서 내 청크와 같아지면 북마크 하나로 자동 합침 (내 청크 drift off 빠짐)', !(await activeChunks(page)).some((c) => c.en === 'drift off') && (await page.getByTestId('collected-row').filter({ has: page.getByTestId('collected-en').getByText('drift off', { exact: true }) }).count()) === 1 && (await page.getByText('북마크 하나로 합쳤어요').count()) >= 1);
  // 겹치는 것 지우기: 확인 먼저
  const before = await page.getByTestId('collected-row').count();
  const bmRow = page.locator('[data-testid="collected-row"][data-source="bookmark"]').filter({ hasText: 'drift off' });
  await bmRow.getByTestId('collected-del').tap();
  await page.getByRole('alertdialog').waitFor();
  await page.getByRole('alertdialog').getByRole('button', { name: '취소' }).tap();
  check('🗑 지우기는 확인을 먼저 묻고, 취소하면 그대로', (await page.getByTestId('collected-row').count()) === before);
  await bmRow.getByTestId('collected-del').tap();
  await page.getByRole('alertdialog').getByRole('button', { name: '지우기' }).tap();
  check('확인하면 지움 (북마크는 표시만 남김)', await waitFor(async () => (await page.getByTestId('collected-row').count()) === before - 1 && !(await activeBookmarks(page)).some((b) => b.text === 'drift off')));

  // ── 6. 홈 🃏 → 표현 노트 뒤집기 바로 열림 ──
  await page.goto(`${BASE}/`);
  await page.getByTestId('home-flip').waitFor();
  check('홈 오늘의 코스: 표현이 모이면 첫 코스 = 🃏 1분 뒤집기 (큰 시작 버튼)', (await page.getByTestId('course-open').getAttribute('data-step')) === 'flip' && (await page.getByTestId('home-flip').boundingBox()).height >= 44);
  await page.getByTestId('home-flip').tap();
  await page.waitForURL(/\/expressions\?flip=1/);
  await page.getByTestId('note-flip').waitFor();
  check('홈 🃏 → 표현 노트 뒤집기 카드가 바로 열림', (await page.getByTestId('note-flip-card').count()) >= 1 && (await page.getByTestId('note-flip-toggle').getAttribute('aria-pressed')) === 'true');
  check('아직 다 안 뒤집으면 완료 표시 없음', (await page.getByTestId('note-flip-done').count()) === 0);
  const flipCount = await page.getByTestId('note-flip-card').count();
  for (let i = 0; i < flipCount; i++) {
    const c = page.getByTestId('note-flip-card').nth(i);
    if ((await c.getAttribute('data-open')) !== '1') await c.tap();
  }
  await page.getByTestId('note-flip-done').waitFor();
  check('카드를 모두 한 번씩 뒤집으면 ‘✓ 다 봤어요’ · 오늘의 코스 1분 뒤집기 완료', (await page.getByTestId('note-flip-complete').count()) === 1 && /1분 뒤집기.*완료/.test(await page.getByTestId('note-flip-done').innerText()));
  await page.getByTestId('note-flip-next').tap();
  await page.getByTestId('course').waitFor();
  check('홈으로 돌아가면 1분 뒤집기 ✓ · 다음 코스가 열림', await waitFor(async () => (await page.getByTestId('course-step-flip').getAttribute('data-status')) === 'done' && (await page.getByTestId('course-open').getAttribute('data-step')) !== 'flip'));
  check('AI 요청 0회 (테스트 준비용 대화문 만들기 1회 뒤로)', aiCalls.length === aiBase, aiCalls.slice(aiBase).join(', '));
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
