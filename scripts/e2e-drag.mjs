/**
 * 드래그 E2E — 대화문·암기 화면에서 영어를 드래그해도 단어가 ✗(빨간 표시)되지 않고 북마크 저장 버튼이 바로 뜨는지
 * 마우스(컴퓨터)는 진짜 마우스 드래그, 터치(아이패드)는 톡 누름이 여전히 동작하는지 확인
 * 사용법: npm run build && node scripts/e2e-drag.mjs (외부 호출 없음)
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
const PORT = 4233;
const BASE = `http://localhost:${PORT}`;

function startServer() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], {
    stdio: 'pipe',
    // ACCESS_CODE를 넣지 않음 = 내 컴퓨터 로컬 모드 (접근 코드 검사 없음)
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ACCESS_CODE')), YOUTUBE_API_KEY: '', YOUTUBE_API_MOCK: '1', AI_GEMINI_MOCK: '1', GEMINI_API_KEY: '', YOUTUBE_QUOTA_FILE: join(tmpdir(), `mes-e2e-drag-quota-${process.pid}.json`) },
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

const NOW = '2026-12-01T09:00:00.000Z';
const DIALOGUE = {
  id: 'dlg1', kind: 'combined', videoId: null, sourceVideoIds: ['v1'], orderInVideo: 1, title: 'Day 11 · 커피가 필요해', situation: '피곤한 동료와의 대화', expressionIds: [], generatedBy: 'ai', isFavorite: false, sourceDays: [11],
  createdAt: NOW, updatedAt: NOW,
  lines: [
    { id: 'l1', order: 1, speaker: 'A', korean: '지금 커피 한 잔이 정말 필요해.', segments: [{ kind: 'connector', text: 'I' }, { kind: 'key', text: 'could really use', learningItemId: 'li1' }, { kind: 'connector', text: 'a cup of coffee right now.' }] },
    { id: 'l2', order: 2, speaker: 'B', korean: '우리 커피 다 떨어졌어.', segments: [{ kind: 'connector', text: 'We' }, { kind: 'key', text: 'ran out of', learningItemId: 'li2' }, { kind: 'connector', text: 'coffee this morning.' }] },
    { id: 'l3', order: 3, speaker: 'A', korean: '그럼 나가서 좀 사 오자.', segments: [{ kind: 'connector', text: "Then let's" }, { kind: 'key', text: 'go grab', learningItemId: 'li3' }, { kind: 'connector', text: 'some.' }] },
  ],
  chunkUsages: [
    { learningItemId: 'li1', kind: 'core', expressionId: 'e1', text: 'could use', usedAs: 'could really use', dayNumber: 11, videoId: 'v1', meaningInContext: '~이 필요하다', nuance: '', whyUsed: '', example: { en: 'I could use some help with this report.', ko: '이 보고서 좀 도와주면 좋겠어.' } },
    { learningItemId: 'li2', kind: 'core', expressionId: 'e2', text: 'run out of', usedAs: 'ran out of', dayNumber: 11, videoId: 'v1', meaningInContext: '~이 다 떨어지다', nuance: '', whyUsed: '', example: { en: 'We ran out of milk again.', ko: '우리 우유가 또 떨어졌어.' } },
    { learningItemId: 'li3', kind: 'core', expressionId: 'e3', text: 'go grab', usedAs: 'go grab', dayNumber: 11, videoId: 'v1', meaningInContext: '가서 ~을 사 오다', nuance: '', whyUsed: '', example: { en: "Let's go grab lunch.", ko: '점심 먹으러 가자.' } },
  ],
};
const li = (id, parts, examples) => ({ id, kind: 'chunk', expressionId: `e${id.slice(2)}`, videoId: 'v1', sourceType: 'day', dayNumber: 11, dialogueId: null, sourceText: null, timestampSec: null, onScreen: false, origin: 'ai_extracted', status: 'confirmed', extractionDraftId: null, legacyKeySentenceId: null, createdAt: NOW, updatedAt: NOW, chunk: { meaningInSentence: '', nuance: '', usage: '', comparison: '', parts, examples } });
const ITEMS = [
  li('li1', ['could', 'use'], [{ en: 'You look like you could use a nap.', ko: '너 낮잠이 필요해 보여.' }]),
  li('li2', ['out of'], [{ en: 'The printer ran out of paper.', ko: '프린터 종이가 다 떨어졌어.' }]),
  li('li3', ['go grab'], [{ en: 'Do you want to go grab a coffee?', ko: '커피 한잔하러 갈래?' }]),
];

const seed = (page) =>
  page.evaluate(
    ({ DIALOGUE, ITEMS, NOW }) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['videos', 'dialogues', 'learningItems'], 'readwrite');
          tx.objectStore('videos').add({ id: 'v1', createdAt: NOW, updatedAt: NOW, playlistId: null, youtubeVideoId: 'eNODHkrNuDA', title: '[Day 11] 필요해 I need 말고', url: null, thumbnailUrl: null, durationSec: null /* 길이 모름 + 길이 조회 막음 → Gemini 번호 문장 찾기 안 함 (AI 요청은 북마크 예문·봐 주기만인지 확인) */, orderIndex: 0, randomOrderKey: 0, status: 'learning', completedAt: null, sources: [{ kind: 'manual', addedAt: NOW }], channelTitle: null, captionCheck: null, metadataSource: 'manual' });
          tx.objectStore('dialogues').add(DIALOGUE);
          ITEMS.forEach((i) => tx.objectStore('learningItems').add(i));
          tx.oncomplete = () => (db.close(), resolve(true));
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      }),
    { DIALOGUE, ITEMS, NOW },
  );

const results2 = results;
async function dragOver(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
  await page.mouse.up();
}
const box = async (loc) => {
  const b = await loc.boundingBox();
  return { l: { x: b.x + 2, y: b.y + b.height / 2 }, r: { x: b.x + b.width - 2, y: b.y + b.height / 2 } };
};
const barText = async (page) => {
  await page.getByTestId('bookmark-bar').waitFor({ timeout: 2000 }).catch(() => undefined);
  return (await page.getByTestId('bookmark-preview').textContent().catch(() => '')) ?? '';
};
const clearSel = (page) => page.evaluate(() => window.getSelection()?.removeAllRanges());

const server = await startServer();
const browser = await chromium.launch();
const errors = [];
try {
  // ── 컴퓨터(마우스) ──
  const ctx = await browser.newContext({ ...devices['Desktop Chrome'] });
  await ctx.route(/^https:\/\/(i\.ytimg\.com|www\.youtube(-nocookie)?\.com)\//, (r) => r.fulfill({ status: 200, body: '' }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));
  await page.goto(`${BASE}/settings`);
  await page.locator('main').first().waitFor();
  await page.waitForTimeout(400);
  await seed(page);

  check('문서 전체 맞춤법 검사 꺼짐 (html spellcheck=false)', (await page.evaluate(() => document.documentElement.spellcheck)) === false);

  // 1) 대화문 보기 화면: 노란 핵심 Chunk 위에서 시작하는 드래그
  await page.goto(`${BASE}/dialogues/dlg1`);
  const l1 = page.locator('#dl-l1 [data-bm-en]');
  await l1.waitFor();
  const core = await box(page.getByTestId('core-mark').first());
  const lb = await box(l1);
  await dragOver(page, core.l, lb.r);
  const p1 = await barText(page);
  check('대화문: 마우스 드래그 → 바로 "북마크 문장으로 저장"', p1.includes('could really use') && p1.includes('coffee'), `"${p1}"`);
  await page.screenshot({ path: `${SHOTS}/drag-01-dialogue.png` });
  await clearSel(page);

  // 2) 암기 2단계: 정답 공개 후 '틀렸으면 누르는' 단어 위에서 드래그
  await page.goto(`${BASE}/dialogues/dlg1/memorize`);
  await page.getByTestId('memorize-page').waitFor();
  await page.getByTestId('step-2').click();
  await page.getByTestId('reveal-all').click();
  const word = page.getByTestId('markable-word').first();
  await word.waitFor();
  const wb = await box(word);
  await dragOver(page, wb.l, wb.r); // 한 단어 안에서 드래그 (예전엔 '누름'으로 처리돼 ✗ 표시됐음)
  await page.waitForTimeout(400);
  check('암기: 단어 하나 안에서 드래그해도 ✗ 표시 안 됨', (await page.getByTestId('marked-word').count()) === 0);
  const p2 = await barText(page);
  check('암기: 단어 드래그 → 북마크 저장 버튼', p2.length > 0, `"${p2}"`);
  await clearSel(page);

  const line = page.getByTestId('memorize-line').first();
  const lineB = await box(line);
  await dragOver(page, wb.l, lineB.r); // 단어에서 시작해 줄 끝까지
  await page.waitForTimeout(400);
  const p3 = await barText(page);
  check('암기: 단어에서 줄 끝까지 드래그 → ✗ 없음 · 저장 버튼에 고른 영어', (await page.getByTestId('marked-word').count()) === 0 && p3.includes('coffee'), `"${p3}"`);
  await page.screenshot({ path: `${SHOTS}/drag-02-memorize.png` });
  await page.getByTestId('bookmark-save').click();
  await page.waitForTimeout(400);
  check('암기: 드래그 저장 후 버튼 사라짐', (await page.getByTestId('bookmark-bar').count()) === 0);
  await clearSel(page);

  // 3) 빈칸 위 드래그는 정답을 열지 않음, 톡 누르면 열림
  await page.getByTestId('step-3').click();
  await page.waitForTimeout(400);
  const blanksBefore = await page.getByTestId('blank').count();
  const bb = await box(page.getByTestId('blank').first());
  await dragOver(page, bb.l, { x: bb.r.x + 60, y: bb.r.y });
  await page.waitForTimeout(300);
  const blanksAfterDrag = await page.getByTestId('blank').count();
  check('빈칸에서 시작한 드래그는 정답을 열지 않음', blanksAfterDrag === blanksBefore, `${blanksBefore} → ${blanksAfterDrag}`);
  await clearSel(page);
  await page.getByTestId('blank').first().click();
  await page.waitForTimeout(200);
  check('빈칸을 톡 누르면 정답 공개 (기존 동작 유지)', (await page.getByTestId('blank').count()) === blanksAfterDrag - 1, `${blanksAfterDrag} → ${await page.getByTestId('blank').count()}`);

  // 4) 진짜 클릭은 여전히 ✗ 표시 — 물결 밑줄 없이
  await page.getByTestId('step-2').click();
  await page.getByTestId('reveal-all').click();
  await page.getByTestId('markable-word').first().click();
  await page.getByTestId('marked-word').first().waitFor();
  const deco = await page.getByTestId('marked-word').first().evaluate((el) => getComputedStyle(el).textDecorationLine + '/' + getComputedStyle(el).textDecorationStyle);
  check('클릭은 그대로 ✗ 표시 · 빨간 물결 밑줄 없음', !deco.startsWith('underline') || !deco.endsWith('wavy'), deco);
  check('암기 영어 줄 spellcheck=false', (await page.getByTestId('memorize-line').first().evaluate((el) => el.spellcheck)) === false);
  await page.screenshot({ path: `${SHOTS}/drag-03-marked.png` });
  await ctx.close();

  // ── 아이패드(터치) ──
  const ictx = await browser.newContext({ ...devices['iPad (gen 7)'] });
  await ictx.route(/^https:\/\/(i\.ytimg\.com|www\.youtube(-nocookie)?\.com)\//, (r) => r.fulfill({ status: 200, body: '' }));
  const ip = await ictx.newPage();
  ip.on('pageerror', (e) => errors.push(`ipad pageerror: ${e.message}`));
  await ip.goto(`${BASE}/settings`);
  await ip.locator('main').first().waitFor();
  await ip.waitForTimeout(400);
  await seed(ip);
  await ip.goto(`${BASE}/dialogues/dlg1/memorize`);
  await ip.getByTestId('memorize-page').waitFor();
  await ip.getByTestId('step-2').tap();
  await ip.getByTestId('reveal-all').tap();
  // 길게 눌러 고른 것과 같은 선택 (단어 span 안의 글자도 고를 수 있어야 함)
  const raw = await ip.evaluate(() => {
    const el = document.querySelector('[data-testid="memorize-line"]');
    const w = document.querySelector('[data-testid="markable-word"]');
    const r = document.createRange();
    r.setStart(w.firstChild, 0);
    r.setEnd(el.lastChild.firstChild ?? el.lastChild, (el.lastChild.textContent ?? '').length);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
    return { sel: s.toString(), us: getComputedStyle(w).userSelect || getComputedStyle(w).webkitUserSelect };
  });
  const p4 = await barText(ip);
  check('아이패드: 단어 글자를 선택할 수 있음 (user-select: text)', raw.us === 'text', raw.us);
  check('아이패드: 길게 눌러 선택 → 저장 버튼 바로 뜸', p4.includes('coffee'), `"${p4}"`);
  await ip.evaluate(() => window.getSelection()?.removeAllRanges());
  await ip.waitForTimeout(800);
  await ip.getByTestId('markable-word').first().tap();
  await ip.getByTestId('marked-word').first().waitFor({ timeout: 2000 }).catch(() => undefined);
  check('아이패드: 단어를 톡 누르면 ✗ 표시 (기존 기능 유지)', (await ip.getByTestId('marked-word').count()) > 0);
  await ip.screenshot({ path: `${SHOTS}/drag-04-ipad.png` });
  await ictx.close();
} catch (e) {
  check('예외 없이 끝남', false, String(e?.stack ?? e));
} finally {
  await browser.close();
  server.kill();
}
check('콘솔 오류 없음', errors.length === 0, errors.join(' | '));
const bad = results2.filter((r) => !r.ok);
console.log(`\n${results2.length - bad.length}/${results2.length} 통과`);
process.exit(bad.length ? 1 : 0);
