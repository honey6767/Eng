/**
 * Day 1~100 '기존 자료 보관하고 새로 만들기' E2E (Playwright, 새 임시 프로필, 가짜 YouTube·가짜 Gemini — 실제 Google 호출 없음)
 * 사용법: npm run build && node scripts/e2e-day-rebuild.mjs
 *
 * Day 2 형태(사용자 문장 2개로 만든 기존 자료 + 암기 진도 + 복습 기록)에서
 * - 확인 창(보관될 자료·새 재료·같은 문장 경고) → 취소하면 아무 변화 없음 → 진행하면 새 자료(번호 문장 5 + 직접 1) 생성, 기존 자료는 보관 표시만
 * - 현재 자료·보관 자료 화면 구분, 보관 자료는 오늘 복습에서 빠짐, 보관 자료 암기 연습 가능(진도는 그 대화문에만)
 * - 되돌리기 확인 창(어느 쪽이 현재 자료가 되는지) → 되돌리기 → 다시 보관하고 새로 만들기는 새 작업 id·새 variant
 * - 문장·학습 항목·진도·복습 기록은 지워지거나 바뀌지 않음 (추가와 보관 표시만)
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
const PORT = 4214;
const BASE = `http://localhost:${PORT}`;

function startServer() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], {
    stdio: 'pipe',
    env: { ...process.env, YOUTUBE_API_KEY: '', YOUTUBE_API_MOCK: '1', AI_GEMINI_MOCK: '1', GEMINI_API_KEY: '', YOUTUBE_QUOTA_FILE: join(tmpdir(), `mes-e2e-dayrb-quota-${process.pid}.json`) },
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
const canon = (v) => (v && typeof v === 'object' ? (Array.isArray(v) ? v.map(canon) : Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]))) : v);
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

const dumpDb = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('my-english-study');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const names = [...db.objectStoreNames];
          const out = { version: db.version, tables: {} };
          const tx = db.transaction(names, 'readonly');
          let left = names.length;
          for (const n of names) {
            const r = tx.objectStore(n).getAll();
            r.onsuccess = () => {
              out.tables[n] = r.result;
              if (--left === 0) {
                db.close();
                resolve(out);
              }
            };
          }
        };
      }),
  );

const NOW = '2026-11-19T01:00:00.000Z';
/** 자체 제작 예문 (실제 영상 문장 아님) */
const NUMBERED = [
  'I could really go for a bowl of hot noodles tonight.',
  'We could go for a short walk after the meeting.',
  "It's so cold in here. I could go for a warm cup of tea.",
  'My brother could go for a quiet weekend at the beach.',
  'I skipped breakfast this morning. I could seriously go for a sandwich.',
];
const U2 = 'I could go for a hand with these boxes.';
const SUBS = ["Today's expression is could go for.", "이 표현은 '~가 당기다'라는 느낌이에요.", "Okay, let's practice some examples.", ...NUMBERED.map((s, i) => `${i + 1}. ${s}`), ...NUMBERED, 'See you tomorrow!'];

const seed = (page) =>
  page.evaluate(
    ({ now, numbered, u2, subs }) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['videos', 'transcripts', 'keySentences', 'expressions', 'learningItems', 'dialogues', 'dialogueProgress', 'reviewStates', 'appMeta'], 'readwrite');
          tx.objectStore('videos').add({ id: 'd2', createdAt: now, updatedAt: now, playlistId: null, youtubeVideoId: 'dayTwoRb002', title: '[Day 2] could go for', url: null, thumbnailUrl: null, durationSec: 300, orderIndex: 0, randomOrderKey: 0.1, status: 'in_progress', completedAt: null, sources: [{ kind: 'manual', addedAt: now }], channelTitle: null, captionCheck: null, metadataSource: 'manual' });
          tx.objectStore('transcripts').add({ id: 'tr-d2', createdAt: now, updatedAt: now, videoId: 'd2', source: 'ai_transcription', status: 'success', rawText: '', segments: subs.map((text, j) => ({ startSec: j * 4, endSec: j * 4 + 3, text })) });
          const ks = (id, order, english, origin, extra = {}) => ({ id, createdAt: now, updatedAt: now, videoId: 'd2', order, english, korean: '', expressionIds: [], situation: '', timestampSec: null, status: 'not_started', correctCount: 0, wrongCount: 0, origin, ...extra });
          tx.objectStore('keySentences').add(ks('u1', 1, numbered[1], 'transcript', { status: 'learning', correctCount: 4, wrongCount: 1 }));
          tx.objectStore('keySentences').add(ks('u2', 2, u2, 'manual'));
          tx.objectStore('expressions').add({ id: 'ex-old', createdAt: now, updatedAt: now, normalizedKey: 'could go for (old)', text: 'could go for', meaningKo: '~가 당기다', sourceRefs: [{ videoId: 'd2' }], isFavorite: false, isMarkedDifficult: false, origin: 'ai_extracted' });
          tx.objectStore('learningItems').add({ id: 'li-core-req2', createdAt: now, updatedAt: now, expressionId: 'ex-old', videoId: 'd2', sourceType: 'day', dayNumber: 2, kind: 'core', dialogueId: null, sourceText: numbered[1], timestampSec: null, onScreen: false, origin: 'ai_extracted', status: 'confirmed', extractionDraftId: null, legacyKeySentenceId: null, sentenceId: 'u1', contentRequestId: 'req2', selected: true, chunk: { meaningInSentence: '', nuance: '', usage: '', comparison: '', examples: [], parts: ['could', 'go', 'for'] } });
          tx.objectStore('dialogues').add({ id: 'dlg-day-req2', createdAt: now, updatedAt: now, kind: 'original', videoId: 'd2', sourceVideoIds: [], orderInVideo: 1, title: '기존 Day 2 대화문', situation: '기존', lines: [{ id: 'l1', order: 1, speaker: 'A', english: numbered[1], korean: '산책 가자.', segments: [{ kind: 'connector', text: numbered[1] }], sourceSentenceId: 'u1' }, { id: 'l2', order: 2, speaker: 'B', english: u2, korean: '상자 좀 도와줘.', segments: [{ kind: 'connector', text: u2 }], sourceSentenceId: 'u2' }], expressionIds: [], generatedBy: 'ai', isFavorite: true, sourceDays: [2] });
          tx.objectStore('dialogueProgress').add({ id: 'dlg-day-req2', dialogueId: 'dlg-day-req2', currentStep: 3, highestCompletedStep: 2, stepResults: [], memorized: false, memorizedAt: null, blankMastery: {}, updatedAt: now });
          tx.objectStore('reviewStates').add({ id: 'dialogue:dlg-day-req2', createdAt: now, updatedAt: now, itemType: 'dialogue', itemId: 'dlg-day-req2', correctCount: 2, wrongCount: 0, lastResult: 'easy', lastStudiedAt: '2026-11-01T00:00:00.000Z', nextReviewAt: '2026-11-02T00:00:00.000Z', weakness: 10, streak: 2, intervalIndex: 2, reviewCount: 2 });
          tx.objectStore('reviewStates').add({ id: 'sentence:u1', createdAt: now, updatedAt: now, itemType: 'sentence', itemId: 'u1', correctCount: 4, wrongCount: 1, lastResult: 'easy', lastStudiedAt: '2026-11-01T00:00:00.000Z', nextReviewAt: '2026-11-02T00:00:00.000Z', weakness: 20, streak: 1, intervalIndex: 1, reviewCount: 3 });
          // Day 12: 예전 방식 자료(저장된 AI 원문 문장 1번 + 요청 기록 없는 Day 대화문) + 자막에는 저장 안 된 번호 문장 2·3번
          tx.objectStore('videos').add({ id: 'd12', createdAt: now, updatedAt: now, playlistId: null, youtubeVideoId: 'dayTwelveRb', title: '[Day 12] 예전 자료', url: null, thumbnailUrl: null, durationSec: 300, orderIndex: 1, randomOrderKey: 0.2, status: 'in_progress', completedAt: null, sources: [{ kind: 'manual', addedAt: now }], channelTitle: null, captionCheck: null, metadataSource: 'manual' });
          tx.objectStore('transcripts').add({ id: 'tr-d12', createdAt: now, updatedAt: now, videoId: 'd12', source: 'ai_transcription', status: 'success', rawText: '', segments: ['1. I could go for a hand.', '2. Unsaved subtitle sentence number two.', '3. Unsaved subtitle sentence number three.'].map((text, j) => ({ startSec: j * 4, endSec: j * 4 + 3, text })) });
          tx.objectStore('keySentences').add({ ...ks('ai12-1', 101, 'I could go for a hand.', 'ai_extracted', { aiNumber: 1, contentRequestId: 'oldreq12' }), videoId: 'd12' });
          tx.objectStore('dialogues').add({ id: 'dlg-day-oldreq12', createdAt: now, updatedAt: now, kind: 'original', videoId: 'd12', sourceVideoIds: [], orderInVideo: 1, title: '예전 Day 12 대화문', situation: '예전', lines: [{ id: 'm1', order: 1, speaker: 'A', english: 'I could go for a hand.', korean: '도움이 필요해.', segments: [{ kind: 'connector', text: 'I could go for a hand.' }], sourceSentenceId: 'ai12-1' }, { id: 'm2', order: 2, speaker: 'B', english: 'Sure.', korean: '그래.', segments: [{ kind: 'connector', text: 'Sure.' }] }], expressionIds: [], generatedBy: 'ai', isFavorite: false, sourceDays: [12] });
          // 일반 영상: AI가 만든 대화문 (Day 아님) — '현재 자료' 배지가 붙지 않아야 함
          tx.objectStore('videos').add({ id: 'gen1', createdAt: now, updatedAt: now, playlistId: null, youtubeVideoId: 'generalRb01', title: 'Small talk at lunch', url: null, thumbnailUrl: null, durationSec: 300, orderIndex: 2, randomOrderKey: 0.3, status: 'in_progress', completedAt: null, sources: [{ kind: 'manual', addedAt: now }], channelTitle: null, captionCheck: null, metadataSource: 'manual' });
          tx.objectStore('dialogues').add({ id: 'dlg-gen1', createdAt: now, updatedAt: now, kind: 'original', videoId: 'gen1', sourceVideoIds: [], orderInVideo: 1, title: '점심 잡담 대화문', situation: '점심', lines: [{ id: 'g1', order: 1, speaker: 'A', english: 'Want to grab lunch?', korean: '점심 먹을래?', segments: [{ kind: 'connector', text: 'Want to grab lunch?' }] }, { id: 'g2', order: 2, speaker: 'B', english: 'Sounds good.', korean: '좋아.', segments: [{ kind: 'connector', text: 'Sounds good.' }] }], expressionIds: [], generatedBy: 'ai', isFavorite: false });
          tx.objectStore('appMeta').put({ key: 'aiTasks', value: { 'dayuser:d2': { requestId: 'req2', body: { task: 'daypack', sentences: [{ number: 1, text: numbered[1] }, { number: 2, text: u2 }] }, status: 'applied', startedAt: now, updatedAt: now, resultText: null, error: null } } });
          tx.oncomplete = () => {
            db.close();
            resolve(true);
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { now: NOW, numbered: NUMBERED, u2: U2, subs: SUBS },
  );

async function waitFor(fn, tries = 120, ms = 500) {
  for (let i = 0; i < tries; i++) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, ms));
  }
  return false;
}
const visible = (loc, timeout = 5000) => loc.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);
const forVideo = (db, table, videoId) => (db.tables[table] ?? []).filter((r) => r.videoId === videoId);
const BOOKKEEPING = new Set(['prepState', 'studyQueue']);
const dataTables = (db) => ({ ...db.tables, appMeta: (db.tables.appMeta ?? []).filter((m) => !BOOKKEEPING.has(m.key)) });
const ARCHIVE = ['archivedAt', 'archivedBy', 'replacedById'];
const strip = (d) => Object.fromEntries(Object.entries(d).filter(([k]) => !ARCHIVE.includes(k)));
/** 오늘 복습 화면에서 기존 Day 2 대화문 줄 수 (앱 기본 예시 대화문은 세지 않음) */
const day2DueRows = async (page) => (await page.getByTestId('review-due-row').allTextContents()).filter((t) => t.includes('기존 Day 2 대화문')).length;
const tasksOf = (db) => (db.tables.appMeta ?? []).find((m) => m.key === 'aiTasks')?.value ?? {};

async function main() {
  const server = await startServer();
  const browser = await chromium.launch();
  const errors = [];
  const sends = [];
  try {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    await ctx.route(/^https:\/\/(i\.ytimg\.com|www\.youtube(-nocookie)?\.com)\//, (r) => r.fulfill({ status: 200, body: '' }));
    ctx.on('response', async (r) => {
      if (!r.url().endsWith('/api/ai/extract')) return;
      const b = JSON.parse(r.request().postData() || '{}');
      const j = await r.json().catch(() => ({}));
      sends.push({ task: b.task ?? 'extract', body: b, key: r.request().headers()['idempotency-key'], status: r.status(), state: j.state, interactionId: j.interactionId ?? null });
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));
    const dialog = () => page.getByRole('alertdialog');

    await page.goto(BASE);
    await page.locator('main').first().waitFor();
    await page.waitForTimeout(600);
    await seed(page);
    const before = await dumpDb(page);

    // 오늘 복습: 기존 자료가 복습 대상
    await page.goto(`${BASE}/review`);
    await page.getByTestId('review-page').waitFor();
    await page.waitForTimeout(500);
    const dueBefore = await day2DueRows(page);
    check('처음: 기존 Day 2 대화문이 오늘 복습에 있음', dueBefore === 1, `${dueBefore}개`);

    // ── 1. 확인 창 → 취소 ──
    await page.goto(`${BASE}/videos/d2?tab=sentences`);
    const start = page.getByTestId('day-rebuild-start');
    check('기존 자료가 있는 Day: "기존 자료 보관하고 새로 만들기" 버튼 · 같은 문장 경고(2번 문장·직접 넣은 문장)', (await visible(start, 8000)) && /같은 문장 2개/.test((await page.getByTestId('day-rebuild-same').textContent()) ?? ''));
    await start.click();
    await dialog().waitFor();
    const msg = (await dialog().textContent()) ?? '';
    check('확인 창: 보관될 자료(제목·문장 2개·암기 2/5단계)·새 재료(번호 5 + 직접 1)·같은 문장 경고·AI 1회', /기존 Day 2 대화문/.test(msg) && /문장 2개/.test(msg) && /암기 2\/5단계/.test(msg) && /영상 번호 문장 5개 \+ 직접 넣은 문장 1개/.test(msg) && /같은 문장 2개/.test(msg) && /AI 요청 1회/.test(msg), msg.slice(0, 120));
    await page.screenshot({ path: `${SHOTS}/dayrb-01-confirm.png`, fullPage: false });
    await dialog().getByRole('button', { name: '취소', exact: true }).click();
    await page.waitForTimeout(800);
    const afterCancel = await dumpDb(page);
    check('취소: 아무것도 바뀌지 않음 · 요청 0건', same(dataTables(before), dataTables(afterCancel)) && sends.filter((s) => s.task === 'daypack').length === 0);

    // ── 2. 진행 → 새 자료 ──
    await start.click();
    await dialog().getByRole('button', { name: '보관하고 새로 만들기', exact: true }).click();
    const madeOk = await waitFor(async () => forVideo(await dumpDb(page), 'dialogues', 'd2').length === 2 && (await page.getByTestId('day-rebuild-progress').count()) === 0, 120, 500);
    check('보관하고 새로 만들기 → 새 자료 저장', madeOk);
    const after1 = await dumpDb(page);
    const ds1 = forVideo(after1, 'dialogues', 'd2');
    const old1 = ds1.find((d) => d.id === 'dlg-day-req2');
    const new1 = ds1.find((d) => d.id !== 'dlg-day-req2');
    const oldBefore = forVideo(before, 'dialogues', 'd2')[0];
    check('기존 대화문: 보관 표시 3개만 추가 (내용 그대로)', !!old1?.archivedAt && old1.archivedBy === 'day_rebuild' && old1.replacedById === new1?.id && same(strip(old1), oldBefore));
    const dp1 = sends.filter((s) => s.task === 'daypack');
    const texts1 = dp1[0]?.body.sentences?.map((s) => s.text) ?? [];
    check('요청: 번호 문장 5개 + 직접 넣은 문장 1개, 원문 그대로 · variant 2', same(texts1, [...NUMBERED, U2]) && dp1[0]?.body.variant === 2, JSON.stringify(texts1).slice(0, 80));
    check('문장 2번은 기존 사용자 문장에 연결 (같은 문장 레코드 1개)', forVideo(after1, 'keySentences', 'd2').filter((s) => s.english === NUMBERED[1]).length === 1 && new1?.lines.some((l) => l.sourceSentenceId === 'u1'));
    check('기존 문장·학습 항목·진도·복습 기록·요청 기록 그대로 (추가만)', ['keySentences', 'learningItems'].every((t) => before.tables[t].every((r) => same(after1.tables[t].find((x) => x.id === r.id), r))) && same(after1.tables.dialogueProgress, before.tables.dialogueProgress) && same(after1.tables.reviewStates, before.tables.reviewStates) && same(tasksOf(after1)['dayuser:d2'], tasksOf(before)['dayuser:d2']));
    const jobKeys1 = Object.keys(tasksOf(after1)).filter((k) => k.startsWith('dayuser:d2#job:'));
    check('새 요청 기록은 작업 id 키 하나', jobKeys1.length === 1);

    // ── 3. 화면 구분 ──
    await page.reload();
    await page.getByTestId('day-material').waitFor();
    check('Day 자료 카드: 기존 저장 자료 6개 (현재 자료 = 새 자료)', (await page.getByTestId('day-saved-count').textContent())?.trim() === '기존 저장 자료 6개');
    check('원문·Chunk 탭: 현재 자료 대화문·원문 문장 카드에 "현재 자료" 배지', (await page.getByTestId('current-material-badge').count()) === 1 && (await page.getByTestId('current-material-sentences-badge').count()) === 1);
    const arch = page.getByTestId('archived-materials');
    check('이전 Day 자료(보관됨) 1개 표시', (await visible(arch)) && (await arch.getByTestId('archived-material').count()) === 1);
    await arch.locator('summary').click();
    const archText = (await arch.getByTestId('archived-material').textContent()) ?? '';
    check('보관 자료: 보관 배지·문장 2개·암기 진도·요청 때 번호 1·2', /보관된 자료/.test(archText) && /문장 2개/.test(archText) && /암기 2\/5단계/.test(archText) && archText.includes(`1. ${NUMBERED[1]}`) && archText.includes(`2. ${U2}`));
    await page.screenshot({ path: `${SHOTS}/dayrb-02-archived.png`, fullPage: true });
    await page.goto(`${BASE}/videos/d2?tab=dialogues`);
    const curDlg = page.getByTestId('day-dialogue');
    await visible(curDlg, 8000);
    check('대화문 탭: 현재 자료 배지 + 보관된 Day 대화문 묶음', /현재 자료/.test((await curDlg.first().textContent()) ?? '') && (await page.getByTestId('archived-dialogues').count()) === 1 && (await page.getByTestId('archived-day-dialogue').count()) === 1);

    // ── 4. 오늘 복습·보관 자료 암기 ──
    await page.goto(`${BASE}/review`);
    await page.getByTestId('review-page').waitFor();
    await page.waitForTimeout(500);
    check('보관 자료는 오늘 복습에서 빠짐 (복습 기록은 그대로)', (await day2DueRows(page)) === 0 && same((await dumpDb(page)).tables.reviewStates.filter((r) => r.id.includes('dlg-day-req2') || r.id === 'sentence:u1'), before.tables.reviewStates.filter((r) => r.id.includes('dlg-day-req2') || r.id === 'sentence:u1')));
    await page.goto(`${BASE}/dialogues/dlg-day-req2/memorize`);
    check('보관 자료 암기 연습 화면 + "보관된 Day 자료" 안내', await visible(page.getByTestId('memorize-archived'), 8000));

    // ── 5. 되돌리기 ──
    await page.goto(`${BASE}/videos/d2?tab=sentences`);
    const arch2 = page.getByTestId('archived-materials');
    await visible(arch2, 8000);
    await arch2.locator('summary').click();
    await arch2.getByTestId('archived-restore').click();
    await dialog().waitFor();
    const rmsg = (await dialog().textContent()) ?? '';
    check('되돌리기 확인 창: 현재 자료가 될 자료(기존 · 문장 2개)와 보관될 자료(지금 현재 자료 · 문장 6개)', /현재 자료가 될 자료: 보관된 “기존 Day 2 대화문”/.test(rmsg) && /문장 2개/.test(rmsg) && /보관될 자료: 지금 현재 자료/.test(rmsg) && /문장 6개/.test(rmsg) && /지우지 않고/.test(rmsg));
    await dialog().getByRole('button', { name: '이 자료로 되돌리기', exact: true }).click();
    const restored = await waitFor(async () => !forVideo(await dumpDb(page), 'dialogues', 'd2').find((d) => d.id === 'dlg-day-req2')?.archivedAt, 20, 300);
    const after2 = await dumpDb(page);
    const ds2 = forVideo(after2, 'dialogues', 'd2');
    check('되돌리기: 기존 자료가 현재 자료, 새 자료는 보관 (지운 것 없음)', restored && ds2.length === 2 && same(ds2.find((d) => d.id === 'dlg-day-req2'), oldBefore) && !!ds2.find((d) => d.id === new1?.id)?.archivedAt);
    await page.goto(`${BASE}/review`);
    await page.getByTestId('review-page').waitFor();
    await page.waitForTimeout(500);
    check('되돌리면 같은 복습 기록으로 오늘 복습에 다시 나옴', (await day2DueRows(page)) === 1);

    // ── 5-1. 예전 방식 Day 자료·일반 영상의 대화문 탭은 그대로 ──
    await page.goto(`${BASE}/videos/d12?tab=dialogues`);
    const d12Dlg = page.getByTestId('day-dialogue');
    await visible(d12Dlg, 8000);
    const d12Text = (await d12Dlg.textContent()) ?? '';
    check('예전 방식 Day 대화문: 저장 안 된 자막 번호 문장은 대화문 문장으로 보이지 않음 · 보관 자료가 없어 "현재 자료" 배지 없음', d12Text.includes('I could go for a hand.') && !d12Text.includes('Unsaved subtitle sentence') && !/현재 자료/.test(d12Text));
    await page.goto(`${BASE}/videos/gen1?tab=dialogues`);
    const genDlg = page.getByTestId('day-dialogue');
    await visible(genDlg, 8000);
    check('일반 영상 대화문 탭: "현재 자료" 배지 없음 (기존 화면 그대로)', (await genDlg.count()) === 1 && !/현재 자료/.test((await genDlg.textContent()) ?? '') && !/현재 자료/.test((await page.locator('main').textContent()) ?? ''));

    // ── 6. 다시 보관하고 새로 만들기 → 새 작업 id ──
    await page.goto(`${BASE}/videos/d2?tab=sentences`);
    await visible(page.getByTestId('day-rebuild-start'), 8000);
    await page.getByTestId('day-rebuild-start').click();
    await dialog().getByRole('button', { name: '보관하고 새로 만들기', exact: true }).click();
    await waitFor(async () => forVideo(await dumpDb(page), 'dialogues', 'd2').length === 3, 120, 500);
    const after3 = await dumpDb(page);
    const ds3 = forVideo(after3, 'dialogues', 'd2');
    const jobKeys3 = Object.keys(tasksOf(after3)).filter((k) => k.startsWith('dayuser:d2#job:'));
    const variants = [...new Set(sends.filter((s) => s.task === 'daypack').map((s) => s.body.variant))];
    check('두 번째 다시 만들기: 새 작업 id(요청 기록 2개) · 새 variant 3 · 이전 작업 기록 그대로', jobKeys3.length === 2 && same(variants, [2, 3]) && same(tasksOf(after3)[jobKeys1[0]], tasksOf(after2)[jobKeys1[0]]));
    check('자료 3개(기존·첫 새 자료·둘째 새 자료), 현재 자료는 하나', ds3.length === 3 && ds3.filter((d) => !d.archivedAt).length === 1 && !ds3.find((d) => !d.archivedAt && (d.id === 'dlg-day-req2' || d.id === new1?.id)));
    check('끝까지 기존 기록 그대로 (진도·복습·사용자 문장·기존 학습 항목)', same(after3.tables.dialogueProgress.filter((p) => p.dialogueId === 'dlg-day-req2'), before.tables.dialogueProgress.filter((p) => p.dialogueId === 'dlg-day-req2')) && same(after3.tables.reviewStates, before.tables.reviewStates) && ['u1', 'u2'].every((id) => same(after3.tables.keySentences.find((s) => s.id === id), before.tables.keySentences.find((s) => s.id === id))) && same(after3.tables.learningItems.find((i) => i.id === 'li-core-req2'), before.tables.learningItems[0]));
    check('DB 버전 그대로', after3.version === before.version, `v${after3.version}`);
    check('콘솔·페이지 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '));
  } finally {
    await browser.close();
    server.kill();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n결과: ${results.length - failed.length}/${results.length} 통과`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
