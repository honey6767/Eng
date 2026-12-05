/**
 * Day 1~100 자막 번호 문장 E2E (Playwright, 새 임시 프로필, 가짜 YouTube·가짜 Gemini — 실제 Google 호출 없음)
 * 사용법: npm run build && node scripts/e2e-day-numbered.mjs
 *
 * - Day 10: 저장된 핵심 문장이 없어도 자막의 "1. … 5." 번호 문장 전체가 원문·Chunk에 보이고(저장 전, DB 변경 없음) 기본 재료가 됨
 *   → 'Day 자료 만들기' 1회 → 5개 전체가 원문 그대로 요청·대화문에, 그때 핵심 문장으로 추가 (Chunk 'could use'·'could go for' 등은 섞이지 않음)
 * - Day 2: 기존 자료(문장 2개)·학습·복습 기록은 그대로, 자막 번호 문장 중 자료에 없는 것을 알려 주기만 함 (다시 만들지 않음)
 * - Day 11: 저장된 영상 원문 문장 5개 그대로 (자막 번호 문장을 더하지 않음)
 * - 일반 영상: 번호 문장 카드 없음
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
const PORT = 4213;
const BASE = `http://localhost:${PORT}`;

function startServer() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], {
    stdio: 'pipe',
    env: { ...process.env, YOUTUBE_API_KEY: '', YOUTUBE_API_MOCK: '1', AI_GEMINI_MOCK: '1', GEMINI_API_KEY: '', YOUTUBE_QUOTA_FILE: join(tmpdir(), `mes-e2e-daynum-quota-${process.pid}.json`) },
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
/** 자체 제작 예문 (실제 영상 문장이 아님) — src/services/days/day11Transcript.fixture.ts와 같은 문장·구조 */
const NUMBERED = [
  'I could really go for a bowl of hot noodles tonight.',
  'We could go for a short walk after the meeting.',
  "It's so cold in here. I could go for a warm cup of tea.",
  'My brother could go for a quiet weekend at the beach.',
  'I skipped breakfast this morning. I could seriously go for a sandwich.',
];
/** Day 영상 자막 구조: 인사 → 표현 소개 → 한국어 설명 → 번호 예문(반복 · 대소문자 차이 · 한국어 설명이 뒤따름 · 줄바꿈으로 나뉨 · 번호 없는 반복 줄) → 마무리 */
const SUBS = [
  'Hello everyone. Welcome to Day 10 of our 100-day challenge.',
  "Today's expression is could go for.",
  "이 표현은 '~가 당기다'라는 느낌으로 한 덩어리로 기억하시면 돼요.",
  "Okay, let's practice some examples.",
  ...NUMBERED.map((s, i) => `${i + 1}. ${s}`),
  `1. ${NUMBERED[0]}`,
  '2. We could go for a SHORT walk after the meeting',
  `3. ${NUMBERED[2]} 여기 너무 추워서 따뜻한 차가 당기네요.`,
  '4. My brother could go for',
  'a quiet weekend at the beach.',
  `5. ${NUMBERED[4]}`,
  ...NUMBERED.flatMap((s, i) => [`${i + 1}. ${s}`, s]),
  "Great job, everyone. Here is today's question for you.",
];
const VIDEOS = [
  { id: 'd10', yt: 'dayTen00010', title: '[Day 10] could go for', transcript: SUBS },
  { id: 'd2', yt: 'dayTwo00002', title: '[Day 2] could go for 복습', transcript: SUBS },
  { id: 'd11', yt: 'dayEleven11', title: '[Day 11] could go for', transcript: SUBS },
  { id: 'gen', yt: 'generalNum1', title: 'Coffee talk', transcript: SUBS },
  // [A] 끊긴 번호 문장 뒤의 번호 없는 지시문 — 붙이지 않고 확인 필요
  { id: 'd4', yt: 'dayFour0004', title: '[Day 4] could use a break', transcript: ["Today's expression is could use.", '1. I could use a break', 'Now repeat after me.', '2. We could use a hand.', '3. They could use more time.', 'Great, keep going.'] },
  // 확인 필요 문장을 사용자가 확인하고 넣는 경우 (Day 4와 같은 자막)
  { id: 'd8', yt: 'dayEight008', title: '[Day 8] could use a break (확인)', transcript: ["Today's expression is could use.", '1. I could use a break', 'Now repeat after me.', '2. We could use a hand.', '3. They could use more time.', 'Great, keep going.'] },
  // [B] 번호 Chunk 목록만 (문장으로 끝맺지 않음) — 자동으로 넣지 않음
  { id: 'd5', yt: 'dayFive0005', title: '[Day 5] chunk list', durationSec: null, transcript: ["Today's expression is could use.", '1. Could use', '2. Could really use', '3. Could seriously use', 'See you!'] },
  // [B] 문장처럼 보이는 번호 목록이 둘 — 자동으로 고르지 않음
  { id: 'd6', yt: 'daySix00006', title: '[Day 6] two lists', durationSec: null, transcript: ['1. Thank you so much for watching.', '2. Please subscribe to my channel.', ...NUMBERED.map((s, i) => `${i + 1}. ${s}`)] },
  // 짧은 번호 문장 1~3번 (단어 수로 거르지 않음)
  { id: 'd3', yt: 'dayThree003', title: '[Day 3] short replies', transcript: ["Today's expression is short replies.", '짧은 대답을 연습해 볼게요.', '1. Sounds good.', '2. That makes sense.', '3. No worries!', 'Sounds good.', 'See you tomorrow!'] },
];

const seed = (page) =>
  page.evaluate(
    ({ videos, now, numbered }) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['videos', 'transcripts', 'keySentences', 'expressions', 'learningItems', 'dialogues', 'dialogueProgress', 'reviewStates', 'appMeta'], 'readwrite');
          videos.forEach((v, i) => {
            tx.objectStore('videos').add({ id: v.id, createdAt: now, updatedAt: now, playlistId: null, youtubeVideoId: v.yt, title: v.title, url: null, thumbnailUrl: null, durationSec: v.durationSec === undefined ? 300 : v.durationSec, orderIndex: i, randomOrderKey: i / 10, status: 'new', completedAt: null, sources: [{ kind: 'manual', addedAt: now }], channelTitle: null, captionCheck: null, metadataSource: 'manual' });
            tx.objectStore('transcripts').add({ id: `tr-${v.id}`, createdAt: now, updatedAt: now, videoId: v.id, source: 'ai_transcription', status: 'success', rawText: '', segments: v.transcript.map((text, j) => ({ startSec: j * 4, endSec: j * 4 + 3, text })) });
          });
          // 주요 표현: AI가 뽑은 짧은 표현(Chunk) — 세 영상 모두 (Day 핵심 문장이 아님)
          for (const v of ['d10', 'd2', 'd11']) {
            ['could use', 'could seriously use', 'could go for', 'could really go for', 'could seriously go for'].forEach((text, i) => {
              const exprId = `ex-${v}-${i}`;
              tx.objectStore('expressions').add({ id: exprId, createdAt: now, updatedAt: now, normalizedKey: `${text} ${v}`, text, meaningKo: '~했으면 좋겠다', sourceRefs: [{ videoId: v }], isFavorite: false, isMarkedDifficult: false, origin: 'ai_extracted' });
              tx.objectStore('learningItems').add({ id: `li-${v}-${i}`, createdAt: now, updatedAt: now, expressionId: exprId, videoId: v, sourceType: 'day', dayNumber: null, kind: 'key', dialogueId: null, sourceText: numbered[i], timestampSec: 16, onScreen: false, origin: 'ai_extracted', status: 'confirmed', extractionDraftId: null, legacyKeySentenceId: null });
            });
          }
          const ks = (id, videoId, order, english, origin, extra = {}) => ({ id, createdAt: now, updatedAt: now, videoId, order, english, korean: '', expressionIds: [], situation: '', timestampSec: null, status: 'not_started', correctCount: 0, wrongCount: 0, origin, ...extra });
          // Day 2: 기존 자료 — 사용자 문장 2개(하나는 자막 번호 문장과 같은 글자, 학습·복습 기록 있음) + Day 대화문 + 요청 기록
          tx.objectStore('keySentences').add(ks('u2-1', 'd2', 1, numbered[1], 'transcript', { status: 'learning', correctCount: 3, wrongCount: 1 }));
          tx.objectStore('keySentences').add(ks('u2-2', 'd2', 2, 'I could use a hand with these boxes.', 'manual'));
          tx.objectStore('reviewStates').add({ id: 'sentence:u2-1', createdAt: now, updatedAt: now, itemType: 'sentence', itemId: 'u2-1', intervalIndex: 1, reviewCount: 2, correctCount: 1, streak: 1, lastResult: 'easy', lastStudiedAt: now, nextReviewAt: '2026-11-22T01:00:00.000Z' });
          tx.objectStore('dialogues').add({ id: 'dlg-day-req2', createdAt: now, updatedAt: now, kind: 'original', videoId: 'd2', sourceVideoIds: [], orderInVideo: 1, title: '기존 Day 2 대화문', situation: '기존', lines: [{ id: 'l1', order: 1, speaker: 'A', english: numbered[1], korean: '도움이 필요해.', segments: [{ kind: 'connector', text: numbered[1] }], sourceSentenceId: 'u2-1' }, { id: 'l2', order: 2, speaker: 'B', english: 'I could use a hand with these boxes.', korean: '상자 좀 도와줘.', segments: [{ kind: 'connector', text: 'I could use a hand with these boxes.' }], sourceSentenceId: 'u2-2' }], expressionIds: [], generatedBy: 'ai', isFavorite: true, sourceDays: [2] });
          tx.objectStore('dialogueProgress').add({ id: 'dlg-day-req2', dialogueId: 'dlg-day-req2', currentStep: 2, highestCompletedStep: 1, stepResults: [], memorized: false, memorizedAt: null, blankMastery: {}, updatedAt: now });
          tx.objectStore('appMeta').put({ key: 'aiTasks', value: { 'dayuser:d2': { requestId: 'req2', body: { task: 'daypack', sentences: [{ number: 1, text: numbered[1] }, { number: 2, text: 'I could use a hand with these boxes.' }] }, status: 'applied', startedAt: now, updatedAt: now, resultText: null, error: null } } });
          // Day 11: 예전에 저장된 영상 원문 문장 5개 (기준 화면)
          numbered.forEach((s, i) => tx.objectStore('keySentences').add(ks(`ai11-${i + 1}`, 'd11', 101 + i, s, 'ai_extracted', { aiNumber: i + 1, korean: '뜻', contentRequestId: 'old11' })));
          tx.oncomplete = () => {
            db.close();
            resolve(true);
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { videos: VIDEOS, now: NOW, numbered: NUMBERED },
  );

async function waitFor(fn, tries = 120, ms = 500) {
  for (let i = 0; i < tries; i++) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, ms));
  }
  return false;
}
const visible = (loc, timeout = 5000) => loc.first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);
/** 앱 동작 기록(대기열 상태 등)을 뺀 비교용 테이블 — 학습 데이터·Day 기록만 */
// prepState: 자료 생성 대기열 · studyQueue: 앱을 열 때 useAppInit의 syncStudyQueue가 새 영상을 학습 대기열에 맞춤 (이번 변경과 무관한 기존 동작)
const BOOKKEEPING = new Set(['prepState', 'studyQueue']);
const dataTables = (db) => ({ ...db.tables, appMeta: (db.tables.appMeta ?? []).filter((m) => !BOOKKEEPING.has(m.key)) });
const metaDiff = (a, b) => [...new Set([...(a.tables.appMeta ?? []), ...(b.tables.appMeta ?? [])].map((m) => m.key))].filter((k) => !same((a.tables.appMeta ?? []).find((m) => m.key === k), (b.tables.appMeta ?? []).find((m) => m.key === k)));
const forVideo = (db, table, videoId) => (db.tables[table] ?? []).filter((r) => r.videoId === videoId);
const CHUNK_ONLY = /^could (seriously |really )?(use|go for)$/i;

async function main() {
  const server = await startServer();
  const browser = await chromium.launch();
  const errors = [];
  const sends = [];
  try {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    await ctx.route(/^https:\/\/(i\.ytimg\.com|www\.youtube(-nocookie)?\.com)\//, (r) => r.fulfill({ status: 200, body: '' }));
    // 길이를 모르는 Day 영상의 길이 조회를 막음 (번호 문장 찾기가 돌지 않게)
    await ctx.route(/\/api\/youtube\/video\?id=(dayFive0005|daySix00006)/, (r) => r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'proxy_unavailable', message: 'test' }) }));
    ctx.on('response', async (r) => {
      if (!r.url().endsWith('/api/ai/extract')) return;
      const b = JSON.parse(r.request().postData() || '{}');
      const j = await r.json().catch(() => ({}));
      sends.push({ task: b.task ?? 'extract', videoId: b.videoId, body: b, status: r.status(), state: j.state, interactionId: j.interactionId ?? null });
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));

    await page.goto(BASE);
    await page.locator('main').first().waitFor();
    await page.waitForTimeout(600);
    await seed(page);
    const before = await dumpDb(page);

    // ── 1. Day 10: 자막 번호 문장이 원문·Chunk에 (저장 전) ──
    await page.goto(`${BASE}/videos/d10?tab=sentences`);
    const card = page.getByTestId('day-candidates');
    check('Day 10: 원문·Chunk에 영상 번호 문장 카드 (자막에서 그대로 가져옴)', (await visible(card, 8000)) && /영상 번호 문장 \(자막에서 그대로 가져옴\)/.test((await card.textContent()) ?? ''));
    const items = card.getByTestId('day-candidate');
    const rows = await items.allTextContents();
    check('Day 10: 1~5번 문장 전체가 번호와 함께 한 번씩 (반복 줄은 중복 제거)', rows.length === 5 && NUMBERED.every((s, i) => rows[i].startsWith(String(i + 1)) && rows[i].includes(s)), `${rows.length}개`);
    check('Day 10: 두 문장짜리 번호 문장도 하나로 (3번 · 5번 전체)', rows[2]?.includes("It's so cold in here. I could go for a warm cup of tea.") && rows[4]?.includes('I skipped breakfast this morning. I could seriously go for a sandwich.'));
    check('Day 10: 주요 표현 Chunk(could use 등)는 핵심 문장 카드에 없음', !(await card.locator('p.en').allTextContents()).some((t) => CHUNK_ONLY.test(t.trim())));
    check('Day 10: 핵심 문장 5/20 · 보낼 문장 영상 번호 문장 5개 + 직접 넣은 문장 0개 (직접 입력 없이 만들 수 있음)', (await page.getByTestId('day-sentence-count').textContent())?.trim() === '핵심 문장 5/20' && /영상 번호 문장 5개 \+ 직접 넣은 문장 0개/.test((await page.getByTestId('day-material-breakdown').textContent()) ?? '') && (await page.getByTestId('day-make').isEnabled()));
    const shown = await dumpDb(page);
    check('Day 10: 보여 주기만 — 학습 데이터 변경 없음 (핵심 문장 0개 그대로)', same(dataTables(before), dataTables(shown)) && forVideo(shown, 'keySentences', 'd10').length === 0, `바뀐 앱 기록: ${metaDiff(before, shown).join(', ') || '없음'}`);
    await page.screenshot({ path: `${SHOTS}/daynum-01-day10-candidates.png`, fullPage: true });

    // ── 2. Day 10: Day 자료 만들기 → 5개 전체가 원문 그대로 ──
    await page.getByTestId('day-make').click();
    const made = await waitFor(async () => (await page.getByTestId('day-material').getAttribute('data-state')) === 'done', 120, 500);
    check('Day 10: Day 자료 완료', made, (await page.getByTestId('day-material-state').textContent()) ?? '');
    const dp = sends.filter((s) => s.task === 'daypack' && s.videoId === 'dayTen00010');
    const sentTexts = dp[0]?.body.sentences?.map((s) => s.text) ?? [];
    check('Day 10: 요청 1회 · 번호 문장 5개 전체를 원문 그대로 보냄 (Chunk·자막 전체 없음)', new Set(dp.filter((s) => s.interactionId).map((s) => s.interactionId)).size === 1 && same(sentTexts, NUMBERED) && !sentTexts.some((t) => CHUNK_ONLY.test(t)) && !('transcript' in (dp[0]?.body ?? {})));
    const after = await dumpDb(page);
    const ks10 = forVideo(after, 'keySentences', 'd10').sort((a, b) => a.aiNumber - b.aiNumber);
    check('Day 10: 자료에 쓴 번호 문장 5개가 핵심 문장으로 추가 (번호 그대로, 자막 출처 표시)', ks10.length === 5 && ks10.every((s, i) => s.english === NUMBERED[i] && s.aiNumber === i + 1 && s.numberSource === 'transcript'));
    const dlg10 = forVideo(after, 'dialogues', 'd10')[0];
    const lineFor = (id) => dlg10?.lines.find((l) => l.sourceSentenceId === id);
    const flat = (t) => t.replace(/\s+/g, ' ').replace(/\s+([.,!?])/g, '$1').trim().toLowerCase();
    check('Day 10: 5개 모두 대화 줄에 원문 그대로 들어가고 출처로 연결', !!dlg10 && ks10.every((s) => flat(lineFor(s.id)?.segments.map((x) => x.text).join(' ') ?? '').includes(flat(s.english))));
    await page.goto(`${BASE}/videos/d10?tab=dialogues`);
    await page.waitForTimeout(800);
    const dlgText = (await page.locator('main').textContent()) ?? '';
    await page.goto(`${BASE}/videos/d10?tab=sentences`);
    await visible(page.getByTestId('day-saved-count'), 8000);
    check('Day 10: 만든 뒤에는 기존 저장 자료 5개 · 새 Day 자료 재료 5개로 표시', (await page.getByTestId('day-saved-count').textContent())?.trim() === '기존 저장 자료 5개' && (await page.getByTestId('day-new-material-count').textContent())?.trim() === '새 Day 자료 재료 5개');
    await page.goto(`${BASE}/videos/d10?tab=dialogues`);
    await page.waitForTimeout(800);
    check('Day 10: 대화문 화면에 5개 문장 모두 보임', NUMBERED.every((s) => dlgText.includes(s.replace(/\.$/, ''))));
    await page.screenshot({ path: `${SHOTS}/daynum-02-day10-dialogue.png`, fullPage: true });
    check('Day 10: 주요 표현 Chunk 기록은 그대로', same(forVideo(before, 'learningItems', 'd10'), forVideo(after, 'learningItems', 'd10').filter((i) => i.id.startsWith('li-d10-'))));

    // ── 3. Day 2: 기존 자료·기록 보존, 자료에 없는 번호 문장 안내 ──
    const before2 = await dumpDb(page);
    await page.goto(`${BASE}/videos/d2?tab=sentences`);
    const card2 = page.getByTestId('day-candidates');
    await visible(card2, 8000);
    const rows2 = await card2.getByTestId('day-candidate').allTextContents();
    check('Day 2: 자막 번호 문장 5개를 보여 줌', rows2.length === 5 && NUMBERED.every((s, i) => rows2[i].includes(s)));
    check('Day 2: 기존 자료에 없는 4개 표시 + 안내 (자동으로 다시 만들지 않음)', (await card2.getByTestId('day-candidate-not-in-material').count()) === 4 && /4개 문장이 들어 있지 않아요/.test((await page.getByTestId('day-candidates-missing').textContent()) ?? ''));
    check('Day 2: 기존 저장 자료 2개와 새 Day 자료 재료 6개를 따로 표시 (서로 대체하지 않음)', (await page.getByTestId('day-saved-count').textContent())?.trim() === '기존 저장 자료 2개' && (await page.getByTestId('day-new-material-count').textContent())?.trim() === '새 Day 자료 재료 6개' && /저장된 자료의 문장 2개/.test((await page.getByTestId('day-material').textContent()) ?? ''), (await page.getByTestId('day-sentence-count').textContent()) ?? '');
    check('Day 2: 핵심 문장 카드도 "새 Day 자료 재료 6 / 20" + "기존 저장 자료 2개"로 구분', /^새 Day 자료 재료 6 \/ 20/.test(((await page.getByTestId('key-sentence-count').locator('..').textContent()) ?? '').trim()) && (await page.getByTestId('key-sentence-saved-count').textContent())?.trim() === '기존 저장 자료 2개');
    check('Day 2: Day 자료 완료 상태 그대로 · 만들기 버튼 없음', (await page.getByTestId('day-material').getAttribute('data-state')) === 'done' && (await page.getByTestId('day-make').count()) === 0);
    await page.screenshot({ path: `${SHOTS}/daynum-03-day2.png`, fullPage: true });
    await page.goto(`${BASE}/videos/d2?tab=dialogues`);
    const dayDlg = page.getByTestId('day-dialogue');
    check('Day 2: 대화문 탭에 기존 통합 대화문 그대로 (문장 2개)', (await visible(dayDlg, 8000)) && /기존 Day 2 대화문/.test((await dayDlg.textContent()) ?? '') && (await page.locator('main').textContent())?.includes('I could use a hand with these boxes.'));
    await page.screenshot({ path: `${SHOTS}/daynum-04-day2-dialogue.png`, fullPage: true });
    const after2 = await dumpDb(page);
    check('Day 2: 문장·대화문·학습·복습·진도·요청 기록 모두 그대로 (학습 데이터 변경 없음)', same(dataTables(before2), dataTables(after2)), `바뀐 앱 기록: ${metaDiff(before2, after2).join(', ') || '없음'}`);

    // ── 4. Day 11: 저장된 영상 원문 문장 그대로 ──
    await page.goto(`${BASE}/videos/d11?tab=sentences`);
    const card11 = page.getByTestId('day-candidates');
    await visible(card11, 8000);
    const rows11 = await card11.getByTestId('day-candidate').allTextContents();
    check('Day 11: 저장된 원문 문장 5개 그대로 (자막 번호 문장을 더하지 않음 · 기존 제목)', rows11.length === 5 && /영상 원문 후보/.test((await card11.textContent()) ?? '') && NUMBERED.every((s, i) => rows11[i].includes(s)));
    check('Day 11: 핵심 문장 5/20 (Chunk 3개는 세지 않음)', (await page.getByTestId('day-sentence-count').textContent())?.trim() === '핵심 문장 5/20');

    // ── 4-1. Day 3: 짧은 번호 문장도 빠짐없이 ──
    await page.goto(`${BASE}/videos/d3?tab=sentences`);
    const card3 = page.getByTestId('day-candidates');
    await visible(card3, 8000);
    const rows3 = await card3.getByTestId('day-candidate').allTextContents();
    check('Day 3: 짧은 번호 문장 1~3번 모두 (Sounds good. · That makes sense. · No worries!)', rows3.length === 3 && ['Sounds good.', 'That makes sense.', 'No worries!'].every((s, i) => rows3[i].startsWith(String(i + 1)) && rows3[i].includes(s)), `${rows3.length}개`);
    check('Day 3: 핵심 문장 3/20 (직접 입력 없이 만들 수 있음)', (await page.getByTestId('day-sentence-count').textContent())?.trim() === '핵심 문장 3/20' && (await page.getByTestId('day-make').isEnabled()));

    // ── 4-2. [A] Day 4: 지시문을 붙이지 않고 확인 필요 표시 ──
    await page.goto(`${BASE}/videos/d4?tab=sentences`);
    const card4 = page.getByTestId('day-candidates');
    await visible(card4, 8000);
    const rows4 = await card4.getByTestId('day-candidate').allTextContents();
    check('Day 4: 번호 문장 3개, "Now repeat after me." · "Great, keep going."은 붙지 않음', rows4.length === 3 && rows4[0].includes('I could use a break') && !rows4.some((r) => /repeat after me|keep going/i.test(r)), rows4.join(' | ').slice(0, 160));
    check('Day 4: 끊긴 1번만 "확인 필요 · Day 자료에서 제외됨" 표시 + 사유·안내 (원문은 그대로 보임)', (await card4.getByTestId('day-candidate-review').count()) === 1 && (await card4.getByTestId('day-candidate-review-reason').count()) === 1 && (await visible(page.getByTestId('day-candidates-review'))));
    check('Day 4: 확인 전에는 재료에서 제외 — 핵심 문장 2/20 · "확인 필요 1개는 확인하기 전까지 보내지 않아요"', (await page.getByTestId('day-sentence-count').textContent())?.trim() === '핵심 문장 2/20' && /확인 필요 1개/.test((await page.getByTestId('day-material-review-held').textContent()) ?? '') && (await card4.getByTestId('day-candidates-count').textContent())?.trim() === '3개 중 2개 포함');
    await page.getByTestId('day-make').click();
    await waitFor(async () => (await page.getByTestId('day-material').getAttribute('data-state')) === 'done', 120, 500);
    const dp4 = sends.filter((x) => x.task === 'daypack' && x.videoId === 'dayFour0004');
    const sent4 = dp4[0]?.body.sentences?.map((x) => x.text) ?? [];
    check('Day 4: 확인하지 않은 문장은 Gemini 요청에 보내지 않음 (2개만)', same(sent4, ['We could use a hand.', 'They could use more time.']), JSON.stringify(sent4));
    const db4 = await dumpDb(page);
    check('Day 4: 확인하지 않은 문장은 핵심 문장으로 저장하지 않음 · 뺀 문장 기록 그대로', !forVideo(db4, 'keySentences', 'd4').some((x) => x.english === 'I could use a break') && same((db4.tables.appMeta ?? []).find((m) => m.key === 'dayExclusions'), (before.tables.appMeta ?? []).find((m) => m.key === 'dayExclusions')));

    // ── 4-2b. Day 8: 사용자가 확인하고 넣으면 원문 그대로 요청·저장 ──
    await page.goto(`${BASE}/videos/d8?tab=sentences`);
    const card8 = page.getByTestId('day-candidates');
    await visible(card8, 8000);
    await card8.getByTestId('day-review-confirm').click();
    await waitFor(async () => (await page.getByTestId('day-sentence-count').textContent())?.trim() === '핵심 문장 3/20', 20, 300);
    check('Day 8: 확인하고 넣기 → 핵심 문장 3/20 · "확인함" 표시 · 확인 기록만 저장 (문장 레코드 없음)', (await page.getByTestId('day-sentence-count').textContent())?.trim() === '핵심 문장 3/20' && (await card8.getByTestId('day-candidate-review-confirmed').count()) === 1 && forVideo(await dumpDb(page), 'keySentences', 'd8').length === 0);
    await page.getByTestId('day-make').click();
    await waitFor(async () => (await page.getByTestId('day-material').getAttribute('data-state')) === 'done', 120, 500);
    const dp8 = sends.filter((x) => x.task === 'daypack' && x.videoId === 'dayEight008');
    const sent8 = dp8[0]?.body.sentences?.map((x) => x.text) ?? [];
    const db8 = await dumpDb(page);
    const saved8 = forVideo(db8, 'keySentences', 'd8').find((x) => x.aiNumber === 1);
    check('Day 8: 확인한 문장이 원문 그대로 요청·저장 (축약·변형 없음, 확인 표시는 저장 안 함)', same(sent8, ['I could use a break', 'We could use a hand.', 'They could use more time.']) && saved8?.english === 'I could use a break' && !('numberReview' in (saved8 ?? {})) && !('numberReviewConfirmed' in (saved8 ?? {})), JSON.stringify(sent8));

    // ── 4-3. [B] Day 5·6: 모호한 번호 목록은 자동으로 넣지 않고 후보로만 ──
    // (영상 길이를 모르게 두고 길이 조회도 막아서 Gemini 번호 문장 찾기는 돌지 않음 — 그 동작은 e2e-day / daySentencesAi.test에서 확인)
    await page.goto(`${BASE}/videos/d5?tab=sentences`);
    const held5 = page.getByTestId('day-numbered-held');
    check('Day 5: 번호 Chunk 목록만 → 자동으로 넣지 않음 (후보 안내, 원문 후보 카드 없음, 문장 입력 전)', (await visible(held5, 8000)) && (await held5.getAttribute('data-reason')) === 'not_sentences' && (await page.getByTestId('day-candidates').count()) === 0 && ['no_sentences', 'find_failed'].includes(await page.getByTestId('day-material').getAttribute('data-state')));
    await page.goto(`${BASE}/videos/d6?tab=sentences`);
    const held6 = page.getByTestId('day-numbered-held');
    check('Day 6: 문장처럼 보이는 목록 둘 → 자동으로 고르지 않음 (목록 2개 안내, 원문 후보 카드 없음)', (await visible(held6, 8000)) && (await held6.getAttribute('data-reason')) === 'multiple_lists' && (await held6.getByTestId('day-numbered-held-list').count()) === 2 && (await page.getByTestId('day-candidates').count()) === 0);
    await page.screenshot({ path: `${SHOTS}/daynum-05-day6-held.png`, fullPage: true });

    // ── 5. 일반 영상: 번호 문장 카드 없음 ──
    await page.goto(`${BASE}/videos/gen?tab=sentences`);
    await page.waitForTimeout(800);
    check('일반 영상: 영상 번호 문장 카드·Day 자료 카드·번호 목록 후보 안내 없음', (await page.getByTestId('day-candidates').count()) === 0 && (await page.getByTestId('day-material').count()) === 0 && (await page.getByTestId('day-numbered-held').count()) === 0);

    const final = await dumpDb(page);
    check('DB 버전 그대로', final.version === before.version, `v${final.version}`);
    check('Day 2·Day 11 레코드는 처음과 같음', ['keySentences', 'dialogues', 'dialogueProgress', 'reviewStates', 'learningItems'].every((t) => same(forVideo(before, t, 'd2'), forVideo(final, t, 'd2')) && same(forVideo(before, t, 'd11'), forVideo(final, t, 'd11'))) && same(before.tables.dialogueProgress, final.tables.dialogueProgress) && same(before.tables.reviewStates, final.tables.reviewStates));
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
