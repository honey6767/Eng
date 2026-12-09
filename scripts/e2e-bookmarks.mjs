/**
 * 북마크 문장 E2E — 대화문·암기 화면에서 드래그 저장 → 상황 예문(가짜 Gemini) → 복습 화면
 * → 오늘의 복습 방식 3가지(섞어 풀기 · 역할극 · 내 문장 만들기) → 빈칸 70% → 전체 영작 → 지우기 확인
 * 사용법: npm run build && node scripts/e2e-bookmarks.mjs (가짜 YouTube·가짜 Gemini, 외부 호출 없음)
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
const PORT = 4223;
const BASE = `http://localhost:${PORT}`;

function startServer() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], {
    stdio: 'pipe',
    // ACCESS_CODE를 넣지 않음 = 내 컴퓨터 로컬 모드 (접근 코드 검사 없음)
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ACCESS_CODE')), YOUTUBE_API_KEY: '', YOUTUBE_API_MOCK: '1', AI_GEMINI_MOCK: '1', GEMINI_API_KEY: '', YOUTUBE_QUOTA_FILE: join(tmpdir(), `mes-e2e-bm-quota-${process.pid}.json`) },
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
const readMarks = (page) => readMeta(page, 'reviewBookmarks');

/** 북마크를 지금 복습할 차례로 (시간을 넘긴 것과 같음) */
const makeDue = (page, ids) =>
  page.evaluate(
    (ids) =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('appMeta', 'readwrite');
          const st = tx.objectStore('appMeta');
          const g = st.get('reviewBookmarks');
          g.onsuccess = () => {
            const v = g.result.value;
            for (const id of ids) v.items[id].review.nextReviewAt = new Date(Date.now() - 1000).toISOString();
            st.put({ key: 'reviewBookmarks', value: v });
          };
          tx.oncomplete = () => (db.close(), resolve(true));
        };
      }),
    ids,
  );

/** 오늘의 방식이 아니면 '다른 방식'에서 고른다 */
async function chooseMode(page, mode) {
  const card = page.getByTestId('output-today');
  await card.waitFor();
  if ((await card.getAttribute('data-mode')) !== mode) await page.getByTestId(`output-mode-${mode}`).click();
  return (await card.getAttribute('data-mode')) === mode;
}

/** 글자 위치로 드래그 선택을 만든다 (아이패드에서 길게 눌러 고르는 것과 같은 결과: 문서 선택 영역) */
const select = (page, a, b) =>
  page.evaluate(
    ({ a, b }) => {
      const at = (sel, off) => {
        const el = document.querySelectorAll(sel)[sel.includes('|') ? 0 : 0];
        const full = el.textContent;
        let pos = off < 0 ? full.length + off : off;
        const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = w.nextNode())) {
          if (pos <= n.textContent.length) return [n, pos];
          pos -= n.textContent.length;
        }
        throw new Error('offset');
      };
      const [sn, so] = at(a.sel, a.off);
      const [en, eo] = at(b.sel, b.off);
      const r = document.createRange();
      r.setStart(sn, so);
      r.setEnd(en, eo);
      const s = window.getSelection();
      s.removeAllRanges();
      s.addRange(r);
      return s.toString();
    },
    { a, b },
  );

const server = await startServer();
const browser = await chromium.launch();
const errors = [];
/** AI 요청: 작업 종류별 요청 식별자 (같은 식별자로 결과를 묻는 것은 1회로 셈) */
const aiKeys = {};
const aiBodies = [];
try {
  const ctx = await browser.newContext({ ...devices['iPad (gen 7)'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text()}`));
  page.on('request', (r) => {
    if (!r.url().includes('/api/ai/extract')) return;
    const body = JSON.parse(r.postData() || '{}');
    const task = body.task ?? 'extract';
    aiBodies.push(body);
    (aiKeys[task] ??= new Set()).add(r.headers()['idempotency-key']);
  });
  await page.goto(`${BASE}/settings`);
  await page.locator('main').first().waitFor();
  await page.waitForTimeout(500);
  await seed(page);

  // ── 1. 대화문에서 드래그 → 저장 버튼 ──
  await page.goto(`${BASE}/dialogues/dlg1`);
  const l1 = '#dl-l1 [data-bm-en]';
  await page.locator(l1).waitFor();
  check('처음에는 저장 버튼 없음', (await page.getByTestId('bookmark-bar').count()) === 0);
  // "c|ould really use a cup of coff|ee" — 단어 중간에서 시작·끝
  const full1 = await page.locator(l1).textContent();
  const raw = await select(page, { sel: l1, off: full1.indexOf('ould') }, { sel: l1, off: full1.indexOf('coffee') + 4 });
  await page.getByTestId('bookmark-bar').waitFor({ timeout: 3000 }).catch(() => undefined);
  const preview = (await page.getByTestId('bookmark-preview').textContent().catch(() => '')) ?? '';
  check('영어를 드래그하면 화면 아래 "북마크 문장으로 저장" · 단어 끝까지 넓혀서 보여 줌', preview === 'could really use a cup of coffee', `선택 "${raw}" → "${preview}"`);
  await page.screenshot({ path: `${SHOTS}/bm-01-select.png` });
  await page.getByTestId('bookmark-save').click();
  await page.waitForTimeout(400);
  let marks = await readMarks(page);
  let list = Object.values(marks);
  check(
    '저장: 고른 영어 그대로 + 그 줄 영어·한국어 뜻 + 대화문 출처, 1단계(빈칸 70%) · 오늘 복습',
    list.length === 1 && list[0].text === 'could really use a cup of coffee' && list[0].contextEn === 'I could really use a cup of coffee right now.' && list[0].contextKo === '지금 커피 한 잔이 정말 필요해.' && list[0].dialogueId === 'dlg1' && list[0].level === 1 && !!list[0].review.nextReviewAt,
    JSON.stringify(list[0] ?? {}).slice(0, 200),
  );
  check('저장 후 선택이 풀리고 버튼이 사라짐', (await page.getByTestId('bookmark-bar').count()) === 0);

  // 같은 문장 다시 → 이미 저장
  await select(page, { sel: l1, off: full1.indexOf('could') }, { sel: l1, off: full1.indexOf('coffee') + 6 });
  await page.getByTestId('bookmark-save').click();
  await page.getByText('이미 저장한 문장이에요').waitFor({ timeout: 3000 }).catch(() => undefined);
  check('같은 문장을 다시 고르면 "이미 저장한 문장이에요" (하나만)', (await page.getByText('이미 저장한 문장이에요').count()) > 0 && Object.keys(await readMarks(page)).length === 1);

  // 2번 줄 전체(영어 + 한국어 뜻까지)를 고름 → 영어만 저장
  await select(page, { sel: '#dl-l2', off: 0 }, { sel: '#dl-l2', off: -1 });
  await page.getByTestId('bookmark-save').click();
  await page.waitForTimeout(400);
  list = Object.values(await readMarks(page));
  const m2 = list.find((x) => x.lineIds?.includes('l2'));
  check('한국어 뜻까지 함께 골라도 영어만 저장 (뜻은 따로)', m2?.text === 'We ran out of coffee this morning.' && m2?.contextKo === '우리 커피 다 떨어졌어.', m2?.text);

  // 한국어만 고르면 버튼 없음
  await select(page, { sel: '#dl-l3 p.text-muted', off: 0 }, { sel: '#dl-l3 p.text-muted', off: -1 });
  await page.waitForTimeout(500);
  check('한국어만 고르면 저장 버튼이 뜨지 않음', (await page.getByTestId('bookmark-bar').count()) === 0);
  await page.evaluate(() => window.getSelection().removeAllRanges());

  // 암기 화면에서도
  await page.goto(`${BASE}/dialogues/dlg1/memorize`);
  await page.getByTestId('memorize-line').first().waitFor();
  const ml = '[data-bm-line="l3"] [data-bm-en]';
  const full3 = await page.locator(ml).textContent();
  await select(page, { sel: ml, off: full3.indexOf('go') }, { sel: ml, off: full3.length });
  await page.getByTestId('bookmark-save').click();
  await page.waitForTimeout(400);
  list = Object.values(await readMarks(page));
  check('암기 화면에서도 드래그 저장', list.some((x) => x.text === 'go grab some.' && x.contextKo === '그럼 나가서 좀 사 오자.'), list.map((x) => x.text).join(' | '));

  // ── 상황 예문: 저장 뒤 잠시 기다렸다 한 번에 요청 (가짜 Gemini) ──
  let exs = {};
  for (let t = 0; t < 60 && Object.keys(exs).length < 3; t++) {
    await page.waitForTimeout(1000);
    exs = await readMeta(page, 'bookmarkExamples');
  }
  check('저장한 북마크마다 문장 속 Chunk + 상황 예문 3개 (Gemini 요청 1회로 묶어서)', Object.keys(exs).length === 3 && Object.values(exs).every((x) => x.examples.length === 3 && x.chunks.length >= 1 && x.version === 'bx2') && aiKeys.bmexamples?.size === 1, `${Object.keys(exs).length}개 · 요청 ${aiKeys.bmexamples?.size ?? 0}회`);
  const sentItems = aiBodies.find((b) => b.task === 'bmexamples')?.items ?? [];
  check('대화문에서 배운 ★ Chunk를 힌트로 함께 보냄 (could use)', sentItems.some((x) => x.text === 'could really use a cup of coffee' && x.hints?.includes('could use')), JSON.stringify(sentItems.map((x) => x.hints ?? [])));

  // ── 2. 복습 화면 ──
  await page.goto(`${BASE}/review`);
  const rv = page.getByTestId('review-bookmarks');
  await rv.waitFor();
  check('복습 화면에 "오늘의 아웃풋 복습 · (오늘 방식)" · 북마크 3개', /오늘의 아웃풋 복습 · (🎭 역할극|✍️ 내 문장 만들기|🔀 섞어 풀기)/.test(await rv.innerText()) && /오늘 복습할 북마크 3개/.test(await rv.innerText()), (await rv.innerText()).slice(0, 80));

  // ── 3. 북마크 문장 화면 ──
  await page.goto(`${BASE}/bookmarks`);
  await page.getByTestId('bookmark-due-count').waitFor();
  check('북마크 문장 화면: 오늘 복습 3개 · 목록 3개 · 문장마다 상황 예문', (await page.getByTestId('bookmark-due-count').innerText()).startsWith('오늘 복습할 북마크 3개 · 빈칸 70% 3개') && (await page.getByTestId('bookmark-row').count()) === 3 && (await page.getByTestId('bookmark-row-examples').count()) === 3);
  check('오늘의 복습 방식 1개 + 다른 방식 2개 버튼', /역할극|내 문장 만들기|섞어 풀기/.test(await page.getByTestId('output-mode').innerText()) && (await page.locator('[data-testid^="output-mode-"]').count()) === 2);
  await page.screenshot({ path: `${SHOTS}/bm-02-list.png`, fullPage: true });

  // ── 3a. 섞어 풀기 (공부한 대화문·틀린 표현이 아직 없으니 북마크 영작 3문제) ──
  check('섞어 풀기 고르기', await chooseMode(page, 'mixed'));
  await page.getByTestId('bookmark-start').click();
  const q = page.getByTestId('bookmark-question');
  await q.waitFor();
  const answers = {};
  for (const x of Object.values(await readMarks(page))) answers[x.contextKo] = x;
  const rated = [];
  for (let i = 0; i < 3; i++) {
    const prompt = await page.getByTestId('bookmark-prompt').innerText();
    const item = answers[prompt];
    const blanks = await page.getByTestId('bookmark-blank').count();
    const words = item.text.match(/[A-Za-z0-9]+(?:'[A-Za-z]+)*/g).length;
    const expectBlank = words === 1 ? 1 : Math.min(words - 1, Math.max(1, Math.round(words * 0.7)));
    check(`문제 ${i + 1}: 한국어 뜻 + 고른 부분 단어 ${words}개 중 ${expectBlank}개(70%) 빈칸 · 나머지 줄은 문맥`, blanks === expectBlank, `빈칸 ${blanks} · ${await page.getByTestId('bookmark-cloze').innerText()}`);
    if (i === 0) await page.screenshot({ path: `${SHOTS}/bm-03-question.png` });
    if (i === 0) {
      await page.getByTestId('bookmark-input').fill(item.text.toUpperCase());
      await page.getByTestId('bookmark-check').click();
      const auto = await page.getByTestId('bookmark-auto').innerText();
      check('정답 확인: 대소문자 무시 100% · "확실히 외웠어요"를 추천', /100% 맞음/.test(auto) && (await page.getByTestId('bookmark-rate-easy').getAttribute('class')).includes('bg-brand'), auto);
      check('정답 확인 뒤 문장 속 Chunk + 상황 예문 3개', (await page.getByTestId('bookmark-example').count()) === 3 && (await page.getByTestId('bookmark-chunk').count()) >= 1);
      await page.screenshot({ path: `${SHOTS}/bm-04-checked.png`, fullPage: true });
      await page.getByTestId('bookmark-rate-easy').click();
      rated.push([item.id, 'easy']);
    } else if (i === 1) {
      await page.getByTestId('bookmark-input').fill('we out coffee');
      await page.getByTestId('bookmark-check').click();
      const ans = await page.getByTestId('bookmark-answer').innerHTML();
      check('놓친 단어는 빨간색으로 표시', /text-danger/.test(ans));
      await page.getByTestId('bookmark-rate-wrong').click();
      rated.push([item.id, 'wrong']);
    } else {
      await page.getByTestId('bookmark-check').click();
      check('말로 해 봤어요 → 정답만 보여 줌', (await page.getByTestId('bookmark-answer').innerText()) === item.text);
      await page.getByTestId('bookmark-rate-hard').click();
      rated.push([item.id, 'hard']);
    }
    await page.waitForTimeout(300);
  }
  await page.getByTestId('bookmark-summary').waitFor();
  check('마치면 결과 요약', /1 \/ 3 잘했어요/.test(await page.getByTestId('bookmark-summary').innerText()));
  marks = await readMarks(page);
  const [easyId] = rated.find((r) => r[1] === 'easy');
  const [wrongId] = rated.find((r) => r[1] === 'wrong');
  const [hardId] = rated.find((r) => r[1] === 'hard');
  const hrs = (iso) => (Date.parse(iso) - Date.now()) / 3600000;
  check('확실히 → 2단계(전체 영작) · 1일 뒤', marks[easyId].level === 2 && Math.abs(hrs(marks[easyId].review.nextReviewAt) - 24) < 1);
  check('틀림 → 1단계 그대로 · 10분 뒤 다시', marks[wrongId].level === 1 && hrs(marks[wrongId].review.nextReviewAt) * 60 < 11);
  check('겨우 → 1단계 그대로 · 1일 뒤', marks[hardId].level === 1 && Math.abs(hrs(marks[hardId].review.nextReviewAt) - 24) < 1);
  await page.getByTestId('bookmark-done').click();
  check('목록: 오늘 남은 복습 0개 (틀린 문장은 10분 뒤)', (await page.getByTestId('bookmark-due-count').innerText()).startsWith('오늘 복습할 북마크 0개'));

  // ── 3b. 역할극: 상대 대사 → 내 대사(빈칸) → 상대의 대답 ──
  const byLine = (l) => Object.values(marks).find((x) => x.lineIds[0] === l);
  await makeDue(page, Object.keys(marks));
  await page.reload();
  check('역할극 고르기', await chooseMode(page, 'roleplay'));
  await page.getByTestId('bookmark-start').click();
  await q.waitFor();
  for (let i = 0; i < 3; i++) {
    const item = answers[await page.getByTestId('bookmark-prompt').innerText()];
    const line = item.lineIds[0];
    const partner = (await page.getByTestId('roleplay-partner').innerText().catch(() => '')) ?? '';
    const kindOk = (await q.getAttribute('data-kind')) === 'roleplay';
    if (line === 'l1') check('역할극: 첫 줄이면 내가 먼저 시작', kindOk && partner === '' && (await page.getByTestId('roleplay-scene').innerText()).includes('내가 먼저'));
    if (line === 'l2') check('역할극: 상대 대사(A) 다음 내 차례(B)', kindOk && partner.includes('I could really use a cup of coffee right now.') && partner.includes('상대 (A)'), partner.replace(/\n/g, ' / '));
    if (item.id === easyId) check('역할극에서도 2단계 문장은 내 대사 전체가 빈칸', (await q.getAttribute('data-level')) === '2' && (await page.getByTestId('bookmark-blank').count()) === item.text.match(/[A-Za-z0-9]+(?:'[A-Za-z]+)*/g).length);
    if (i === 0) await page.screenshot({ path: `${SHOTS}/bm-05-roleplay.png` });
    await page.getByTestId('bookmark-check').click();
    const reply = (await page.getByTestId('roleplay-reply').innerText().catch(() => '')) ?? '';
    if (line === 'l1') check('정답 확인 뒤 상대의 대답이 이어짐', reply.includes('We ran out of coffee this morning.'), reply.replace(/\n/g, ' / '));
    if (line === 'l2') check('l2 다음 상대 대답은 l3', reply.includes("Then let's go grab some."));
    await page.getByTestId('bookmark-rate-hard').click();
    await page.waitForTimeout(300);
  }
  await page.getByTestId('bookmark-summary').waitFor();
  check('역할극 3문제 마침', /0 \/ 3 잘했어요/.test(await page.getByTestId('bookmark-summary').innerText()));
  await page.getByTestId('bookmark-done').click();

  // ── 3c. 내 문장 만들기: 표현 + 상황 예문을 보고 내 문장 → (원하면) Gemini가 봐 줌 ──
  marks = await readMarks(page);
  await makeDue(page, [byLine('l1').id]);
  await page.reload();
  check('내 문장 만들기 고르기', await chooseMode(page, 'mysentence'));
  await page.getByTestId('bookmark-start').click();
  await page.getByTestId('mysentence-question').waitFor();
  const target = await page.getByTestId('mysentence-target').innerText();
  check('표현과 Chunk·상황 예문을 먼저 보여 줌', target === byLine('l1').text && (await page.getByTestId('bookmark-example').count()) === 3 && (await page.getByTestId('bookmark-chunk').count()) >= 1);
  await page.getByTestId('mysentence-input').fill(`i ${target} after work`);
  await page.getByTestId('mysentence-check').click();
  check('다 썼어요 → 표현을 넣었는지 표시', /표현을 넣었어요/.test(await page.getByTestId('mysentence-usage').innerText()));
  await page.getByTestId('mysentence-ai').click();
  await page.getByTestId('mysentence-feedback').waitFor({ timeout: 40000 });
  const fb = await page.getByTestId('mysentence-feedback').innerText();
  check('✨ 자연스러운지 봐 주기 → 고친 문장 + 한국어 설명', fb.includes(`I ${target} after work`) && /대문자/.test(fb), fb.replace(/\n/g, ' / '));
  await page.screenshot({ path: `${SHOTS}/bm-06-mysentence.png`, fullPage: true });
  const lvBefore = byLine('l1').level;
  await page.getByTestId('mysentence-rate-easy').click();
  await page.getByTestId('bookmark-summary').waitFor();
  marks = await readMarks(page);
  check('내 문장 평가: 단계는 그대로, 복습 간격만 (다음 복습 미래로)', byLine('l1').level === lvBefore && Date.parse(byLine('l1').review.nextReviewAt) > Date.now() + 3600000);
  await page.getByTestId('bookmark-done').click();

  // ── 3d. 섞어 풀기: 공부한 대화문이 생기면 핵심 표현 영작이 섞임 ──
  await page.evaluate((NOW) => new Promise((resolve) => {
    const req = indexedDB.open('my-english-study');
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('dialogueProgress', 'readwrite');
      tx.objectStore('dialogueProgress').put({ id: 'dlg1', dialogueId: 'dlg1', currentStep: 2, highestCompletedStep: 1, stepResults: [], memorized: false, memorizedAt: null, blankMastery: {}, updatedAt: NOW });
      tx.oncomplete = () => (db.close(), resolve(true));
    };
  }), NOW);
  await page.reload();
  await chooseMode(page, 'mixed');
  await page.getByTestId('bookmark-start').click();
  let practiceN = 0;
  let total = 0;
  for (let i = 0; i < 12; i++) {
    await page.waitForTimeout(250);
    if (await page.getByTestId('bookmark-summary').count()) break;
    total++;
    if (await page.getByTestId('practice-question').count()) {
      practiceN++;
      await page.getByTestId('practice-check').click();
      await page.getByTestId('practice-right').click();
    } else {
      await page.getByTestId('bookmark-check').click();
      await page.getByTestId('bookmark-rate-hard').click();
    }
  }
  check('섞어 풀기: 북마크 + 핵심 표현 영작을 섞어 5~10문제', total >= 5 && total <= 10 && practiceN >= 1, `${total}문제 · 핵심 표현 ${practiceN}`);
  await page.getByTestId('bookmark-done').click();

  // ── 4. 지우기는 확인 후 ──
  const before = Object.values(await readMarks(page)).filter((x) => !x.removedAt).length;
  await page.getByTestId('bookmark-remove').first().click();
  await page.getByRole('alertdialog').getByRole('button', { name: '취소' }).click();
  check('지우기 → 취소하면 그대로', Object.values(await readMarks(page)).filter((x) => !x.removedAt).length === before);
  await page.getByTestId('bookmark-remove').first().click();
  await page.getByRole('alertdialog').getByRole('button', { name: '지우기', exact: true }).click();
  await page.waitForTimeout(300);
  check('지우기 → 확인하면 목록에서 빠짐 (기록은 지움 표시만)', Object.values(await readMarks(page)).filter((x) => !x.removedAt).length === before - 1 && Object.keys(await readMarks(page)).length === 3 && (await page.getByTestId('bookmark-row').count()) === before - 1);
  check('지운 북마크의 상황 예문은 다시 요청하지 않음', ((await page.getByTestId('examples-maker').count()) === 0));

  // ── 5. 암기 화면 '✗ 이 줄 틀렸어요' → 같은 북마크 복습으로 ──
  await page.goto(`${BASE}/dialogues/dlg1/memorize`);
  await page.getByTestId('step-4').click();
  const line1 = page.locator('[data-bm-line="l1"]');
  await line1.getByTestId('mark-line').click();
  await page.waitForTimeout(600);
  const full = 'I could really use a cup of coffee right now.';
  const findMark = async () => Object.values(await readMarks(page)).find((x) => x.text === full);
  let lm = await findMark();
  check('✗ 이 줄 틀렸어요 → 북마크 복습에 들어옴 (1단계 · 오늘 복습 · 틀린 줄 표시)', !!lm && !lm.removedAt && lm.level === 1 && lm.autoFromMistake && !!lm.fromMistake && Date.parse(lm.review.nextReviewAt) <= Date.now() + 1000, JSON.stringify(lm ?? {}).slice(0, 160));
  await line1.getByTestId('mark-line').click();
  await page.waitForTimeout(600);
  lm = await findMark();
  check('표시를 취소하면 (복습 전이라) 북마크 복습에서도 빠짐', !!lm?.removedAt);
  await line1.getByTestId('mark-line').click();
  await page.waitForTimeout(600);
  lm = await findMark();
  check('다시 표시하면 다시 들어옴', !!lm && !lm.removedAt);
  let note = null;
  for (let t = 0; t < 60 && !note; t++) {
    await page.waitForTimeout(1000);
    note = (await readMeta(page, 'bookmarkExamples'))[lm.id] ?? null;
  }
  check('틀린 줄도 잠시 뒤 Chunk 설명·예문을 만듦 (힌트: could use)', !!note && note.chunks.length >= 1 && aiBodies.filter((b) => b.task === 'bmexamples').some((b) => b.items.some((x) => x.text === full && x.hints?.includes('could use'))));
  await page.goto(`${BASE}/bookmarks`);
  const row = page.getByTestId('bookmark-row').filter({ hasText: full });
  check('북마크 목록에 "✗ 틀린 줄" 표시', /✗ 틀린 줄/.test(await row.innerText()));
  await chooseMode(page, 'roleplay');
  await page.getByTestId('bookmark-start').click();
  let sawBadge = false;
  for (let i = 0; i < 6 && !(await page.getByTestId('bookmark-summary').count()); i++) {
    if ((await page.getByTestId('bookmark-prompt').innerText()) === '지금 커피 한 잔이 정말 필요해.' && (await page.getByTestId('bookmark-question').innerText()).includes('✗ 틀렸던 줄')) {
      sawBadge = true;
      await page.screenshot({ path: `${SHOTS}/bm-07-mistake-line.png`, fullPage: true });
    }
    await page.getByTestId('bookmark-check').click();
    await page.getByTestId('bookmark-rate-hard').click();
    await page.waitForTimeout(300);
  }
  check('복습 문제에 "✗ 틀렸던 줄" 표시 · 북마크와 같은 복습에서 나옴', sawBadge);

  // ── 6. 암기 화면 오른쪽 '💬 AI에게 물어보기' → ☆ 북마크 → 복습에 '💭 헷갈렸던 표현'으로 작게 ──
  await page.goto(`${BASE}/dialogues/dlg1/memorize`);
  const panel = page.getByTestId('ask-panel');
  await panel.waitFor();
  const pb = await panel.boundingBox();
  const lb = await page.getByTestId('memorize-lines').boundingBox();
  check('아이패드 화면에서 질문 패널이 대화문 오른쪽에 · 처음엔 줄을 고르라는 안내', pb.x > lb.x + lb.width - 5 && Math.abs(pb.y - lb.y) < 40 && (await page.getByTestId('ask-empty').count()) === 1, `패널 x=${Math.round(pb.x)} · 대화문 끝 x=${Math.round(lb.x + lb.width)}`);
  const line2 = page.locator('[data-bm-line="l2"]');
  await line2.getByTestId('ask-line').click();
  check('줄의 💬 질문 → 그 문장이 패널에', (await page.getByTestId('ask-sentence').innerText()).includes('We ran out of coffee this morning.'));
  await page.getByTestId('ask-template').filter({ hasText: '이렇게 말해도 돼요?' }).click();
  await page.keyboard.type("We're out of coffee");
  const qText = await page.getByTestId('ask-input').inputValue();
  check('질문 고르기 → 따옴표 안에 내 문장을 바로 입력', qText === "“We're out of coffee”라고 말해도 돼요? 원어민도 많이 써요?", qText);
  const hadL2 = Object.values(await readMarks(page)).some((x) => !x.removedAt && x.lineIds.includes('l2'));
  await page.getByTestId('ask-send').click();
  await page.getByTestId('ask-answer').first().waitFor({ timeout: 60000 });
  const ans = await page.getByTestId('ask-answer').first().innerText();
  const askBody = aiBodies.find((b) => b.task === 'ask');
  check('답 · 내가 생각한 문장 판정 · 다른 표현', ans.includes("We're out of coffee") && ans.includes('원어민이 많이 써요') && ans.includes('I could go for a coffee.') && !ans.includes('원래 문장 (앱이 빼야 함)'), ans.replace(/\n/g, ' / ').slice(0, 200));
  check('앞뒤 줄을 함께 보내 상황을 알려 줌', askBody?.contextEn === "A: I could really use a cup of coffee right now. / B: We ran out of coffee this morning. / A: Then let's go grab some." && askBody?.origin === 'user', askBody?.contextEn);
  await page.screenshot({ path: `${SHOTS}/bm-08-ask.png` });
  await page.getByTestId('ask-template').filter({ hasText: '이렇게 말해도 돼요?' }).click();
  await page.keyboard.type("We're out of coffee");
  await page.getByTestId('ask-send').click();
  await page.waitForTimeout(800);
  check('같은 질문은 저장된 답을 보여 줌 (새 요청 없음)', (await page.getByTestId('ask-answer').count()) === 1 && aiKeys.ask?.size === 1 && (await page.getByText('같은 질문의 답이 이미 있어요').count()) > 0);
  await page.getByTestId('ask-save').click();
  await page.waitForTimeout(500);
  const qs = Object.values(await readMeta(page, 'sentenceQuestions'));
  const l2bm = Object.values(await readMarks(page)).find((x) => !x.removedAt && x.lineIds.includes('l2'));
  check('☆ 북마크 → 질문 저장 · 그 줄도 북마크 복습에 (이미 있으면 그대로)', qs.length === 1 && qs[0].saved === true && (await page.getByTestId('ask-answer').getAttribute('data-saved')) === 'true' && !!l2bm, `원래 북마크 ${hadL2 ? '있음' : '없음'}`);
  await page.getByTestId('ask-line').first().click();
  check('다른 줄을 고르면 그 줄의 질문만 보임', (await page.getByTestId('ask-answer').count()) === 0);
  if (!hadL2) {
    for (let t = 0; t < 30 && !(await readMeta(page, 'bookmarkExamples'))[l2bm.id]; t++) await page.waitForTimeout(1000);
  }
  await makeDue(page, [l2bm.id]);
  await page.goto(`${BASE}/bookmarks`);
  const row2 = page.getByTestId('bookmark-row').filter({ has: page.getByTestId('bookmark-row-confused') });
  await row2.first().waitFor({ timeout: 5000 }).catch(() => {});
  check('북마크 목록에 "💭 헷갈렸던 표현 1개"', (await row2.count()) === 1 && (await row2.innerText()).includes('💭 헷갈렸던 표현 1개'), `${await row2.count()}줄 · ${(await row2.allInnerTexts()).join(' | ').replace(/\n/g, ' / ').slice(0, 200)}`);
  await chooseMode(page, 'roleplay');
  await page.getByTestId('bookmark-start').click();
  let sawHint = false;
  let sawNote = false;
  for (let i = 0; i < 6 && !(await page.getByTestId('bookmark-summary').count()); i++) {
    const mineQ = (await page.getByTestId('bookmark-prompt').innerText()) === '우리 커피 다 떨어졌어.';
    if (mineQ) sawHint = (await page.getByTestId('confused-hint').count()) === 1 && !(await page.getByTestId('bookmark-question').innerText()).includes("We're out of coffee");
    await page.getByTestId('bookmark-check').click();
    if (mineQ) {
      const n = await page.getByTestId('confused-notes').innerText().catch(() => '');
      sawNote = n.includes("We're out of coffee") && n.includes('원어민이 많이 써요');
      await page.getByTestId('confused-notes').scrollIntoViewIfNeeded().catch(() => {});
      await page.screenshot({ path: `${SHOTS}/bm-09-confused.png` });
    }
    await page.getByTestId('bookmark-rate-hard').click();
    await page.waitForTimeout(300);
  }
  check('복습: 정답 확인 전에는 "헷갈렸던 표현이 있어요"만 · 답을 미리 보여 주지 않음', sawHint);
  check('복습: 정답 확인 뒤 헷갈렸던 내 문장과 판정을 작게 보여 줌', sawNote);

  // ── 7. 통합 복습 보관함 (앱을 열면 북마크·틀린 표현을 하나로 옮김 · 원본은 그대로) ──
  const srcBefore = JSON.stringify([await readMeta(page, 'reviewBookmarks'), await readMeta(page, 'mistakeBox')]);
  await page.goto(`${BASE}/`);
  await page.locator('main').first().waitFor();
  let ri = {};
  for (let t = 0; t < 20 && !Object.keys(ri).length; t++) {
    await page.waitForTimeout(300);
    ri = await readMeta(page, 'reviewItems');
  }
  const liveBm = Object.values(await readMarks(page)).filter((x) => !x.removedAt);
  const liveMk = Object.values(await readMeta(page, 'mistakeBox')).filter((x) => !x.removedAt);
  const items = Object.values(ri).filter((x) => !x.removedAt);
  const l1item = items.find((x) => x.sentence === full);
  check('통합 보관함: 북마크·틀린 표현이 모두 한 형식으로 (문장마다 한 항목)', liveBm.every((b) => items.some((x) => x.sources.bookmarkIds.includes(b.id) && x.isBookmarked)) && liveMk.every((m) => items.some((x) => x.sources.mistakeIds.includes(m.id))), `${items.length}개 · 북마크 ${liveBm.length} · 틀린 표현 ${liveMk.length}`);
  check('같은 줄의 북마크 + 틀린 줄 → 한 항목 (📌 + 🔥) · 핵심 Chunk · 출처 Day 11', !!l1item && l1item.isBookmarked && l1item.wrongCount >= 1 && l1item.coreChunk === 'could use' && l1item.sourceDay === 11 && [0, 1, 2, 3].includes(l1item.masteryLevel) && !!l1item.nextReviewDate, JSON.stringify(l1item ?? {}).slice(0, 220));
  check('옮겨도 원래 북마크·틀린 표현 기록은 그대로', JSON.stringify([await readMeta(page, 'reviewBookmarks'), await readMeta(page, 'mistakeBox')]) === srcBefore);

  // ── 8. 통합 복습 탭 화면 ──
  await page.goto(`${BASE}/review`);
  await page.getByTestId('ri-list').waitFor();
  const chip = async (k) => Number((await page.getByTestId(`ri-filter-${k}`).innerText()).match(/(\d+)\s*$/)?.[1] ?? -1);
  const liveItems = Object.values(await readMeta(page, 'reviewItems')).filter((x) => !x.removedAt);
  check('복습 탭: 필터 칩 4개 (전체·자주 틀린 표현·기억하고 싶은 표현·마스터 완료) + 개수', (await chip('all')) === liveItems.length && (await chip('wrong')) === liveItems.filter((x) => x.wrongCount > 0).length && (await chip('bookmark')) === liveItems.filter((x) => x.isBookmarked).length && (await chip('master')) === 0 && (await page.getByTestId('ri-card').count()) === liveItems.length, `전체 ${await chip('all')} · 틀림 ${await chip('wrong')} · 북마크 ${await chip('bookmark')}`);
  const l1card = page.getByTestId('ri-card').filter({ hasText: full });
  const l1text = await l1card.innerText();
  check('카드: 🔥 n회 틀림 · 📌 북마크 · 핵심 표현 · Day · 숙련도', /🔥 \d+회 틀림/.test(l1text) && l1text.includes('📌 북마크') && (await l1card.getByTestId('ri-core').innerText()) === 'could use' && l1text.includes('Day 11') && (await l1card.getByTestId('ri-mastery').count()) === 1, l1text.replace(/\n/g, ' / ').slice(0, 200));
  await l1card.getByTestId('ri-details').locator('summary').click();
  check('카드 펼치기: Chunk 설명·상황 예문', /Chunk \d개/.test(await l1card.getByTestId('ri-details').innerText()));
  await page.screenshot({ path: `${SHOTS}/bm-10-review-tab.png`, fullPage: true });
  await page.getByTestId('ri-filter-wrong').click();
  await page.waitForTimeout(400);
  check('자주 틀린 표현 필터 → 틀린 문장만 · 주소에 남음', page.url().endsWith('/review?filter=wrong') && (await page.getByTestId('ri-card').count()) === (await chip('wrong')) && (await page.getByTestId('ri-card').allInnerTexts()).every((t) => /🔥/.test(t)), `${page.url()} · 카드 ${await page.getByTestId('ri-card').count()} · 칩 ${await chip('wrong')} · ${(await page.getByTestId('ri-card').allInnerTexts()).map((t) => t.slice(0, 40).replace(/\n/g, ' ')).join(' | ')}`);
  await page.getByTestId('ri-filter-bookmark').click();
  await page.waitForTimeout(400);
  const l2card = page.getByTestId('ri-card').filter({ hasText: 'We ran out of coffee this morning.' });
  // 틀린 기록이 없는 북마크 해제 → 확인 (취소하면 그대로)
  await l2card.getByTestId('ri-bookmark').click();
  await page.getByRole('button', { name: '취소' }).click();
  await page.waitForTimeout(300);
  check('틀린 기록 없는 문장의 북마크 해제 → 먼저 확인 · 취소하면 그대로', (await l2card.count()) === 1);
  await l2card.getByTestId('ri-bookmark').click();
  await page.getByRole('button', { name: '해제하기' }).click();
  await page.waitForTimeout(800);
  const l2item = Object.values(await readMeta(page, 'reviewItems')).find((x) => x.sentence === 'We ran out of coffee this morning.');
  check('확인하면 북마크 해제 → 보관함에서 빠짐 (지움 표시만)', (await l2card.count()) === 0 && !!l2item?.removedAt);
  await page.getByTestId('ri-filter-all').click();
  await page.waitForTimeout(400);
  await page.getByTestId('ri-card').filter({ hasText: full }).getByTestId('ri-remove').click();
  await page.getByRole('button', { name: '취소' }).click();
  check('지우기 → 취소하면 그대로', (await page.getByTestId('ri-card').filter({ hasText: full }).count()) === 1);
  // 메뉴: 북마크·틀린 표현 보관함 메뉴는 없고, 그 화면에서도 복습 탭이 켜짐
  await page.goto(`${BASE}/more`);
  const more = await page.locator('main').innerText();
  await page.goto(`${BASE}/bookmarks`);
  const tabOn = await page.locator('nav[aria-label="하단 메뉴"] a[aria-current="page"]').innerText();
  check('메뉴: 북마크 문장·틀린 표현 보관함은 복습 탭 하나로 (더보기에 없음 · 그 화면에서 복습 탭 켜짐)', !more.includes('북마크 문장') && !more.includes('틀린 표현 보관함') && tabOn.includes('복습'), tabOn);

  const counts = Object.fromEntries(Object.entries(aiKeys).map(([k, v]) => [k, v.size]));
  const want = { bmexamples: hadL2 ? 2 : 3, sentcheck: 1, ask: 1 };
  check('AI 요청은 Chunk·예문(북마크 묶음 + 틀린 줄) + 내 문장 봐 주기 1회 + 질문 1회뿐', JSON.stringify(counts) === JSON.stringify(want), `${JSON.stringify(counts)} (기대 ${JSON.stringify(want)})`);
  check('콘솔·페이지 오류 없음', errors.length === 0, errors.slice(0, 3).join(' / '));
} catch (e) {
  check('실행 중 오류 없음', false, String(e?.stack ?? e).slice(0, 400));
} finally {
  await browser.close();
  server.kill();
}
const ok = results.filter((r) => r.ok).length;
console.log(`${ok}/${results.length} 통과`);
process.exit(ok === results.length ? 0 : 1);
