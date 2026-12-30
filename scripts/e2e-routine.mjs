/**
 * 한 줄기 루틴: ✍️ 내 문장 만들기(AI 교정 · 원클릭 저장) → 🗣 한글 보고 영어로 뱉기(한 판 5문장 · 힌트 · 두 버튼) E2E (아이패드 화면, 가짜 Gemini)
 * 사용법: npm run build && node scripts/e2e-routine.mjs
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
const PORT = 4241;
const BASE = `http://localhost:${PORT}`;

function startServer() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], {
    stdio: 'pipe',
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ACCESS_CODE')), YOUTUBE_API_KEY: '', YOUTUBE_API_MOCK: '1', AI_GEMINI_MOCK: '1', GEMINI_API_KEY: '', YOUTUBE_QUOTA_FILE: join(tmpdir(), `mes-e2e-routine-quota-${process.pid}.json`) },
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


const studyLogs = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const r = db.transaction('studyLogs').objectStore('studyLogs').getAll();
          r.onsuccess = () => (db.close(), resolve(r.result));
        };
      }),
  );
const course = (page) => page.$$eval('[data-testid^="course-step-"]', (els) => Object.fromEntries(els.map((e) => [e.dataset.testid.replace('course-step-', ''), e.dataset.status])));
const toastHas = (page, re) => waitFor(async () => (await page.locator('[role="status"]').allInnerTexts()).some((t) => re.test(t)));
const DAY = 86400000;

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

  await page.goto(`${BASE}/`);
  await page.getByTestId('course').waitFor();
  await waitFor(async () => Object.keys(await course(page)).length === 3);

  // ── 1. ✍️ 내 문장 만들기 ──
  await page.goto(`${BASE}/?step=mine`);
  await page.getByTestId('course-mine').waitFor();
  await page.getByTestId('course-mine-open').tap();
  await page.getByTestId('mine-maker').waitFor();
  await waitFor(async () => (await page.getByTestId('mine-chunk').count()) > 0);
  const chips = page.getByTestId('mine-chunk');
  const nChips = await chips.count();
  check('오늘 외운 대화문 표현이 칩으로 · 처음 1개 골라져 있음', nChips >= 1 && (await chips.first().getAttribute('aria-pressed')) === 'true', `${nChips}개`);
  if (nChips >= 3) {
    await chips.nth(1).tap();
    await chips.nth(2).tap();
    const on = await chips.evaluateAll((els) => els.filter((e) => e.getAttribute('aria-pressed') === 'true').length);
    check('표현은 최대 2개까지만 골라짐', on === 2);
  }
  // 🎯 연습 모드 (기본)
  const aiP = aiCalls.length;
  await page.getByTestId('practice-item').first().waitFor({ timeout: 5000 });
  check('2단계는 🎯 연습 모드가 기본 · 탭 2개 · 들어오자마자 준비된 예문 (AI 0회 · 뽑기 버튼 없음)', (await page.getByTestId('mine-mode-practice').getAttribute('aria-selected')) === 'true' && (await page.getByTestId('mine-mode-direct').count()) === 1 && (await page.getByTestId('practice-draw').count()) === 0 && (await page.getByTestId('mine-ko').count()) === 0 && aiCalls.length === aiP);
  const pickedChunks = await chips.evaluateAll((els) => els.filter((e) => e.getAttribute('aria-pressed') === 'true').map((e) => e.querySelector('.en').textContent.replace(/^✓ /, '')));
  const prepTexts = (await page.getByTestId('practice-item').allInnerTexts()).join(' ');
  check('준비 예문 3개 · 영어는 가려짐 · 고른 표현으로', (await page.getByTestId('practice-item').count()) === 3 && (await page.getByTestId('practice-en').count()) === 0 && (prepTexts.includes(pickedChunks[0]) || /일상 회화/.test(await page.getByTestId('practice-note').innerText())), pickedChunks.join(','));
  const p1 = page.getByTestId('practice-item').first();
  await p1.getByTestId('practice-reveal').tap();
  const ans = await p1.getByTestId('practice-en').inputValue();
  check('정답 확인 → 준비된 영어 정답 + 한국어 뜻 (고칠 수 있는 칸)', ans.length > 3 && !/Mock/.test(ans) && (await p1.getByTestId('practice-ko-edit').inputValue()) === (await p1.getByTestId('practice-ko').innerText()), ans);
  const PEN = "I'm gonna grab a bite after work.";
  await p1.getByTestId('practice-en').fill(PEN);
  await p1.getByTestId('practice-ko-edit').fill('퇴근하고 간단히 뭐 좀 먹을 거야.');
  await page.screenshot({ path: `${SHOTS}/routine-00-practice.png` });
  await p1.getByTestId('practice-save').tap();
  check('살짝 고쳐서 + 내 문장 → 저장', await waitFor(async () => (await activeChunks(page)).some((c) => c.en === PEN && c.ko === '퇴근하고 간단히 뭐 좀 먹을 거야.')));
  if (await page.getByTestId('practice-more-prepared').count()) {
    await page.getByTestId('practice-more-prepared').tap();
    check('📚 준비된 예문 더 보기 → 더 나옴 (AI 0회)', (await page.getByTestId('practice-item').count()) > 3 && aiCalls.length === aiP);
  }
  await page.reload();
  await page.getByTestId('practice-item').first().waitFor({ timeout: 5000 });
  check('다시 열어도 준비 예문 바로 (AI 0회)', (await page.getByTestId('practice-item').count()) === 3 && aiCalls.length === aiP && (await page.getByTestId('practice-ai').count()) === 0);
  for (const c of await page.getByTestId('mine-chunk').all()) if ((await c.getAttribute('aria-pressed')) === 'true') await c.tap();
  check('표현 칩은 선택 사항 — 모두 빼면 오늘의 일상 회화 예문 3개 (AI 0회)', (await page.getByTestId('mine-chunk').evaluateAll((els) => els.filter((e) => e.getAttribute('aria-pressed') === 'true').length)) === 0 && /일상 회화/.test(await page.getByTestId('practice-note').innerText()) && (await page.getByTestId('practice-item').count()) === 3 && aiCalls.length === aiP);
  await page.getByTestId('practice-more').tap();
  await page.getByTestId('practice-ai').waitFor({ timeout: 40000 });
  check('🔄 다른 예문 3개 (선택) → AI 1회 · 준비 예문 아래에 AI 예문 3개', aiCalls.length === aiP + 1 && (await page.getByTestId('practice-item').count()) === 6 && /\[연습 1-1\]/.test(await page.getByTestId('practice-ai').innerText()));
  await page.reload();
  await page.getByTestId('practice-ai').waitFor({ timeout: 5000 });
  check('오늘 받은 AI 예문은 다시 열어도 그대로 (AI 다시 안 부름)', aiCalls.length === aiP + 1);
  await page.getByTestId('mine-chunk').first().tap();
  // ✍️ 직접 모드
  await page.getByTestId('mine-mode-direct').tap();
  await page.getByTestId('mine-ko').waitFor();
  check('✍️ 직접 모드 탭 → 한국어 + 영어 써 보고 AI 교정 (주소 ?mode=direct)', /mode=direct/.test(page.url()) && (await page.getByTestId('mine-check').count()) === 1 && (await page.getByTestId('practice').count()) === 0);
  const KO = '어제 너무 피곤해서 눕자마자 잠들었어.';
  const EN = 'i was so tired that i drifted off right away.';
  await page.getByTestId('mine-ko').fill(KO);
  await page.getByTestId('mine-en').fill(EN);
  const ai0 = aiCalls.length;
  await page.getByTestId('mine-check').tap();
  await page.getByTestId('mine-feedback').waitFor({ timeout: 40000 });
  check('✨ AI 교정 (누를 때만 AI 요청)', aiCalls.length > ai0 && /대문자/.test(await page.getByTestId('mine-feedback-ko').innerText()));
  const fixed = await page.getByTestId('mine-fix-en').inputValue();
  check('교정된 영어 + 내가 쓴 한국어 뜻이 저장 칸에 채워짐', fixed === 'I was so tired that i drifted off right away.' && (await page.getByTestId('mine-fix-ko').inputValue()) === KO, fixed);
  await page.screenshot({ path: `${SHOTS}/routine-01-mine-feedback.png` });
  await page.getByTestId('mine-save').tap();
  await waitFor(async () => (await page.getByTestId('mine-save').getAttribute('data-state')) === 'saved');
  let mine = await activeChunks(page);
  check('💾 원클릭 → 내 문장(내 청크 리스트)에 영어+뜻 저장', mine.some((c) => c.en === fixed && c.ko === KO) && (await page.getByTestId('mine-save').getAttribute('data-state')) === 'saved');
  await waitFor(async () => (await page.getByTestId('mine-saved-item').count()) === 2);
  check('‘오늘 저장한 내 문장’ 목록에 바로 보임 (연습 모드 1 + 직접 모드 1)', (await page.getByTestId('mine-saved-item').count()) === 2);

  // 더 물어보기 → 답의 표현도 + 내 문장
  await page.getByTestId('mine-ask-toggle').tap();
  await page.getByTestId('ask-panel').waitFor();
  check('💬 AI에게 더 물어보기: 저장할 내 문장으로 질문', (await page.getByTestId('ask-sentence').innerText()).includes(fixed));
  await page.getByTestId('ask-input').fill('원어민도 이렇게 말해요?');
  await page.getByTestId('ask-send').tap();
  await page.getByTestId('ask-alternatives').waitFor({ timeout: 40000 });
  const altSave = page.getByTestId('ask-alt-save');
  check('답에 나온 표현마다 ‘+ 내 문장’ 버튼', (await altSave.count()) >= 1);
  await altSave.first().tap();
  await waitFor(async () => (await altSave.first().getAttribute('data-state')) === 'saved');
  mine = await activeChunks(page);
  check('AI 답의 표현도 원클릭 저장 (여러 개 가능)', mine.some((c) => c.en === 'I could go for a coffee.' && c.ko === '커피 한잔하고 싶다.'));
  await page.screenshot({ path: `${SHOTS}/routine-02-ask-save.png` });

  // 한 문장 더 · 중복 · 두 문장
  await page.getByTestId('mine-another').tap();
  check('✍️ 한 문장 더 → 입력칸 비움', (await page.getByTestId('mine-en').inputValue()) === '' && (await page.getByTestId('mine-feedback').count()) === 0);
  await page.getByTestId('mine-ko').fill('다른 뜻');
  await page.getByTestId('mine-en').fill('  I WAS so tired that I drifted off right away  ');
  await page.getByTestId('mine-save-raw').tap();
  await waitFor(async () => (await page.getByTestId('mine-save-raw').getAttribute('data-state')) === 'exists');
  check('같은 문장(대소문자·공백·끝 마침표 무시) → 저장 안 함 · 이미 있다고 알림', (await page.getByTestId('mine-save-raw').getAttribute('data-state')) === 'exists' && (await toastHas(page, /이미 내 문장에 있어요/)) && (await activeChunks(page)).length === mine.length);
  await page.getByTestId('mine-en').fill('No way. Tell me more.');
  await page.getByTestId('mine-save-raw').tap();
  check('두 문장 이상 → 저장 안 함 · 한 문장씩 나눠 달라고 알림 (1카드 = 1문장)', (await toastHas(page, /한 문장만/)) && (await activeChunks(page)).length === mine.length);
  await page.getByTestId('mine-ko').fill('');
  await page.getByTestId('mine-en').fill('Sounds good to me.');
  await page.getByTestId('mine-save-raw').tap();
  check('한국어 뜻이 없으면 저장 안 함 (복습 앞면이 필요)', (await toastHas(page, /한국어 뜻이 있어야/)) && (await activeChunks(page)).length === mine.length);

  // ── 2. 🗣 한글 보고 영어로 뱉기 ──
  await page.goto(`${BASE}/?step=recall`);
  await page.getByTestId('course-recall').waitFor();
  check('오늘 저장한 문장은 내일부터 — 오늘 꺼낼 문장 없음 안내', /내일부터/.test(await page.getByTestId('course-recall').innerText()) && (await page.getByTestId('course-recall-open').count()) === 0 && (await course(page)).mine === 'done');
  const box = await meta(page, 'myChunks');
  const y = new Date(Date.now() - DAY).toISOString();
  const SEED = [
    ['I could use a break.', '좀 쉬고 싶어.'],
    ["I've been meaning to call you.", '너한테 전화하려고 했었어.'],
    ['It depends on the day.', '그날그날 달라.'],
    ['I was running behind this morning.', '오늘 아침에 좀 늦었어.'],
    ["Let's call it a day.", '오늘은 여기까지 하자.'],
    ['That makes two of us.', '나도 그래.'],
    ['I drift off as soon as I hit the bed.', '침대에 눕자마자 곯아떨어져.'],
  ];
  SEED.forEach(([en, ko], i) => (box.items[`mc|seed${i}`] = { id: `mc|seed${i}`, en, ko, removedAt: null, createdAt: y, updatedAt: y }));
  await putMeta(page, 'myChunks', box);
  await page.reload();
  await page.getByTestId('course').waitFor();
  await waitFor(async () => (await course(page)).recall === 'todo');
  check('어제까지 저장한 내 문장 7개 → 3단계 할 일 · ‘오늘의 미션 5문장’', (await course(page)).recall === 'todo' && /5문장/.test(await page.getByTestId('course-recall-open').innerText()));
  const ai1 = aiCalls.length;
  await page.getByTestId('course-recall-open').tap();
  await page.getByTestId('recall-card').waitFor();
  check('한 판 = 5문장 (진행 칸 5개)', (await page.getByTestId('recall-progress').locator('li').count()) === 5);
  const answerOf = (ko) => SEED.find((x) => x[1] === ko)?.[0];
  const ko1 = await page.getByTestId('recall-ko').innerText();
  check('먼저 저장한 문장부터 · 한국어만 보임 (영어 없음)', ko1 === SEED[0][1] && (await page.getByTestId('recall-answer').count()) === 0);
  await page.getByTestId('recall-hint').tap();
  const h1 = await page.getByTestId('recall-hint-text').innerText();
  check('💡 힌트 1: 첫 글자만 남기고 빈칸', h1 === 'I c____ u__ a b____.' && (await page.getByTestId('recall-hint-text').getAttribute('data-level')) === '1', h1);
  await page.getByTestId('recall-hint').tap();
  const h2 = await page.getByTestId('recall-hint-text').innerText();
  check('💡 힌트 2: 앞 2단어 공개 · 힌트 버튼은 끝', h2 === 'I could ...' && (await page.getByTestId('recall-hint').count()) === 0, h2);
  await page.screenshot({ path: `${SHOTS}/routine-03-recall-hint.png` });
  await page.getByTestId('recall-reveal').tap();
  check('정답 보기 → 영어 + 두 버튼(바로 나왔어요 / 좀 헷갈렸어요)', (await page.getByTestId('recall-answer').innerText()) === SEED[0][0] && /바로 나왔어요/.test(await page.getByTestId('recall-fast').innerText()) && /좀 헷갈렸어요/.test(await page.getByTestId('recall-slow').innerText()));
  await page.screenshot({ path: `${SHOTS}/routine-04-recall-answer.png` });
  const seen = [];
  for (let i = 0; i < 5; i++) {
    if (i > 0) {
      await waitFor(async () => (await page.getByTestId('recall-ko').innerText()) !== seen[i - 1]);
      await page.getByTestId('recall-reveal').tap();
    }
    const ko = await page.getByTestId('recall-ko').innerText();
    seen.push(ko);
    await page.getByTestId(i === 4 ? 'recall-slow' : 'recall-fast').tap();
  }
  await page.getByTestId('recall-done').waitFor();
  check('🎉 오늘 5/5 완료! + 🔥 연속 N일째 공부 중!', (await page.getByTestId('recall-done-count').innerText()) === '오늘 5/5 완료!' && /🔥 연속 \d+일째 공부 중!/.test(await page.getByTestId('recall-streak').innerText()), await page.getByTestId('recall-streak').innerText());
  await page.screenshot({ path: `${SHOTS}/routine-05-recall-done.png` });
  const st = (await meta(page, 'speakStats')).items;
  const lvl = (k) => st[`rv|mc|seed${k}`];
  const days = (s) => Math.round((new Date(s.nextAt).getTime() - Date.now()) / DAY);
  const idxOf = (ko) => SEED.findIndex((x) => x[1] === ko);
  const fastOnes = seen.slice(0, 4).map(idxOf);
  const slowOne = idxOf(seen[4]);
  check('바로 나왔어요 → 다음 간격(1일) · 좀 헷갈렸어요 → 내일 다시 (기록은 rv| 키)', fastOnes.every((k) => lvl(k)?.level === 1 && days(lvl(k)) === 1) && lvl(slowOne)?.level === 0 && days(lvl(slowOne)) === 1, JSON.stringify(seen));
  check('한 판 더! (남은 2문장)', /한 판 더! \(2문장\)/.test(await page.getByTestId('recall-more').innerText()));
  await page.getByTestId('recall-more').tap();
  await page.getByTestId('recall-card').waitFor();
  check('두 번째 판 = 남은 2문장', (await page.getByTestId('recall-progress').locator('li').count()) === 2);
  for (let i = 0; i < 2; i++) {
    await page.getByTestId('recall-reveal').waitFor();
    const ko = await page.getByTestId('recall-ko').innerText();
    await page.getByTestId('recall-reveal').tap();
    await page.getByTestId('recall-fast').tap();
    if (i === 0) await waitFor(async () => (await page.getByTestId('recall-ko').count()) === 0 || (await page.getByTestId('recall-ko').innerText()) !== ko);
  }
  await page.getByTestId('recall-done').waitFor();
  check('다 하면 ‘오늘 꺼낼 문장은 다 했어요’ · 2판째', (await page.getByTestId('recall-all-done').count()) === 1 && (await page.getByTestId('recall-done-count').innerText()) === '오늘 2/2 완료!' && /2판째/.test(await page.getByTestId('recall-done').innerText()));
  check('복습하는 동안 AI 요청 0회', aiCalls.length === ai1);
  const logs = (await studyLogs(page)).filter((l) => l.activity === 'recall');
  check('학습 기록 (recall) 판마다 1번', logs.length === 2);
  await page.getByTestId('recall-home').tap();
  await page.getByTestId('course').waitFor();
  await waitFor(async () => (await course(page)).recall === 'done');
  check('홈: 3단계 ✓ 완료', (await course(page)).recall === 'done' && (await course(page)).mine === 'done');
  await page.goto(`${BASE}/recall`);
  await page.getByTestId('recall-empty').waitFor();
  check('다시 열면 오늘 꺼낼 문장 없음 · 다음 복습 날짜 안내', /다음 복습: \d{4}-\d{2}-\d{2}/.test(await page.getByTestId('recall-empty').innerText()));

  // 바로 말하기 기록과 섞이지 않음
  await page.goto(`${BASE}/speak`);
  await page.getByTestId('speak-intro').waitFor();
  check('바로 말하기에는 내 문장 복습 기록(rv|)이 섞이지 않음', !(await page.getByTestId('speak-intro').innerText()).includes('I could use a break'));

  // ── 3. 5단계 암기 화면 줄 옆 `+ 내 문장` (AI 0회) ──
  const ai3 = aiCalls.length;
  const dlgs = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const r = db.transaction('dialogues').objectStore('dialogues').getAll();
          r.onsuccess = () => (db.close(), resolve(r.result.map((d) => ({ id: d.id, title: d.title }))));
        };
      }),
  );
  const dinner = dlgs.find((d) => d.title === '저녁 메뉴 정하기');
  const forgot = dlgs.find((d) => d.title === '깜빡한 부탁');
  await page.goto(`${BASE}/dialogues/${encodeURIComponent(dinner.id)}/memorize`);
  await page.getByTestId('memorize-lines').waitFor();
  const lineLi = (i) => page.getByTestId('memorize-lines').locator(':scope > li').nth(i);
  await lineLi(0).getByTestId('line-save').first().waitFor();
  check('줄 옆 `+ 내 문장` 버튼 (한 문장 줄 = 1개 · 세 문장 줄 = 내 문장 1·2·3)', (await lineLi(0).getByTestId('line-save').count()) === 1 && (await lineLi(1).getByTestId('line-save').allInnerTexts()).join('|') === '+ 내 문장 1|+ 내 문장 2|+ 내 문장 3');
  const before3 = (await activeChunks(page)).length;
  await lineLi(0).getByTestId('line-save').tap();
  check('누르면 영어 문장 + 그 줄의 한국어 뜻이 내 문장에 저장', await waitFor(async () => (await activeChunks(page)).some((c) => /^Do you want to grab a bite/i.test(c.en) && c.ko === '이따 간단히 뭐 좀 먹을래?')));
  check('저장 후 `✓ 저장됨` (다시 누를 수 없음)', await waitFor(async () => (await lineLi(0).getByTestId('line-save').getAttribute('data-state')) === 'saved' && (await lineLi(0).locator('button[data-testid="line-save"]').count()) === 0));
  await lineLi(1).getByTestId('line-save').nth(1).tap();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/routine-06-memorize-save.png` });
  check('여러 문장 줄: 문장 2만 · 뜻도 그 문장 것만 (1카드 = 1문장)', await waitFor(async () => (await activeChunks(page)).some((c) => c.en === "I'm down for whatever." && c.ko === '난 뭐든 좋아.')));
  check('저장한 문장만 ✓ · 나머지는 그대로', await waitFor(async () => (await lineLi(1).getByTestId('line-save').evaluateAll((els) => els.map((e) => e.dataset.state))).join() === 'idle,saved,idle'));
  check('두 번 저장해도 내 문장은 2개만 늘어남', (await activeChunks(page)).length === before3 + 2);
  // 북마크에 있는 줄도 내 문장으로 담을 수 있음 (복습은 내 문장에서만)
  await page.reload();
  await page.getByTestId('memorize-lines').waitFor();
  await waitFor(async () => (await lineLi(0).getByTestId('line-save').getAttribute('data-state')) === 'saved');
  check('다시 열어도 ✓ 저장됨 유지 (내 문장 목록 기준)', (await lineLi(0).getByTestId('line-save').getAttribute('data-state')) === 'saved' && (await lineLi(1).getByTestId('line-save').nth(1).getAttribute('data-state')) === 'saved');
  // 뜻을 문장별로 못 나누는 줄 → 빠른 추가 창(채워진 채)에서 뜻 다듬기
  //   (테스트 준비: '깜빡한 부탁' 마지막 줄 해석을 한 문장으로 바꿔 영 2문장 · 한 1문장으로)
  await page.evaluate(
    (id) =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction('dialogues', 'readwrite');
          const os = tx.objectStore('dialogues');
          const r = os.get(id);
          r.onsuccess = () => {
            const d = r.result;
            d.lines[3].korean = '당연하지, 지금 바로 알림 맞춰 둘게';
            os.put(d);
          };
          tx.oncomplete = () => (db.close(), resolve(true));
        };
      }),
    forgot.id,
  );
  await page.goto(`${BASE}/dialogues/${encodeURIComponent(forgot.id)}/memorize`);
  await page.getByTestId('memorize-lines').waitFor();
  await lineLi(3).getByTestId('line-save').first().waitFor();
  check('영 2문장 · 한 1문장 줄은 `뜻 다듬기` 상태 (짝 모름)', (await lineLi(3).getByTestId('line-save').evaluateAll((els) => els.map((e) => e.dataset.state))).join() === 'needs-ko,needs-ko');
  check('영·한 문장 수가 같은 줄은 문장별 뜻 그대로 (Oh no. It completely slipped my mind. ↔ 아 이런, 완전히 깜빡했어.)', (await lineLi(1).getByTestId('line-save').evaluateAll((els) => els.map((e) => e.dataset.state))).join() === 'idle,idle');
  await lineLi(3).getByTestId('line-save').nth(1).tap();
  await page.getByTestId('quick-add-dialog').waitFor();
  check('빠른 추가 창이 그 문장 + 줄 해석으로 채워져 열림', (await page.getByTestId('quick-add-en').inputValue()) === "I'll set a reminder right now." && (await page.getByTestId('quick-add-ko').inputValue()) === '당연하지, 지금 바로 알림 맞춰 둘게');
  await page.getByTestId('quick-add-ko').fill('지금 바로 알림 맞춰 둘게.');
  await page.getByTestId('quick-add-save').tap();
  await page.getByTestId('quick-add-dialog').waitFor({ state: 'detached' });
  check('뜻을 다듬어 저장 → 내 문장 · 줄에 ✓', (await activeChunks(page)).some((c) => c.en === "I'll set a reminder right now." && c.ko === '지금 바로 알림 맞춰 둘게.') && (await waitFor(async () => (await lineLi(3).getByTestId('line-save').nth(1).getAttribute('data-state')) === 'saved')));
  check('줄 담기 AI 요청 0회', aiCalls.length === ai3);
  // 내일이 되면 홈 3단계 복습에 섞여 나옴 (저장 시각을 하루 앞으로)
  const box3 = await meta(page, 'myChunks');
  for (const c of Object.values(box3.items)) if (["I'll set a reminder right now.", "I'm down for whatever."].includes(c.en) || /^Do you want to grab a bite/i.test(c.en)) c.createdAt = c.updatedAt = new Date(Date.now() - DAY).toISOString();
  await putMeta(page, 'myChunks', box3);
  await page.goto(`${BASE}/recall`);
  await page.getByTestId('recall-card').waitFor();
  const kos3 = [];
  for (let i = 0; i < 5 && (await page.getByTestId('recall-card').count()); i++) {
    kos3.push(await page.getByTestId('recall-ko').innerText());
    await page.getByTestId('recall-reveal').tap();
    await page.getByTestId('recall-fast').tap();
    await page.waitForTimeout(150);
  }
  check('다음 날: 담은 문장 3개가 3단계 복습 한 판에 그대로 나옴', ['이따 간단히 뭐 좀 먹을래?', '난 뭐든 좋아.', '지금 바로 알림 맞춰 둘게.'].every((k) => kos3.includes(k)), kos3.join(' | '));
  const ids3 = Object.values(box3.items).filter((c) => ["I'll set a reminder right now.", "I'm down for whatever."].includes(c.en) || /^Do you want to grab a bite/i.test(c.en)).map((c) => c.id);
  check('바로 나왔어요 → 담은 문장도 다음 복습 간격(레벨 1 · 3일 뒤)', await waitFor(async () => {
    const st3 = (await meta(page, 'speakStats'))?.items ?? {};
    return ids3.length === 3 && ids3.every((id) => st3[`rv|${id}`]?.level === 1);
  }));

  // ── 4. ＋ 빠른 기록 (어느 화면에서나) ──
  const aiQ = aiCalls.length;
  await page.goto(`${BASE}/dialogues`);
  await page.getByTestId('quick-add').tap();
  await page.getByTestId('memo-tab').waitFor();
  check('상단 ＋ 빠른 기록 → ‘🤔 영어로 뭐라 하지?’ 탭', (await page.getByTestId('quick-tab-memo').getAttribute('aria-selected')) === 'true');
  for (const k of ['오늘은 여기까지 하자', '나 완전 녹초야', '그거 진짜 기대돼']) {
    await page.getByTestId('memo-input').fill(k);
    await page.getByTestId('memo-input').press('Enter');
  }
  await waitFor(async () => (await page.getByTestId('memo-item').count()) === 3);
  await page.getByTestId('memo-input').fill('오늘은 여기까지 하자!');
  await page.getByTestId('memo-add').tap();
  check('한국어 메모 3개가 차곡차곡 (최신이 위) · 같은 말은 안 쌓임 · AI 0회', (await page.getByTestId('memo-ko').allInnerTexts()).join('|') === '그거 진짜 기대돼|나 완전 녹초야|오늘은 여기까지 하자' && /이미 모아 둔 말/.test(await page.getByTestId('memo-msg').innerText()) && aiCalls.length === aiQ);
  await page.getByTestId('quick-add-close').tap();
  await page.reload();
  await page.getByTestId('quick-add-badge').waitFor();
  check('닫았다 다시 열어도 메모 유지 · 버튼에 바꿀 메모 수(3)', (await page.getByTestId('quick-add-badge').innerText()) === '3');
  await page.getByTestId('quick-add').tap();
  await page.getByTestId('memo-translate').tap();
  await waitFor(async () => (await page.getByTestId('memo-en').count()) === 3, 200);
  const enOf = async (i) => page.getByTestId('memo-item').nth(i).getByTestId('memo-en').inputValue();
  check('✨ 한 번에 영어로 바꾸기 → AI 1회 · 메모마다 영어', aiCalls.length === aiQ + 1 && (await enOf(1)) === "I'm totally wiped out." && (await enOf(2)) === "Let's call it a day.");
  await page.screenshot({ path: `${SHOTS}/routine-07-quick-memo.png` });
  await page.getByTestId('memo-item').nth(1).getByTestId('memo-save').tap();
  check('+ 내 문장 → 영어 + 내 한국어 메모가 내 문장으로', await waitFor(async () => (await activeChunks(page)).some((c) => c.en === "I'm totally wiped out." && c.ko === '나 완전 녹초야') && (await page.getByTestId('memo-item').nth(1).getAttribute('data-state')) === 'saved'));
  await page.getByTestId('memo-item').nth(0).getByTestId('memo-en').fill("I'm so looking forward to it.");
  await page.getByTestId('memo-item').nth(0).getByTestId('memo-save').tap();
  check('영어를 고쳐서 저장', await waitFor(async () => (await activeChunks(page)).some((c) => c.en === "I'm so looking forward to it." && c.ko === '그거 진짜 기대돼')));
  await page.getByTestId('memo-item').nth(2).getByTestId('memo-save').tap();
  check('이미 내 문장에 있는 표현(Let’s call it a day.) → 저장 안 함', await waitFor(async () => (await page.getByTestId('memo-item').nth(2).getByTestId('memo-save').getAttribute('data-state')) === 'exists'));
  await page.getByTestId('memo-clear-saved').tap();
  check('저장한 메모 정리 → 목록에서 빠짐 (저장 안 한 1개 남음)', await waitFor(async () => (await page.getByTestId('memo-item').count()) === 1));
  await page.getByTestId('quick-tab-direct').tap();
  await page.getByTestId('quick-add-en').fill('That rings a bell.');
  await page.getByTestId('quick-add-save').tap();
  check('✏️ 직접 입력: 한국어 뜻 필수', /한국어 뜻을 적어/.test(await page.getByTestId('quick-add-msg').innerText()));
  await page.getByTestId('quick-add-ko').fill('어디서 들어 본 것 같아.');
  await page.getByTestId('quick-add-save').tap();
  await page.getByTestId('quick-add-dialog').waitFor({ state: 'detached' });
  check('✏️ 직접 입력 → 바로 내 문장 저장', (await activeChunks(page)).some((c) => c.en === 'That rings a bell.' && c.ko === '어디서 들어 본 것 같아.'));
  check('빠른 기록에서 AI 요청은 ✨ 바꾸기 1회뿐', aiCalls.length === aiQ + 1);
  // 넓은 화면: 사이드바에도 ＋ 빠른 기록
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.getByTestId('quick-add-side').waitFor();
  check('넓은 화면(아이패드 가로)에서는 사이드바 위에 ＋ 빠른 기록', await page.getByTestId('quick-add-side').isVisible());
  await page.screenshot({ path: `${SHOTS}/routine-08-quick-side.png` });
  await page.setViewportSize({ width: 810, height: 1080 });

  // 더 해보기 › 추가 훈련 → 복습 탭에서 펼쳐짐
  await page.goto(`${BASE}/`);
  await page.getByTestId('course-more-toggle').tap();
  await page.getByTestId('course-extra-training').tap();
  await page.getByTestId('extra-training').waitFor();
  await waitFor(async () => page.getByTestId('extra-training').evaluate((el) => el.open));
  check('➕ 더 해보기 › 🎯 추가 훈련 → 복습 탭의 추가 훈련이 펼쳐진 채로', await page.getByTestId('extra-training').evaluate((el) => el.open));
  await ctx.close();
} catch (e) {
  check('예외 없이 끝남', false, String(e?.stack ?? e));
} finally {
  await browser.close();
  server.kill();
}
check('콘솔·페이지 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 통과`);
process.exit(failed.length ? 1 : 0);
