/**
 * 표현 모음 → 대화문 + 다른 상황 대화문 완성 E2E (아이패드 화면) — 가짜 Gemini, 외부 호출 없음
 * 자료 생성 → 표현 모음 붙여 넣기(사용자 실제 표현) → 대화문 저장 → 5단계 암기 빈칸 → 드래그 북마크 → 복습 탭
 * 사용법: npm run build && node scripts/e2e-notes.mjs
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
const PORT = 4234;
const BASE = `http://localhost:${PORT}`;

function startServer() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], {
    stdio: 'pipe',
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ACCESS_CODE')), YOUTUBE_API_KEY: '', YOUTUBE_API_MOCK: '1', AI_GEMINI_MOCK: '1', GEMINI_API_KEY: '', YOUTUBE_QUOTA_FILE: join(tmpdir(), `mes-e2e-notes-quota-${process.pid}.json`) },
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

const NOTES = `[어제 배운 핵심 영어 표현 모음]

1. 퇴근하고 / 일정 관련
- after work (퇴근하고)
- go to Pilates to work out (운동하러 필라테스 가다)
- I'm going to Pilates after work. (퇴근하고 필라테스 갈 거야.)
- book a class on the app earlier (아까 어플에서 수업 예약해 두다)

2. 원어민 스토리텔링 핵심 4단계 Chunk (계획 → 직감 → 판단 → 결과)
- I was originally going to ~ / I was planning to ~ (원래는 ~하려고 했는데)
- take a rest / just chill (쉬다 / 그냥 편하게 쉬다)
- I felt like ~ (왠지 ~할 것 같아서 / ~인 것 같아서)
- get lazy (늘어지다 / 게을러지다)
- end up ~ing (결국 ~하게 되다)
- end up being a couch potato (결국 소파에 누워 뒹굴거리게 되다)
- I figured ~ (생각해 보니 ~할 것 같아서)
- skip workouts on weekends (주말에 운동을 거르다)
- a change of scenery (분위기 전환)

3. 실전 응용 문장
- I was planning to just chill today, but I knew I'd end up being a couch potato at home.
- I figured going today would be good, so I booked a class on the app earlier.
- I was planning to study at home, but I felt like I'd get too distracted in my room. I figured a change of scenery would help me focus, so I ended up going to a cafe.`;

const listDialogues = (page) =>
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

  // ── 2. 표현 모음 → 대화문 ──
  await page.goto(`${BASE}/extraction`);
  await page.getByTestId('notes-cta').waitFor();
  check('자료 생성 화면에 ‘표현 모음으로 대화문 만들기’', (await page.getByTestId('notes-cta').innerText()).includes('표현 모음으로 대화문 만들기'));
  await page.getByTestId('notes-cta-open').click();
  await page.getByTestId('notes-page').waitFor();
  check('처음에는 만들기 버튼 꺼짐 (빈 입력)', await page.getByTestId('notes-make').isDisabled());
  check('AI 1회 · 가벼운 AI 하루 몫 안내', (await page.getByTestId('notes-usage').innerText()).includes('AI 요청 1회'));
  check('입력칸 맞춤법 검사 꺼짐', (await page.getByTestId('notes-input').evaluate((el) => el.spellcheck)) === false);
  await page.getByTestId('notes-input').fill(NOTES);
  await page.getByTestId('notes-lines-12').click();
  await page.getByTestId('notes-make').click();
  await page.getByTestId('notes-result').waitFor({ timeout: 20000 });
  const chunkText = await page.getByTestId('notes-chunks').innerText();
  const chunkCount = await page.getByTestId('notes-chunks').locator('li').count();
  check('AI가 고른 핵심 표현이 보임 (사용자 메모의 표현)', chunkCount >= 3 && chunkText.includes('after work') && chunkText.includes('book a class'), `${chunkCount}개`);
  const lineCount = await page.getByTestId('notes-lines').locator('li').count();
  check('A/B 대화 + 한국어 번역', lineCount >= 4 && (await page.getByTestId('notes-lines').innerText()).includes('퇴근하고'), `${lineCount}줄`);
  await page.screenshot({ path: `${SHOTS}/notes-01-result.png` });
  const ds = await listDialogues(page);
  const d = ds.find((x) => x.origin === 'notes');
  check('기존 대화문과 같은 형식으로 저장 (통합 대화문 · 빈칸 자료 · Chunk 표시)', !!d && d.kind === 'combined' && !!d.blankPlan && d.chunkUsages.length === chunkCount && d.lines.some((l) => l.segments.some((s) => s.kind === 'key')) && d.sourceNotes.includes('a change of scenery'));
  const req = aiTasks.filter((t) => t === 'notesdlg').length;
  check('AI 요청 1회 (notesdlg)', req === 1, aiTasks.join(','));

  // 외우기 목록 · 대화문 보기
  await page.goto(`${BASE}/dialogues`);
  await page.getByRole('tab', { name: /여러 Day 조합/ }).click();
  check('외우기 › 조합 탭에 ‘표현 모음’ 배지와 함께 보임', (await page.getByText(d.title).count()) > 0 && (await page.getByText('표현 모음', { exact: true }).count()) > 0);
  await page.goto(`${BASE}/dialogues/${d.id}`);
  await page.getByTestId('core-mark').first().waitFor();
  check('대화문 보기: ★ 핵심 Chunk 노란 표시', (await page.getByTestId('core-mark').count()) >= chunkCount);
  check('사용한 Chunk 카드: ‘표현 모음에서 고름’', (await page.getByTestId('chunk-usages').innerText()).includes('표현 모음에서 고름'));

  // 5단계 암기
  await page.goto(`${BASE}/dialogues/${d.id}/memorize`);
  await page.getByTestId('memorize-page').waitFor();
  await page.getByTestId('step-2').tap();
  const blanks2 = await page.getByTestId('blank').count();
  const coreWords = d.chunkUsages.reduce((n, u) => n + u.usedAs.split(/\s+/).length * d.lines.filter((l) => l.segments.some((s) => s.learningItemId === u.learningItemId)).length, 0);
  check('2단계: 핵심 Chunk 단어가 빈칸', blanks2 > 0 && blanks2 <= coreWords + 2, `빈칸 ${blanks2} · Chunk 단어 ${coreWords}`);
  await page.getByTestId('reveal-all').tap();
  await page.getByTestId('markable-word').first().tap();
  await page.getByTestId('marked-summary').waitFor();
  check('틀림 표시(✗) → 보관함에 Chunk 단위로', (await page.getByTestId('marked-word').count()) >= 1);
  // 드래그 북마크 (길게 눌러 선택과 같은 결과)
  const lineSel = '[data-testid="memorize-line"]';
  await page.evaluate((sel) => {
    const el = document.querySelectorAll(sel)[2];
    const r = document.createRange();
    r.selectNodeContents(el);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }, lineSel);
  await page.getByTestId('bookmark-bar').waitFor({ timeout: 3000 });
  await page.getByTestId('bookmark-save').tap();
  await page.waitForTimeout(500);
  check('드래그 → 📌 북마크 저장', (await page.getByTestId('bookmark-bar').count()) === 0);
  await page.screenshot({ path: `${SHOTS}/notes-02-memorize.png` });

  // 복습 탭: 북마크·틀린 문장이 핵심 표현과 함께
  await page.goto(`${BASE}/review`);
  await page.getByTestId('ri-card').first().waitFor();
  const cores = await page.getByTestId('ri-core').allInnerTexts();
  check('복습 보관함: 새 대화문 문장 2개 · 핵심 표현 표시', (await page.getByTestId('ri-card').count()) === 2 && cores.length === 2, cores.join(' | '));
  check('복습 게임 시작 가능', !(await page.getByTestId('review-game-start').isDisabled().catch(() => false)));

  // ── 3. 다른 상황 대화문 완성 ──
  const card = page.getByTestId('ri-card').first();
  const core0 = await card.getByTestId('ri-core').innerText();
  await card.getByTestId('ri-extra').tap();
  await card.getByTestId('ri-situ').tap();
  await page.getByTestId('situ-page').waitFor();
  check('복습 카드 → 다른 상황 대화문 화면 · 연습할 표현 표시', (await page.getByTestId('situ-chunk').innerText()) === core0, core0);
  await page.getByTestId('situ-make').tap();
  await page.getByTestId('situ-dialogue').waitFor({ timeout: 15000 });
  const hint = await page.getByTestId('situ-hint').innerText();
  const others = (await page.getByTestId('situ-line').allInnerTexts()).join(' ');
  check('새 상황 A/B 대화 · 빈 줄은 한국어 힌트만 (모범 답 숨김)', (await page.getByTestId('situ-line').count()) >= 3 && hint.includes('💬') && !/[A-Za-z]{3,}/.test(hint.split('\n')[0]) && (await page.getByTestId('situ-model').count()) === 0, hint.split('\n')[0]);
  check('새 상황 설명 (처음 문장과 다른 상황)', (await page.getByTestId('situ-situation').innerText()).includes('이삿날'));
  check('다른 줄에는 연습할 표현이 없음', !others.toLowerCase().includes(core0.toLowerCase().split(' ')[0] + ' ' + (core0.toLowerCase().split(' ')[1] ?? '')));
  check('답 입력칸 맞춤법 검사 꺼짐', (await page.getByTestId('situ-input').evaluate((el) => el.spellcheck)) === false);
  await page.screenshot({ path: `${SHOTS}/situ-01-blank.png` });
  const ans = `${core0.toLowerCase().replace(/\s*~.*$/, '')} this weekend was busy`;
  await page.getByTestId('situ-input').fill(ans);
  await page.getByTestId('situ-check').tap();
  await page.getByTestId('situ-result').waitFor({ timeout: 15000 });
  const res = page.getByTestId('situ-result');
  check('빨간 펜: 틀린 곳 긋고 고친 글자 (AI 첨삭)', (await res.getAttribute('data-ai')) === '1' && (await page.getByTestId('pen-wrong').count()) >= 1 && (await page.getByTestId('pen-fix').count()) >= 1, await page.getByTestId('situ-pen').innerText());
  check('고친 이유 · 표현 사용 · 더 자연스러운 표현 · 모범 답 공개', (await page.getByTestId('situ-fixes').innerText()).includes('대문자') && (await res.innerText()).includes('✓ 표현을 썼어요') && (await page.getByTestId('situ-better').count()) === 1 && (await page.getByTestId('situ-model').count()) === 1);
  check('복습 기록 반영 안내', (await res.innerText()).includes('복습 기록에 반영했어요'));
  await page.screenshot({ path: `${SHOTS}/situ-02-redpen.png` });
  check('AI 요청: 새 상황 1 · 첨삭 1 (가벼운 모델)', aiTasks.filter((t) => t === 'situdlg').length === 1 && aiTasks.filter((t) => t === 'situcheck').length === 1, aiTasks.join(','));

  // 다른 상황 하나 더 → 전에 한 상황을 피하라고 알려 줌 (가짜 Gemini는 '상황 2')
  await page.getByTestId('situ-next').tap();
  await page.waitForFunction(() => document.querySelector('[data-testid="situ-situation"]')?.textContent?.includes('상황 2'), null, { timeout: 15000 });
  check('다른 상황 하나 더: 지난 상황을 피해서 새 대화 · 빈 줄 다시 비움', (await page.getByTestId('situ-hint').count()) === 1 && (await page.getByTestId('situ-result').count()) === 0);
  check('지난 연습 기록 1개', (await page.getByTestId('situ-history').innerText()).includes('지난 연습 1개'));

  // AI 첨삭을 못 받으면: 앱이 표현 사용만 확인 + 모범 답 (복습 기록 없음)
  await page.getByTestId('situ-input').fill(`[한도] ${ans}`);
  await page.getByTestId('situ-check').tap();
  await page.getByTestId('situ-result').waitFor({ timeout: 15000 });
  check('AI 한도: 앱 확인 + 모범 답 · 안내', (await page.getByTestId('situ-result').getAttribute('data-ai')) === '0' && (await page.getByTestId('situ-error').innerText()).includes('AI 첨삭을 받지 못했어요') && (await page.getByTestId('situ-result').innerText()).includes('복습 기록은 남기지 않았어요'));
  await page.screenshot({ path: `${SHOTS}/situ-03-fallback.png` });
  await page.reload();
  await page.getByTestId('situ-page').waitFor();
  await page.getByTestId('situ-history').click();
  check('새로고침해도 연습 기록 그대로', (await page.getByTestId('situ-history').innerText()).includes('지난 연습 2개'));

  // 한도 초과면 만들지 않음 (앱이 지어낸 대화문으로 대신하지 않음)
  await page.goto(`${BASE}/extraction/notes`);
  await page.getByTestId('notes-input').fill('- [한도] test expression (테스트)\n- another one (또 하나)');
  await page.getByTestId('notes-make').click();
  await page.getByTestId('notes-error').waitFor({ timeout: 15000 });
  check('AI 한도면 오류 안내 · 대화문 안 만듦', (await page.getByTestId('notes-error').innerText()).includes('만들지 못했어요') && (await listDialogues(page)).filter((x) => x.origin === 'notes').length === 1);
  check('만든 대화문 목록 1개', (await page.getByTestId('notes-history').innerText()).includes('1개'));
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
