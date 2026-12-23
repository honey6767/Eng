/**
 * 내 청크 🃏 한→영 뒤집어 보기 · ✏️ 수다 대화문 줄 직접 수정 E2E (아이패드 화면) — AI 요청 없는 기능 (대화문 준비에만 가짜 Gemini)
 * 사용법: npm run build && node scripts/e2e-edit.mjs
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
const PORT = 4237;
const BASE = `http://localhost:${PORT}`;

function startServer() {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], {
    stdio: 'pipe',
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ACCESS_CODE')), YOUTUBE_API_KEY: '', YOUTUBE_API_MOCK: '1', AI_GEMINI_MOCK: '1', GEMINI_API_KEY: '', YOUTUBE_QUOTA_FILE: join(tmpdir(), `mes-e2e-edit-quota-${process.pid}.json`) },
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
const getDialogue = (page, id) =>
  page.evaluate(
    (id) =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const r = db.transaction('dialogues').objectStore('dialogues').get(id);
          r.onsuccess = () => (db.close(), resolve(r.result));
        };
      }),
    id,
  );
const enOf = (l) => l.segments.map((s) => s.text).join(' ');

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

  // ── 1. 내 청크 리스트: 안내 문구 · 🃏 한→영 뒤집어 보기 ──
  await page.goto(`${BASE}/chat?mode=pool`);
  await page.getByTestId('pool-panel').waitFor();
  if ((await page.getByTestId('pool-add-en').count()) === 0) await page.getByTestId('pool-chunks-toggle').tap();
  check(
    '입력 안내: 핵심 뼈대로 (stay up late + ~ing / ~하느라 늦게까지 안 자다)',
    (await page.getByTestId('pool-add-en').getAttribute('placeholder')).includes('stay up late + ~ing') && (await page.getByTestId('pool-add-ko').getAttribute('placeholder')).includes('~하느라 늦게까지 안 자다') && (await page.getByTestId('pool-add-hint').innerText()).includes('핵심 뼈대'),
  );
  for (const [en, ko] of [
    ['stay up late + ~ing', '~하느라 늦게까지 안 자다'],
    ['call it a day', '오늘은 여기까지 하다'],
    ['grab a bite', ''],
  ]) {
    await page.getByTestId('pool-add-en').fill(en);
    await page.getByTestId('pool-add-ko').fill(ko);
    await page.getByTestId('pool-add').tap();
    await page.waitForFunction((t) => [...document.querySelectorAll('[data-testid="pool-chunk"]')].some((e) => e.textContent.includes(t)), en);
  }
  await page.getByTestId('pool-flip-toggle').tap();
  await page.getByTestId('pool-flip').waitFor();
  const cards = page.getByTestId('pool-flip-card');
  const faces = await cards.allInnerTexts();
  check('뒤집기 카드: 한국어 뜻만 보임 (영어 숨김) · 뜻 없는 표현은 빠짐', (await cards.count()) === 2 && faces.every((t) => !/call it a day|stay up late/.test(t) && t.includes('탭해서 영어 보기')) && (await page.getByTestId('pool-flip-skipped').innerText()).includes('1개'), faces.join(' | ').replace(/\n/g, ' '));
  await page.screenshot({ path: `${SHOTS}/edit-01-flip.png` });
  const target = cards.filter({ hasText: '오늘은 여기까지 하다' });
  await target.tap();
  check('탭하면 영어 청크가 나옴 · 뒤집은 카드 1/2', (await target.getAttribute('data-open')) === '1' && (await target.innerText()).includes('call it a day') && (await page.getByTestId('pool-flip-count').innerText()) === '1');
  await page.screenshot({ path: `${SHOTS}/edit-02-flip-open.png` });
  await target.tap();
  check('다시 탭하면 다시 가려짐', (await target.getAttribute('data-open')) === '0');
  await cards.first().tap();
  await cards.nth(1).tap();
  await page.getByTestId('pool-flip-reset').tap();
  check('모두 가리기', (await page.getByTestId('pool-flip-count').innerText()) === '0');
  await page.getByTestId('pool-flip-shuffle').tap();
  check('🔀 섞기 후에도 2장', (await cards.count()) === 2);
  await page.getByTestId('pool-flip-toggle').tap();
  check('목록으로 돌아가면 지우기 버튼 있는 목록 · AI 요청 0회', (await page.getByTestId('pool-chunk').count()) === 3 && aiTasks.length === 0);

  // ── 2. 수다 대화문 준비 (가짜 Gemini로 내 표현 대화문 1개) ──
  await page.getByTestId('pool-make').tap();
  await page.getByTestId('pool-preview').waitFor({ timeout: 20000 });
  await page.getByTestId('pool-save').tap();
  await page.waitForURL(/\/dialogues\/(dlg-pool-[^/]+)\/memorize/);
  const id = decodeURIComponent(page.url().match(/\/dialogues\/([^/]+)\/memorize/)[1]);
  const aiBefore = aiTasks.length;
  const d0 = await getDialogue(page, id);

  // ── 3. ✏️ 줄 직접 수정 ──
  await page.goto(`${BASE}/dialogues/${encodeURIComponent(id)}`);
  await page.getByTestId('line-edit').first().waitFor();
  check('수다 대화문 보기: 줄마다 ✏️', (await page.getByTestId('line-edit').count()) === d0.lines.length, `${d0.lines.length}줄`);
  const li = d0.lines.findIndex((l) => l.segments.some((s) => s.kind === 'key'));
  const line = d0.lines[li];
  await page.getByTestId('line-edit').nth(li).tap();
  await page.getByTestId('line-editor').waitFor();
  check('누르면 그 줄의 영어 · 해석 · 빈칸 표현이 채워진 편집 창', (await page.getByTestId('line-edit-en').inputValue()) === enOf(line) && (await page.getByTestId('line-edit-ko').inputValue()) === line.korean && (await page.getByTestId('line-edit-chunk').count()) >= 1);
  check('영어 칸 맞춤법 검사 꺼짐', (await page.getByTestId('line-edit-en').evaluate((el) => el.spellcheck)) === false);
  await page.getByTestId('line-edit-cancel').tap();
  check('취소하면 그대로', (await page.getByTestId('line-editor').count()) === 0 && (await getDialogue(page, id)).updatedAt === d0.updatedAt);

  await page.getByTestId('line-edit').nth(li).tap();
  const NEW = 'No way, I went to bed early since I drift off really fast once I hit the bed.';
  await page.getByTestId('line-edit-en').fill(NEW);
  await page.getByTestId('line-edit-ko').fill('아니, 침대에 누우면 금방 잠들어서 일찍 잤어.');
  // 원래 빈칸은 문장에 없으니 경고 → 빼기
  check('문장에 없는 빈칸은 바로 경고', (await page.getByText('문장에 없어요').count()) >= 1);
  while ((await page.getByTestId('line-edit-chunk-del').count()) > 0) await page.getByTestId('line-edit-chunk-del').first().tap();
  // 드래그로 고른 부분을 빈칸으로
  await page.getByTestId('line-edit-en').evaluate((el, t) => {
    const s = el.value.indexOf(t);
    el.focus();
    el.setSelectionRange(s, s + t.length);
  }, 'drift off');
  await page.getByTestId('line-edit-chunk-add').tap();
  check('영어 칸에서 고른 부분이 빈칸 표현으로 들어감', (await page.getByTestId('line-edit-chunk').first().inputValue()) === 'drift off');
  await page.getByTestId('line-edit-chunk-ko').first().fill('스르르 잠들다');
  await page.getByTestId('line-edit-chunk-add').tap();
  await page.getByTestId('line-edit-chunk').nth(1).fill('hit the sack');
  await page.getByTestId('line-edit-similar').fill('I knock out as soon as my head hits the pillow.');
  await page.getByTestId('line-edit-save').tap();
  await page.getByTestId('line-edit-error').waitFor();
  check('문장에 없는 빈칸이 있으면 저장하지 않고 이유', (await page.getByTestId('line-edit-error').innerText()).includes('hit the sack') && (await getDialogue(page, id)).updatedAt === d0.updatedAt);
  await page.getByTestId('line-edit-chunk').nth(1).fill('once I hit the bed');
  await page.getByTestId('line-edit-chunk-ko').nth(1).fill('침대에 눕자마자');
  await page.screenshot({ path: `${SHOTS}/edit-03-editor.png` });
  await page.getByTestId('line-edit-save').tap();
  await page.getByTestId('line-editor').waitFor({ state: 'detached' });
  await page.waitForFunction((t) => document.body.innerText.includes(t), 'drift off really fast');

  const d1 = await getDialogue(page, id);
  const nl = d1.lines[li];
  check('저장: IndexedDB 대화문에 바로 덮어씀 (줄 id 그대로 · 고친 시각)', nl.id === line.id && enOf(nl) === NEW && nl.korean.startsWith('아니, 침대에') && !!nl.editedAt && d1.updatedAt > d0.updatedAt);
  check('빈칸(핵심 Chunk) 목록도 함께 바뀜', JSON.stringify(nl.segments.filter((s) => s.kind === 'key').map((s) => s.text)) === JSON.stringify(['drift off', 'once I hit the bed.']) && d1.chunkUsages.some((u) => u.text === 'drift off' && u.meaningInContext === '스르르 잠들다'));
  const words = NEW.split(' ');
  const ranks = d1.blankPlan.lines[line.id];
  check('빈칸 자료도 다시 계산 (새 표현 단어가 1순위)', ranks.length === words.length && words.filter((_, i) => ranks[i] === 1).join(' ') === 'drift off once I hit the bed.');
  check('대화문 보기: 고친 문장 · 비슷한 표현 작게', (await page.getByTestId('line-similar').innerText()).includes('I knock out as soon as my head hits the pillow.'));
  check('다른 줄·AI 요청은 그대로 (AI 0회)', d1.lines.filter((_, i) => i !== li).every((l, k) => JSON.stringify(l) === JSON.stringify(d0.lines.filter((_, i) => i !== li)[k])) && aiTasks.length === aiBefore);
  await page.screenshot({ path: `${SHOTS}/edit-04-detail.png`, fullPage: true });
  await page.reload();
  await page.getByTestId('line-similar').waitFor();
  check('새로고침해도 고친 줄 그대로', (await page.locator(`#dl-${line.id}`).innerText()).includes('drift off really fast'));

  // ── 4. 5단계 암기에 반영 ──
  await page.goto(`${BASE}/dialogues/${encodeURIComponent(id)}/memorize`);
  await page.getByTestId('memorize-page').waitFor();
  const lineEl = page.locator(`[data-bm-line="${line.id}"]`).first();
  check('1단계: 고친 문장이 그대로', (await lineEl.innerText()).includes('drift off really fast once I hit the bed'));
  await page.getByTestId('step-2').tap();
  await page.waitForTimeout(300);
  const visible = await lineEl.innerText();
  check('2단계: 새 빈칸(drift off · once I hit the bed)이 가려짐', (await lineEl.getByTestId('blank').count()) >= 6 && !visible.includes('drift off') && visible.includes('really fast'), visible.replace(/\n/g, ' '));
  await page.screenshot({ path: `${SHOTS}/edit-05-memorize.png` });

  // ── 5. 다른 대화문(Day·표현 모음)에는 ✏️ 없음 ──
  const other = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const req = indexedDB.open('my-english-study');
        req.onsuccess = () => {
          const db = req.result;
          const r = db.transaction('dialogues').objectStore('dialogues').getAll();
          r.onsuccess = () => (db.close(), resolve(r.result.find((d) => d.origin !== 'chat' && d.origin !== 'pool')?.id ?? null));
        };
      }),
  );
  if (other) {
    await page.goto(`${BASE}/dialogues/${encodeURIComponent(other)}`);
    await page.locator('[data-bm-line]').first().waitFor();
    check('Day 대화문 등 다른 대화문에는 ✏️ 없음', (await page.getByTestId('line-edit').count()) === 0);
  } else check('Day 대화문 등 다른 대화문에는 ✏️ 없음 (비교할 대화문 없음 — 건너뜀)', true);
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
