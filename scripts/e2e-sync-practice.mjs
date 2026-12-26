/**
 * 기기 간 동기화 + 5단계 틀림 표시·보관함·실전 영작 E2E (Playwright, 두 개의 새 임시 프로필 = 두 기기)
 * 사용법: npm run build && node scripts/e2e-sync-practice.mjs
 * 외부 서비스 호출 없음 (동기화 서버는 미리보기 서버 안의 메모리 저장소, AI 호출 0)
 *
 * 기기 A(iPad): 대화문 5단계 암기 중 틀린 곳 ✗ 표시 → 보관함 → 5단계 완료 → 실전 영작 5문제(틀린 표현이 첫 문제) → 동기화 켜기(올리기)
 * 기기 B(iPad 가로): 동기화 켜기(받기) → 보관함·진도가 같음 → B에서 '다 외웠어요' → A가 받음
 * 끝으로 A에서 한꺼번에 지우기 보호 확인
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
const PORT = 4211;
const BASE = `http://localhost:${PORT}`;

function startServer() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], {
    stdio: 'pipe',
    // ACCESS_CODE를 넣지 않음 = 내 컴퓨터 로컬 모드 (접근 코드 검사 없음)
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ACCESS_CODE')), YOUTUBE_API_KEY: '', YOUTUBE_API_MOCK: '1', AI_GEMINI_MOCK: '1', GEMINI_API_KEY: '', YOUTUBE_QUOTA_FILE: join(tmpdir(), `mes-e2e-sync-quota-${process.pid}.json`) },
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
          tx.objectStore('videos').add({ id: 'v1', createdAt: NOW, updatedAt: NOW, playlistId: null, youtubeVideoId: 'eNODHkrNuDA', title: '[Day 11] 필요해 I need 말고', url: null, thumbnailUrl: null, durationSec: null /* 길이 모름 + 길이 조회 막음 → Gemini 번호 문장 찾기 안 함 (이 테스트는 AI 0회 확인) */, orderIndex: 0, randomOrderKey: 0, status: 'learning', completedAt: null, sources: [{ kind: 'manual', addedAt: NOW }], channelTitle: null, captionCheck: null, metadataSource: 'manual' });
          tx.objectStore('dialogues').add(DIALOGUE);
          ITEMS.forEach((i) => tx.objectStore('learningItems').add(i));
          tx.oncomplete = () => (db.close(), resolve(true));
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      }),
    { DIALOGUE, ITEMS, NOW },
  );

const readBox = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const r = db.transaction('appMeta').objectStore('appMeta').get('mistakeBox');
          r.onsuccess = () => (db.close(), resolve(r.result?.value ?? null));
        };
      }),
  );

/** 채점 버튼을 누른 뒤 다음 문제가 뜰 때까지 */
async function gradeAndNext(page, testId) {
  const before = await page.getByTestId('practice-prompt').innerText().catch(() => '');
  await page.getByTestId(testId).click();
  await page.waitForFunction(
    (prev) => {
      const el = document.querySelector('[data-testid="practice-prompt"]');
      return document.querySelector('[data-testid="practice-summary"]') || (el && el.textContent !== prev && !document.querySelector('[data-testid="practice-answer"]'));
    },
    before,
    { timeout: 5000 },
  ).catch(() => undefined);
}

async function newDevice(browser, device, errors, label) {
  const ctx = await browser.newContext({ ...devices[device] });
  await ctx.route(/^https:\/\/(i\.ytimg\.com|www\.youtube(-nocookie)?\.com)\//, (r) => r.fulfill({ status: 200, body: '' }));
  // 길이를 모르는 Day 영상의 길이 조회를 막음 (번호 문장 찾기가 돌지 않게)
  await ctx.route(/\/api\/youtube\/video\?id=(eNODHkrNuDA)/, (r) => r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'proxy_unavailable', message: 'test' }) }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`${label} console: ${m.text()}`));
  return { ctx, page };
}

const server = await startServer();
const browser = await chromium.launch();
const errors = [];
let aiCalls = 0;
try {
  // ── 기기 A ──
  const A = await newDevice(browser, 'iPad (gen 7)', errors, 'A');
  A.page.on('request', (r) => r.url().includes('/api/ai/') && aiCalls++);
  await A.page.goto(`${BASE}/settings`);
  await A.page.locator('main').first().waitFor();
  await A.page.waitForTimeout(400);
  await seed(A.page);
  await A.page.goto(`${BASE}/dialogues/dlg1/memorize`);
  await A.page.getByTestId('memorize-page').waitFor();
  check('A: 5단계 암기 화면 열림 · 동기화 꺼짐 안내', (await A.page.getByTestId('sync-note').innerText()).includes('이 기기의 브라우저에만'));

  // 2단계: 빈칸 열고 → 정답을 한 번 더 눌러 ✗
  await A.page.getByTestId('step-2').click();
  const blanks = A.page.getByTestId('blank');
  check('A: 2단계 빈칸 = 핵심 Chunk 단어 8개', (await blanks.count()) === 8, `${await blanks.count()}개`);
  await blanks.first().click(); // could
  await A.page.getByTestId('markable-word').first().click();
  await A.page.getByTestId('marked-summary').waitFor();
  check('A: 정답을 누르면 Chunk 전체(could really use)가 ✗ 표시', (await A.page.getByTestId('marked-word').count()) === 1 && (await A.page.getByTestId('marked-summary').innerText()).includes('could use'));
  await A.page.getByTestId('reveal-all').click();
  check('A: 같은 Chunk의 다른 단어도 함께 ✗ (3단어)', (await A.page.getByTestId('marked-word').count()) === 3, `${await A.page.getByTestId('marked-word').count()}`);
  // 표시 취소 → 다시 표시 (되돌리기 확인)
  await A.page.getByTestId('marked-word').first().click();
  await A.page.waitForTimeout(300);
  let box = await readBox(A.page);
  const liveCount = (b) => Object.values(b?.items ?? {}).filter((i) => !i.removedAt).length;
  check('A: 다시 누르면 표시 취소 (보관함에서 빠짐)', liveCount(box) === 0);
  await A.page.getByTestId('markable-word').first().click();
  await A.page.getByTestId('marked-summary').waitFor();
  await A.page.screenshot({ path: `${SHOTS}/sync-1-memorize-marked.png` });
  await A.page.getByTestId('rate-hard').click();
  await A.page.waitForTimeout(400);

  // 5단계: 줄 열고 '이 줄 틀렸어요'
  await A.page.getByTestId('step-5').click();
  await A.page.getByTestId('line-hidden').nth(1).click();
  await A.page.getByTestId('mark-line').first().click();
  await A.page.getByTestId('marked-summary').waitFor();
  check('A: 5단계에서 줄 전체 ✗ 표시', (await A.page.getByTestId('marked-summary').innerText()).includes('줄 전체'));
  await A.page.getByTestId('rate-easy').click();
  await A.page.getByTestId('finish-more-toggle').click();
  await A.page.getByTestId('finish-practice').waitFor();
  check('A: 5단계를 마치면 ‘실전 영작 5문제’ 마무리 카드', true);
  await A.page.screenshot({ path: `${SHOTS}/sync-2-finish-card.png` });
  box = await readBox(A.page);
  const items = Object.values(box.items).filter((i) => !i.removedAt);
  check('A: 보관함 = Chunk 1(could use, 2단계) + 줄 1(5단계)', items.length === 2 && items.some((i) => i.kind === 'chunk' && i.text === 'could use' && i.steps.includes(2)) && items.some((i) => i.kind === 'line' && i.steps.includes(5)), JSON.stringify(items.map((i) => [i.kind, i.text, i.steps])));

  // 실전 영작
  await A.page.getByTestId('start-practice').click();
  await A.page.getByTestId('practice-question').waitFor();
  const prompt1 = await A.page.getByTestId('practice-prompt').innerText();
  const badge1 = await A.page.getByTestId('practice-question').innerText();
  check('A: 1번 = 가장 최근에 틀린 줄(5단계)', badge1.includes('틀렸던 표현') && prompt1 === '우리 커피 다 떨어졌어.', prompt1);
  await A.page.getByTestId('practice-input').fill('We ran out of coffee this morning.');
  await A.page.getByTestId('practice-check').click();
  await gradeAndNext(A.page, 'practice-right');
  const prompt2 = await A.page.getByTestId('practice-prompt').innerText();
  const badge2 = await A.page.getByTestId('practice-question').innerText();
  check('A: 2번 = 틀렸던 Chunk(could use)의 새 상황 예문', badge2.includes('틀렸던 표현') && badge2.includes('새 상황') && prompt2 === '이 보고서 좀 도와주면 좋겠어.', prompt2);
  await A.page.getByTestId('practice-show-hint').click();
  check('A: 힌트 = could use', (await A.page.getByTestId('practice-hint').innerText()).includes('could use'));
  await A.page.getByTestId('practice-input').fill('I could really use some help with this report.');
  await A.page.getByTestId('practice-check').click();
  check('A: 자동 확인 — 표현 사용 ✓', (await A.page.getByTestId('practice-auto').innerText()).includes('✓'));
  await A.page.screenshot({ path: `${SHOTS}/sync-3-practice-check.png` });
  await gradeAndNext(A.page, 'practice-right');
  // 3번: 틀렸어요
  const prompt3 = await A.page.getByTestId('practice-prompt').innerText();
  await A.page.getByTestId('practice-input').fill('Something else entirely.');
  await A.page.getByTestId('practice-check').click();
  const auto2 = await A.page.getByTestId('practice-auto').innerText();
  await gradeAndNext(A.page, 'practice-wrong');
  for (let i = 0; i < 2; i++) {
    await A.page.getByTestId('practice-check').click();
    await gradeAndNext(A.page, 'practice-right');
  }
  await A.page.getByTestId('practice-summary').waitFor();
  const summary = await A.page.getByTestId('practice-summary').innerText();
  check('A: 5문제 끝 → 4/5 · 틀린 1개 보관함에 담음', summary.includes('4 / 5') && summary.includes('틀린 표현 1개'), `3번: ${prompt3} · ${auto2.slice(0, 40)}`);
  await A.page.screenshot({ path: `${SHOTS}/sync-4-practice-summary.png` });
  await A.page.getByTestId('practice-again').click();
  await A.page.getByTestId('practice-question').waitFor();
  check('A: 5문제 더 하기 → 다른 문제부터', (await A.page.getByTestId('practice-prompt').innerText()) !== prompt1);

  // 예전 보관함 주소 → 복습 탭 통합 보관함 '자주 틀린 표현'으로
  await A.page.goto(`${BASE}/mistakes`);
  await A.page.getByTestId('ri-list').waitFor();
  const fireSum = async (page) => (await page.getByTestId('ri-card').allInnerTexts()).reduce((n, t) => n + Number(t.match(/🔥 (\d+)회 틀림/)?.[1] ?? 0), 0);
  const cardsA = await A.page.getByTestId('ri-card').count();
  const sentA = (await A.page.getByTestId('ri-sentence').allInnerTexts()).sort();
  check('A: 예전 보관함 주소 → 복습 탭 · 틀린 표현 3개(Chunk·줄·영작)가 문장별로 합쳐 🔥 3회', A.page.url().endsWith('/review?filter=wrong') && cardsA >= 2 && cardsA <= 3 && (await fireSum(A.page)) === 3, `${cardsA}개 · 🔥 ${await fireSum(A.page)}`);
  await A.page.screenshot({ path: `${SHOTS}/sync-5-review-items.png`, fullPage: true });

  // 동기화 켜기 (서버 비어 있음 → 올리기)
  await A.page.goto(`${BASE}/settings#sync`);
  await A.page.getByTestId('sync-connect').click();
  await A.page.getByTestId('sync-upload').waitFor({ timeout: 8000 });
  check('A: 서버가 비어 있어 ‘이 기기 기록으로 시작’을 제안', true);
  await A.page.getByTestId('sync-upload').click();
  await A.page.getByTestId('sync-joined').waitFor();
  await A.page.waitForTimeout(500);
  check('A: 동기화 켜짐', (await A.page.getByTestId('sync-panel').innerText()).includes('켜짐'));
  await A.page.screenshot({ path: `${SHOTS}/sync-6-settings-on.png` });

  // ── 기기 B ──
  const B = await newDevice(browser, 'iPad (gen 7) landscape', errors, 'B');
  B.page.on('request', (r) => r.url().includes('/api/ai/') && aiCalls++);
  await B.page.goto(`${BASE}/settings#sync`);
  await B.page.getByTestId('sync-connect').click();
  await B.page.getByTestId('sync-choices').waitFor();
  const choicesB = await B.page.getByTestId('sync-choices').innerText();
  check('B: 학습 기록이 없어 ‘서버 기록 받기’를 제안', (await B.page.getByTestId('sync-download').count()) === 1, choicesB.split('\n')[0]);
  await B.page.getByTestId('sync-download').click();
  await B.page.getByTestId('sync-joined').waitFor();
  await B.page.goto(`${BASE}/review?filter=wrong`);
  await B.page.getByTestId('ri-list').waitFor({ timeout: 8000 });
  check('B: 통합 보관함이 A와 같음', JSON.stringify((await B.page.getByTestId('ri-sentence').allInnerTexts()).sort()) === JSON.stringify(sentA) && (await fireSum(B.page)) === 3);
  await B.page.goto(`${BASE}/dialogues/dlg1/memorize`);
  await B.page.getByTestId('memorize-page').waitFor();
  check('B: 대화문 진도도 받음 (5단계 완료 → 마무리 카드)', (await B.page.getByTestId('finish-practice').count()) === 1);
  check('B: 사이드바에 동기화 상태', (await B.page.getByTestId('sync-note').innerText()).includes('동기화'));
  await B.page.screenshot({ path: `${SHOTS}/sync-7-deviceB.png` });

  // B에서 📌 북마크 → 자동 동기화(5초) → A에서 받기
  await B.page.goto(`${BASE}/review?filter=wrong`);
  // 틀린 줄은 자동 북마크가 있어도 📌가 아님 → 북마크 안 된 카드에서 직접 📌
  const plainB = B.page.getByTestId('ri-card').filter({ has: B.page.locator('[data-testid="ri-bookmark"][aria-pressed="false"]') });
  check('B: 틀린 문장은 직접 북마크하기 전엔 📌가 아님', (await plainB.count()) === (await B.page.getByTestId('ri-card').count()));
  const firstB = await plainB.first().getByTestId('ri-sentence').innerText();
  await plainB.first().getByTestId('ri-bookmark').click();
  await B.page.waitForTimeout(7000);
  await A.page.goto(`${BASE}/settings#sync`);
  await A.page.getByTestId('sync-now').click();
  await A.page.waitForTimeout(1500);
  await A.page.goto(`${BASE}/review?filter=bookmark`);
  await A.page.getByTestId('ri-list').waitFor({ timeout: 8000 }).catch(() => {});
  const bmA = await A.page.getByTestId('ri-sentence').allInnerTexts();
  check('A: B에서 📌 북마크한 것을 받음 (기억하고 싶은 표현)', bmA.length === 1 && bmA[0] === firstB && (await A.page.getByTestId('ri-card').innerText()).includes('📌 북마크'), JSON.stringify(bmA));

  // 한꺼번에 지우기 보호: A에서 학습 기록 40개 지우기
  await A.page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('studyLogs', 'readwrite');
          const s = tx.objectStore('studyLogs');
          for (let i = 0; i < 40; i++) s.put({ id: `bulk-${i}`, timestamp: '2026-12-01T00:00:00.000Z', date: '2026-12-01', activity: 'preview', itemType: 'dialogue', itemId: 'dlg1', isReview: false });
          tx.oncomplete = () => (db.close(), resolve(true));
        };
      }),
  );
  await A.page.goto(`${BASE}/settings#sync`);
  await A.page.getByTestId('sync-now').click();
  await A.page.waitForTimeout(1500);
  await A.page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('studyLogs', 'readwrite');
          tx.objectStore('studyLogs').clear();
          tx.oncomplete = () => (db.close(), resolve(true));
        };
      }),
  );
  await A.page.reload();
  await A.page.getByTestId('sync-panel').waitFor();
  await A.page.getByTestId('sync-now').click();
  await A.page.getByTestId('sync-confirm-deletes').waitFor({ timeout: 8000 });
  check('A: 기록이 한꺼번에 지워지면 보내기 전에 멈추고 물어봄', (await A.page.getByTestId('sync-confirm-deletes').innerText()).includes('한꺼번에'));
  await A.page.screenshot({ path: `${SHOTS}/sync-8-confirm-deletes.png` });
  const state = await (await fetch(`${BASE}/api/sync/state`)).json();
  check('서버 기록은 지워지지 않음', state.count > 40, `서버 ${state.count}개`);

  check('AI 호출 0회', aiCalls === 0, `${aiCalls}`);
  check('화면 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('실행 중 오류', false, e instanceof Error ? e.message : String(e));
} finally {
  await browser.close();
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 통과`);
process.exit(failed.length ? 1 : 0);
