/**
 * 학습 마무리: 청크 변형 & 연결고리 대화 훈련 E2E (아이패드 화면) — 가짜 Gemini, 외부 호출 없음
 * 표현 모음 → 대화문 → 5단계 완료 → 🎯 마무리 훈련(AI 미션 세트 1회 · 채점 1회 · 도장)
 * → 복습 보관함 카드에서 열기 → AI 바쁨(503)·한도(429)일 때 앱 기본 미션·앱 확인
 * 사용법: npm run build && node scripts/e2e-drill.mjs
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
const PORT = 4235;
const BASE = `http://localhost:${PORT}`;

function startServer() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], {
    stdio: 'pipe',
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ACCESS_CODE')), YOUTUBE_API_KEY: '', YOUTUBE_API_MOCK: '1', AI_GEMINI_MOCK: '1', GEMINI_API_KEY: '', YOUTUBE_QUOTA_FILE: join(tmpdir(), `mes-e2e-drill-quota-${process.pid}.json`) },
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

const NOTES = `- after work (퇴근하고)
- go to Pilates to work out (운동하러 필라테스 가다)
- book a class on the app earlier (아까 어플에서 수업 예약해 두다)
- I was planning to ~ (원래는 ~하려고 했는데)
- get lazy (늘어지다)
- end up ~ing (결국 ~하게 되다)
- skip workouts on weekends (주말에 운동을 거르다)
- a change of scenery (분위기 전환)`;

/** 미션 카드를 읽고 미션대로 답 만들기 */
async function answerFor(page) {
  const m = page.getByTestId('drill-mission').last();
  const chunk = (await m.locator('.en').innerText()).trim();
  const tags = (await m.getByTestId('drill-tag').allInnerTexts()).join(' ');
  const ask = (await m.innerText()).includes('내가 질문하기');
  const c = chunk.replace(/\s*~\S*/g, '').replace(/\s*\/.*$/, '').trim();
  const lc = c.charAt(0).toLowerCase() + c.slice(1);
  const conn = /although/.test(tags) ? 'even though' : /before/.test(tags) ? 'after' : (tags.match(/\b(if|when|because)\b/) ?? [])[1];
  if (conn) {
    if (tags.includes('의문문')) return { chunk, kind: 'connect', text: `Do you want to ${lc} ${conn} we finish work?` };
    if (tags.includes('부정문')) return { chunk, kind: 'connect', text: `I'm going to ${lc} ${conn} I don't work out on weekends.` };
    return { chunk, kind: 'connect', text: `I'm going to ${lc} ${conn} I have time.` };
  }
  const fut = tags.includes('미래');
  const modal = tags.includes('조동사');
  if (ask) {
    const aux = fut ? 'will you' : modal ? 'can you' : tags.includes('과거') ? 'did you' : 'do you';
    return { chunk, kind: 'ask', text: tags.includes('육하원칙') ? `When ${aux} ${lc}?` : `${aux.charAt(0).toUpperCase() + aux.slice(1)} ${lc}?` };
  }
  const neg = tags.includes('부정문');
  const aux = fut ? (neg ? "won't" : 'will') : modal ? (neg ? "can't" : 'can') : tags.includes('과거') ? (neg ? "didn't" : '') : neg ? "don't" : '';
  return { chunk, kind: 'answer', text: `I ${aux ? `${aux} ` : ''}${lc} today.`.replace(/\s+/g, ' ') };
}

/** 4턴 모두 답하기 (prefix는 첫 답 앞에) */
async function answerAll(page, prefix = '', useEnter = false) {
  const live = [];
  for (let i = 0; i < 4; i++) {
    const a = await answerFor(page);
    await page.getByTestId('drill-input').fill(`${i === 0 ? prefix : ''}${a.text}`);
    await page.getByTestId('drill-live').waitFor();
    live.push({ ...a, chunkOk: (await page.getByTestId('live-chunk').getAttribute('data-ok')) === '1', connOk: a.kind === 'connect' ? (await page.getByTestId('live-connector').getAttribute('data-ok')) === '1' : null });
    if (useEnter && i === 1) await page.getByTestId('drill-input').press('Enter');
    else await page.getByTestId('drill-send').tap();
    await page.waitForFunction((n) => document.querySelectorAll('[data-testid="drill-answer"]').length === n, i + 1);
  }
  return live;
}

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

  // 준비: 표현 모음 → 대화문
  await page.goto(`${BASE}/extraction/notes`);
  await page.getByTestId('notes-input').fill(NOTES);
  await page.getByTestId('notes-make').click();
  await page.getByTestId('notes-result').waitFor({ timeout: 20000 });
  await page.getByTestId('notes-memorize').click();
  await page.getByTestId('memorize-page').waitFor();
  const dialogueUrl = page.url();

  check('5단계를 마치기 전에는 추가 훈련 줄 없음', (await page.getByTestId('finish-practice').count()) === 0);
  // 2단계에서 틀린 표현 하나 표시 (보관함 카드도 생김)
  await page.getByTestId('step-2').tap();
  await page.getByTestId('reveal-all').tap();
  await page.getByTestId('markable-word').first().tap();
  await page.getByTestId('marked-summary').waitFor();
  const wrongLabel = (await page.getByTestId('marked-summary').innerText()).split('\n')[1] ?? '';
  // 2→5단계 '다 맞혔어요'
  for (let s = 2; s <= 5; s++) {
    await page.getByTestId('rate-easy').tap();
    await page.waitForTimeout(250);
  }
  await page.getByTestId('finish-more-toggle').waitFor({ timeout: 5000 });
  check('추가 훈련은 ‘더 보기 ▾’ 안에 접혀 있음 (다음 단계가 헷갈리지 않게)', !(await page.getByTestId('finish-practice').isVisible()) && (await page.getByTestId('finish-more-toggle').innerText()).includes('더 보기'));
  await page.getByTestId('finish-more-toggle').tap();
  await page.getByTestId('finish-practice').waitFor({ timeout: 5000 });
  check('더 보기 → 작은 ‘➕ 추가 훈련’ 줄: 🎯 실전 변형 · ✍️ 실전 영작', (await page.getByTestId('finish-practice').innerText()).includes('추가 훈련') && (await page.getByTestId('drill-open').innerText()).includes('실전 변형') && (await page.getByTestId('start-practice').innerText()).includes('실전 영작') && (await page.getByTestId('drill-done-badge').count()) === 0);
  await page.screenshot({ path: `${SHOTS}/drill-01-cta.png` });

  // ── 훈련 (AI) ──
  await page.getByTestId('drill-open').tap();
  await page.getByTestId('drill-page').waitFor();
  await page.getByTestId('drill-chunk-option').first().waitFor();
  const opts = page.getByTestId('drill-chunk-option');
  const pressed = async () => (await opts.evaluateAll((els) => els.filter((e) => e.getAttribute('aria-pressed') === 'true').map((e) => e.textContent.replace('✓ ', ''))));
  const pre = await pressed();
  check('오늘 대화문의 핵심 표현 후보 · 2개 미리 골라 둠 · 틀린 표현이 먼저', (await opts.count()) >= 3 && pre.length === 2 && wrongLabel.toLowerCase().includes(pre[0].toLowerCase().split(' ')[0]), `${pre.join(' | ')} · 틀린 표현 ${wrongLabel}`);
  await opts.nth(2).tap();
  const p2 = await pressed();
  check('최대 2개까지만 고름 (새로 고르면 오래된 것이 빠짐)', p2.length === 2 && !p2.includes(pre[0]), p2.join(' | '));
  await opts.nth(2).tap(); // 되돌리기 → 1개
  await opts.nth(0).tap(); // 다시 2개
  const chosen = await pressed();
  check('AI 요청 2회(시작 1 · 채점 1) · 가벼운 AI 하루 몫 안내', (await page.getByTestId('drill-usage').innerText()).includes('시작할 때 1회 + 채점할 때 1회'));
  await page.getByTestId('drill-start').tap();
  await page.getByTestId('drill-chat').waitFor({ timeout: 15000 });
  check('AI 미션 세트로 시작 (주제 · 친구 말 · 미션 태그 · 한국어 힌트)', (await page.getByTestId('drill-chat').getAttribute('data-ai')) === '1' && (await page.getByTestId('drill-topic').innerText()).includes('[가짜]') && (await page.getByTestId('drill-friend').count()) === 1 && (await page.getByTestId('drill-tag').count()) === 2 && (await page.getByTestId('drill-hint').innerText()).includes('💡'));
  check('Part 1 머리말', (await page.getByTestId('drill-part').first().innerText()).includes('PART 1'));
  check('고른 표현만 훈련', (await page.getByTestId('drill-chunks').innerText()).split('\n').filter((x) => x && !x.includes('핵심 표현')).every((x) => chosen.includes(x.trim())), chosen.join(' | '));
  check('답 입력칸 맞춤법 검사 꺼짐', (await page.getByTestId('drill-input').evaluate((el) => el.spellcheck)) === false);
  await page.screenshot({ path: `${SHOTS}/drill-02-turn1.png` });
  const live = await answerAll(page, '', true);
  check('입력하는 동안 앱이 표현 ✓ 바로 확인', live.every((x) => x.chunkOk), live.map((x) => `${x.kind}:${x.text}`).join(' / '));
  check('연결고리 턴: 연결고리 ✓ 바로 확인', live[3].kind === 'connect' && live[3].connOk === true, live[3].text);
  check('Part 2 머리말 · 미션 4개 · 질문하기 턴', (await page.getByTestId('drill-part').count()) === 2 && (await page.getByTestId('drill-mission').count()) === 4 && (await page.getByText('내가 질문하기').count()) === 1);
  check('답하는 동안 AI 요청 없음 (시작 1회만)', aiTasks.filter((t) => t === 'drillset').length === 1 && !aiTasks.includes('drillcheck'), aiTasks.join(','));
  await page.screenshot({ path: `${SHOTS}/drill-03-answered.png` });
  await page.getByTestId('drill-grade').tap();
  await page.getByTestId('drill-result').waitFor({ timeout: 15000 });
  const result = page.getByTestId('drill-result');
  check('한 번에 AI 채점 → ‘오늘의 학습 완료!’ 도장', (await result.getAttribute('data-ai')) === '1' && (await page.getByTestId('drill-stamp').innerText()).includes('오늘의 학습 완료!'));
  check('턴마다 표현 ✓ · 미션 ✓ · 원어민 표현 · 총평', (await page.getByTestId('drill-turn-result').count()) === 4 && (await page.locator('[data-testid="res-chunk"][data-ok="1"]').count()) === 4 && (await page.getByTestId('res-native').count()) === 4 && (await page.getByTestId('drill-summary').innerText()).includes('[가짜]'));
  check('점수 표시', (await page.getByTestId('drill-score').innerText()).includes('/4턴'), await page.getByTestId('drill-score').innerText());
  check('AI 요청: 미션 세트 1 · 채점 1', aiTasks.filter((t) => t === 'drillset').length === 1 && aiTasks.filter((t) => t === 'drillcheck').length === 1, aiTasks.join(','));
  await page.screenshot({ path: `${SHOTS}/drill-04-graded.png`, fullPage: true });

  await page.reload();
  await page.getByTestId('drill-stamp').waitFor({ timeout: 5000 });
  check('새로고침해도 오늘 훈련 결과·도장 그대로 (AI 다시 안 부름)', aiTasks.filter((t) => t.startsWith('drill')).length === 2);
  await page.goto(dialogueUrl);
  await page.getByTestId('finish-more-toggle').tap();
  await page.getByTestId('drill-done-badge').waitFor({ timeout: 5000 });
  check('암기 화면 추가 훈련 줄에 ‘실전 변형 오늘 완료’', (await page.getByTestId('drill-done-badge').innerText()).includes('오늘 완료'));

  // ── 복습 보관함 카드에서 ──
  await page.goto(`${BASE}/review`);
  await page.getByTestId('ri-card').first().waitFor();
  const card = page.getByTestId('ri-card').first();
  const core = await card.getByTestId('ri-core').innerText();
  await card.getByTestId('ri-extra').tap();
  await card.getByTestId('ri-drill').tap();
  await page.getByTestId('drill-page').waitFor();
  await page.getByTestId('drill-chunk-option').first().waitFor();
  check('복습 카드 🎯 실전 변형 → 그 문장의 핵심 표현으로', (await pressed()).includes(core), core);
  await page.getByTestId('drill-start').tap();
  await page.getByTestId('drill-chat').waitFor({ timeout: 15000 });
  await answerAll(page);
  await page.getByTestId('drill-grade').tap();
  await page.getByTestId('drill-result').waitFor({ timeout: 15000 });
  check('보관함 훈련: AI 채점 → 복습 기록에도 반영', (await page.getByTestId('drill-result').innerText()).includes('복습 기록에도 반영했어요'));
  await page.goto(`${BASE}/review`);
  await page.getByTestId('ri-card').first().waitFor();
  check('보관함 카드 복습 기록 생김', (await page.getByTestId('ri-card').first().innerText()).includes('다음 복습'));

  // ── AI가 바쁠 때(503): 앱 기본 미션으로 ──
  await page.goto(dialogueUrl);
  await page.getByTestId('finish-more-toggle').tap();
  await page.getByTestId('drill-open').tap();
  await page.getByTestId('drill-again').tap();
  await page.route('**/api/ai/extract', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}');
    if (body.task === 'drillset') return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ ok: false, state: 'failed', requestId: null, code: 'gemini_failed', message: 'AI가 지금 바빠요 (503)', consumed: false }) });
    return route.fallback();
  });
  await page.getByTestId('drill-start').tap();
  await page.getByTestId('drill-chat').waitFor({ timeout: 15000 });
  await page.unroute('**/api/ai/extract');
  check('AI 바쁨(503) → 앱 기본 미션 틀 · 힌트로 진행 · 안내', (await page.getByTestId('drill-chat').getAttribute('data-ai')) === '0' && (await page.getByTestId('drill-note').innerText()).includes('앱 기본 미션으로 진행해요') && (await page.getByText('앱 기본 미션', { exact: true }).count()) === 1 && (await page.getByTestId('drill-hint').innerText()).includes('넣어'));
  await page.screenshot({ path: `${SHOTS}/drill-05-local-missions.png` });
  // 채점도 한도(429) → 앱 확인 + 도장
  await answerAll(page, '[한도] ');
  await page.getByTestId('drill-grade').tap();
  await page.getByTestId('drill-result').waitFor({ timeout: 15000 });
  check('AI 한도(429) → 앱이 표현·연결고리 확인 + 도장', (await page.getByTestId('drill-result').getAttribute('data-ai')) === '0' && (await page.getByTestId('drill-note').innerText()).includes('AI 채점을 받지 못해') && (await page.getByTestId('drill-stamp').innerText()).includes('오늘의 학습 완료!') && (await page.locator('[data-testid="res-chunk"][data-ok="1"]').count()) === 4 && (await page.locator('[data-testid="res-connector"][data-ok="1"]').count()) === 1);
  check('AI 채점 다시 받기 버튼', (await page.getByTestId('drill-regrade').count()) === 1);
  await page.screenshot({ path: `${SHOTS}/drill-06-local-grade.png`, fullPage: true });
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
