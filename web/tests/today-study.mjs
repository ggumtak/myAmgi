// From web with Chrome installed, after `npm run build` and `gradlew :desktop:installDist` (the card frame is served from there):
// TODAY_CHROME=1 npx vitest run --configLoader native src/__tests__/ankiRpc.test.ts -t 'fills the word quota'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import root from '../src/anki/generated/anki-json.js';

// Bundle the current sources in memory. Desktop has no Pro ledger, so count
// calls at the reviewer boundary and leave the production settlement path intact.
export async function bundle() {
  const output = await build({
    entryPoints: ['../src/main.tsx'], bundle: true, write: false, jsx: 'automatic', format: 'esm',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{"BASE_URL":"./"}' },
    plugins: [{ name: 'today', setup(builder) {
      builder.onResolve({ filter: /.*/ }, ({ path, importer }) => {
        if (/\.(css|webp|pack|png|svg)(\?|$)/.test(path) || path === 'fs') return { path: 'empty', namespace: 'test' };
        const require = createRequire(importer || import.meta.url);
        for (const ext of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
          try { return { path: require.resolve(path + ext), namespace: 'test' }; } catch { /* next extension */ }
        }
        throw Error(path);
      });
      builder.onLoad({ filter: /.*/, namespace: 'test' }, ({ path }) => {
        if (path === 'empty') return { contents: '' };
        let contents = readFileSync(path, 'utf8');
        if (path.endsWith('StudyView.tsx')) contents = contents.replace('const game = useStudyGame();',
          'const game = useStudyGame() ?? { settle: () => window.settlements++, FlameFilled: () => null };');
        return { contents, loader: path.endsWith('.cjs') ? 'js' : path.split('.').at(-1) };
      });
    } }],
  });
  return output.outputFiles[0].text;
}

export async function studyWords({ baseUrl, headers, reviewsFirst }) {
  const main = await bundle();
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ extraHTTPHeaders: headers, viewport: { width: 400, height: 820 } });
    page.setDefaultTimeout(5000);
    // Supply a future exam date without writing a goal to the collection.
    await page.route(baseUrl + '/_anki/getConfigJson', r => {
      const key = root.lookupType('anki.generic.String').decode(r.request().postDataBuffer()).val;
      if (key !== 'myamgi.jlpt.v1') return r.continue();
      const json = Buffer.from(JSON.stringify({ level: 'N3', examDate: '2099-07-04' }));
      return r.fulfill({ body: Buffer.from(root.lookupType('anki.generic.Json').encode({ json }).finish()) });
    });
    // An engine without the patch reports no such flag. The app then keeps the preset's order.
    if (!reviewsFirst) await page.route(baseUrl + '/api/host/info', async r => {
      const response = await r.fetch();
      const { todayReviewsFirstV1: _, ...info } = await response.json();
      await r.fulfill({ response, json: info });
    });
    const used = new Set();
    page.on('request', r => used.add(r.url().split('/').pop()));
    await page.route(baseUrl + '/index.html', r => r.fulfill({ contentType: 'text/html',
      body: '<div id="root"></div><script>window.settlements=0</script><script type="module" src="/main.js"></script>' }));
    await page.route(baseUrl + '/main.js', r => r.fulfill({ contentType: 'application/javascript', body: main }));
    const at = hash => page.waitForFunction(hash => location.hash.startsWith(hash), hash);
    // A tap within 300 ms of the first card is dropped, so that a double tap on a start button never shows its answer.
    const firstCard = async () => { await page.locator('.amgi-show-answer-btn').waitFor(); await page.waitForTimeout(350); };
    const close = () => page.getByRole('button', { name: '학습 끝내기' }).click();
    // The start on Home reads a kanji list that had failed before once more, and gives up when it fails again.
    let broken = true;
    await page.route(baseUrl + '/_anki/runDbCommand', r =>
      broken && /select nt\.name,field_at_index/.test(r.request().postDataBuffer().toString()) ? r.abort() : r.fallback());
    await page.goto(baseUrl + '/index.html#/decks');
    const kanjiFailed = page.getByText('한자 기록을 불러오지 못했어요.').first();
    const startFromHome = () => page.evaluate(() => { location.hash = '#/jlpt?start=1'; });
    for (let i = 0; i < 2; i++) {
      await startFromHome();
      await kanjiFailed.waitFor();
      assert.equal(await page.locator('.amgi-study-wait, .jlpt-page[inert]').count(), 0);
      await page.waitForTimeout(350);
      await page.getByRole('button', { name: '뒤로 가기' }).click();
      await at('#/decks');
    }
    broken = false;
    // On the way to the first card the JLPT page never shows, not even while its plan is slow to read.
    await page.evaluate(() => {
      window.seen = [];
      const look = () => {
        const shown = document.querySelector('.amgi-study-wait') ? 'dots' : document.querySelector('.jlpt-page') ? 'page' : '';
        if (shown && window.seen.at(-1) !== shown) window.seen.push(shown);
        requestAnimationFrame(look);
      };
      look();
    });
    const behind = async r => { await new Promise(done => setTimeout(done, 400)); await r.fallback(); };
    await page.route(baseUrl + '/_anki/*', behind);
    await startFromHome();
    await page.locator('.amgi-study-wait').getByRole('button', { name: '뒤로 가기' }).waitFor();
    await page.locator('.amgi-study-wait').getByRole('button', { name: '뒤로 가기' }).click();
    await at('#/decks');
    await page.waitForTimeout(600);
    assert.equal(await page.evaluate(() => location.hash), '#/decks');
    // Questions opened meanwhile are not left under the dots.
    await startFromHome();
    await page.locator('.amgi-study-wait').waitFor();
    await page.evaluate(() => { location.replace('#/jlpt/questions?set=daily'); });
    await page.locator('.jlpt-page:not([inert])').waitFor();
    assert.equal(await page.locator('.amgi-study-wait').count(), 0);
    await page.goBack();
    await page.locator('.jlpt-page').waitFor({ state: 'detached' });
    await page.evaluate(() => { window.seen = []; });
    await startFromHome();
    await at('#/study/');
    await page.unroute(baseUrl + '/_anki/*', behind);
    await firstCard();
    assert.deepEqual(await page.evaluate(() => window.seen), ['dots']);
    // Closing goes back to where the session was started: Home, or the JLPT page.
    await close();
    await at('#/decks');
    await page.evaluate(() => { location.hash = '#/jlpt'; });
    const start = page.getByRole('button', { name: /^오늘 공부( 이어하기)?$/ });
    await start.waitFor();
    // A tap within 300 ms of the button appearing is dropped (useSteadyTaps).
    await page.waitForTimeout(350);
    const planAt = await page.evaluate(() => navigation.currentEntry.index);
    await start.click();
    await firstCard();
    await close();
    await page.waitForFunction(() => location.hash === '#/jlpt');
    await start.waitFor();
    await page.waitForTimeout(350);
    await start.click();
    await firstCard();
    async function grade(rating = 'easy') {
      await page.locator('.amgi-show-answer-btn').click();
      // This page has no styles, so a toast may lie over the button.
      await page.locator('.amgi-rate-' + rating).dispatchEvent('click');
    }
    const word = name => page.frameLocator('iframe').first().locator('body').filter({ hasText: name }).waitFor();
    const counts = page.locator('.amgi-study-count');
    // Not the one a toast offers.
    const undo = page.locator('.amgi-study-top-btn[aria-label="되돌리기"]');
    async function progress(answered, total) {
      assert.equal(await page.locator('.amgi-study-goal-count').textContent(), `${answered}/${total}`);
      const bar = page.getByRole('progressbar', { name: '오늘 공부' });
      assert.equal(await bar.getAttribute('aria-valuetext'), `오늘 공부 ${total}회 중 ${answered}회 답변`);
      const pct = 100 * answered / total;
      assert.equal(Number(await bar.getAttribute('aria-valuenow')), pct);
      const width = await bar.locator('.amgi-progress-fill').evaluate(el => parseFloat(el.style.width));
      assert.ok(Math.abs(width - pct) < 0.001);
    }
    async function checkAgain(before, total) {
      await progress(before + 1, total + 1);
      await undo.click();
      await counts.filter({ hasText: '학습0' }).waitFor();
      await progress(before, total);
      await page.getByRole('button', { name: '학습 메뉴' }).click();
      await page.getByText('다시 실행', { exact: true }).click();
      await counts.filter({ hasText: '학습1' }).waitFor();
      await progress(before + 1, total + 1);
    }
    // One touch reported twice opens the answer and grades nothing, and it leaves no lock behind.
    let grades = 0;
    const counted = r => { if (/\/(myamgiTodayAnswer|answerCard)$/.test(r.url())) grades++; };
    page.on('request', counted);
    await page.locator('.amgi-show-answer-btn').click();
    await page.locator('.amgi-rate-again').evaluate(button => {
      button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    await page.waitForTimeout(500);
    assert.equal(grades, 0);
    assert.equal(await page.locator('.amgi-rate-again:enabled').count(), 1);
    await page.locator('.amgi-rate-again').click();
    await page.locator('.amgi-show-answer-btn').waitFor();
    assert.equal(grades, 1);
    // A finger already on 정답 보기 when a key opens the answer grades nothing on lift.
    // Keys still grade at once.
    await page.locator('.amgi-study-count--review.is-current').filter({ hasText: '복습2' }).waitFor();
    const touch = await page.context().newCDPSession(page);
    const box = await page.locator('.amgi-show-answer-btn').boundingBox();
    const finger = { x: box.x + 30, y: box.y + box.height / 2 };
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
    await page.keyboard.press(' ');
    await page.locator('.amgi-rate-again').waitFor();
    assert.equal(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y).closest('.amgi-rate-again'), finger), true);
    const clicked = page.evaluate(() => new Promise(done => addEventListener('click', e => done(e.detail), { once: true, capture: true })));
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.equal(await clicked, 1);
    await page.waitForTimeout(300);
    assert.equal(grades, 1);
    await page.keyboard.press('4');
    await page.locator('.amgi-show-answer-btn').waitFor();
    assert.equal(grades, 2);
    await page.getByRole('button', { name: '되돌리기', exact: true }).click();
    await page.locator('.amgi-study-count--review.is-current').filter({ hasText: '복습2' }).waitFor();
    // A quick second tap on the same place is a grade of its own, once.
    await page.locator('.amgi-show-answer-btn').scrollIntoViewIfNeeded();
    const now = await page.locator('.amgi-show-answer-btn').boundingBox();
    const spot = { x: now.x + 30, y: now.y + now.height / 2 };
    const tap = async () => {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [spot] });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await tap();
    await page.waitForTimeout(40);
    await tap();
    await page.locator('.amgi-show-answer-btn').waitFor();
    assert.equal(grades, 3);
    await page.getByRole('button', { name: '되돌리기', exact: true }).click();
    page.off('request', counted);
    await page.locator('.amgi-study-count--review.is-current').filter({ hasText: '복습2' }).waitFor();
    assert.deepEqual(await counts.allTextContents(), ['새25', '학습1', '복습2']);
    await checkAgain(0, 28);
    await grade();
    await grade();
    await page.locator('.amgi-study-count--learn.is-current').waitFor();
    assert.deepEqual(await counts.allTextContents(), ['새25', '학습1', '복습0']);
    if (reviewsFirst) {
      // Hiding the last review ends the reviews. Its toast says both and still takes it back.
      await page.keyboard.press('-');
      await word('W01');
      await page.locator('.amgi-toast').filter({ hasText: '복습 끝 · 새 카드로 넘어가요' }).filter({ hasText: '내일' }).waitFor();
      await page.locator('.amgi-toast-action').click();
      await page.locator('.amgi-study-count--learn.is-current').waitFor();
      assert.deepEqual(await counts.allTextContents(), ['새25', '학습1', '복습0']);
    }
    await grade();
    await word('W01');
    // Undo takes back the star first, with the answer still open, and then the grade before it.
    await page.locator('.amgi-show-answer-btn').click();
    const star = page.getByRole('button', { name: '별표 표시', exact: true });
    await star.click();
    await page.getByText('노트에 별표를 표시했습니다.').waitFor();
    // A connection that breaks says so in words, and nothing is taken back twice.
    await page.route(baseUrl + '/_anki/undo', r => r.abort(), { times: 1 });
    await undo.click();
    await page.getByText('앱 안에서 잠시 응답이 없었어요.').waitFor();
    assert.equal(await page.getByText('Failed to fetch').count(), 0);
    await undo.click();
    await page.getByText('되돌림: 태그 업데이트').waitFor();
    assert.equal(await star.getAttribute('aria-pressed'), 'false');
    assert.equal(await page.locator('.amgi-rate-easy').count(), 1);
    await progress(4, 29);
    await undo.click();
    await page.locator('.amgi-study-count--learn.is-current').waitFor();
    await progress(3, 29);
    await page.keyboard.press('Control+Shift+z');
    await word('W01');
    await progress(4, 29);
    // An engine without that order leaves such an edit final.
    if (reviewsFirst) {
      // The toast of a buried card brings back that card, and never a grade.
      await page.keyboard.press('-');
      await word('W02');
      await page.locator('.amgi-toast-action').click();
      await word('W01');
      assert.deepEqual(await counts.allTextContents(), ['새25', '학습0', '복습0']);
      await progress(4, 29);
    }
    await page.keyboard.press('-');
    await word('W02');
    await progress(4, 29);
    if (reviewsFirst) {
      // Something else wrote meanwhile, so the same button says why it does nothing.
      const type = root.lookupType('anki.config.SetConfigJsonRequest');
      const write = await fetch(baseUrl + '/_anki/setConfigJson', { method: 'POST', headers,
        body: type.encode({ key: 'elsewhere', valueJson: Buffer.from('1'), undoable: true }).finish() });
      assert.equal(write.status, 200);
      await page.locator('.amgi-toast-action').click();
      await page.getByText('되돌릴 수 있는 작업이 없습니다.').waitFor();
      assert.equal(await undo.isDisabled(), true);
      await word('W02');
      await progress(4, 29);
    } else assert.equal(await page.locator('.amgi-toast-action').count(), 0);
    // The dialog promises only what this engine can do.
    await page.getByRole('button', { name: '학습 메뉴' }).click();
    await page.getByRole('dialog').getByText('노트 삭제', { exact: true }).click();
    await page.getByText(reviewsFirst ? '실수로 삭제해도 위쪽 되돌리기로 되살릴 수 있어요.'
      : '오늘 공부에서는 삭제하면 되돌리기로 되살릴 수 없어요.').waitFor();
    await page.getByRole('dialog').getByRole('button', { name: '취소', exact: true }).click();
    let done = 4, total = 29, left = 25;
    if (reviewsFirst) {
      // The grade is stored, its response is lost and nothing can be read either.
      // No key may send it again. Once the engine answers, the counts are right.
      let sent = 0, hidden = 0;
      let down = true;
      await page.route(baseUrl + '/_anki/**', async r => {
        const method = r.request().url().split('/').pop();
        if (method === 'myamgiTodayAnswer') { sent++; await r.fetch(); return r.abort(); }
        if (method === 'buryOrSuspendCards') hidden++;
        return down && method !== 'getConfigJson' ? r.abort() : r.fallback();
      });
      await page.locator('.amgi-show-answer-btn').click();
      await page.waitForTimeout(320);
      await page.locator('.amgi-rate-easy').click();
      const retry = page.getByRole('button', { name: '다시 시도', exact: true });
      await retry.waitFor();
      for (const key of ['1', '3', ' ', '4', '-']) await page.keyboard.press(key);
      assert.deepEqual([sent, hidden], [1, 0]);
      down = false;
      await page.unroute(baseUrl + '/_anki/**');
      await retry.click();
      await word('W03');
      assert.deepEqual(await counts.allTextContents(), ['새24', '학습0', '복습0']);
      await progress(4, 28);
      // A page the system threw away starts a new session where the collection stands.
      await page.reload();
      await word('W03');
      await firstCard();
      done = 0;
      total = left = 24;
      await progress(done, total);
    }
    assert.equal(await page.locator('.amgi-study-count').first().textContent(), '새' + left);
    for (let i = 1; i < left; i++) await grade();
    await word('W26');
    done += left - 1;
    await progress(done, total);
    assert.equal(await page.evaluate(() => window.settlements), 0);
    // Back from the editor the answer is still open, with the time it took to recall.
    await page.locator('.amgi-show-answer-btn').click();
    const time = await page.locator('.amgi-study-timer').allTextContents();
    await page.getByRole('button', { name: '노트 편집' }).click();
    await page.waitForURL(/#\/note\//);
    await page.waitForTimeout(1100);
    await page.goBack();
    await page.locator('.amgi-rate-again:enabled').waitFor();
    await page.waitForTimeout(350); // the first card on a new screen takes no tap for 300 ms
    assert.deepEqual(await page.locator('.amgi-study-timer').allTextContents(), time);
    await progress(done, total);
    await page.locator('.amgi-rate-again').dispatchEvent('click');
    await page.locator('.amgi-study-count--learn.is-current').waitFor();
    assert.deepEqual(await counts.allTextContents(), ['새0', '학습1', '복습0']);
    await checkAgain(done, total);
    // Edited while its grade is still being saved, the card comes back as a new question.
    const slow = /\/(myamgiTodayAnswer|answerCard)$/;
    await page.route(slow, async r => { await page.waitForTimeout(400); await r.fallback(); });
    await page.waitForTimeout(350);
    await grade('again');
    await page.getByRole('button', { name: '노트 편집' }).click();
    await page.waitForURL(/#\/note\//);
    await page.waitForTimeout(1000);
    await page.unroute(slow);
    await page.goBack();
    await page.locator('.amgi-show-answer-btn').waitFor();
    await page.waitForTimeout(500);
    assert.equal(await page.locator('.amgi-rate-again').count(), 0);
    assert.equal(await page.evaluate(() => window.settlements), 0);
    await grade();
    await page.getByText('오늘 끝', { exact: true }).waitFor();
    await page.getByLabel('이번 세션 요약').waitFor();
    const next = page.getByRole('button', { name: '독해 시작하기' });
    await next.waitFor();
    assert.equal(await page.getByRole('button', { name: /늘리기$/ }).count(), 0);
    assert.equal(await page.evaluate(() => window.settlements), 1);
    // The next step opens on the page the session came from, so the back key never finds a second copy of it.
    await page.waitForTimeout(350);
    await next.click();
    const clock = page.getByRole('dialog', { name: '독해 연습' });
    const discard = clock.getByRole('button', { name: '기록 없이 종료' });
    await discard.waitFor();
    // The rest of a double tap lands on the sheet that opened under it. It must not end the clock.
    await discard.evaluate(button => {
      button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    await page.waitForTimeout(400);
    assert.equal(await clock.count(), 1);
    assert.deepEqual(await page.evaluate(() => [location.hash, navigation.currentEntry.index,
      navigation.entries().slice(0, navigation.currentEntry.index).filter(e => e.url.includes('#/jlpt')).length]), ['#/jlpt', planAt, 0]);
    await page.goForward();
    // With the clock running, nothing here offers to start one.
    await page.getByText('오늘 끝', { exact: true }).waitFor();
    await page.waitForTimeout(500);
    assert.equal(await next.count(), 0);
    await page.getByRole('button', { name: '오늘의 JLPT로' }).click();
    await page.getByText('오늘 카드 공부를 마쳤어요.').waitFor();
    assert.equal(await page.evaluate(() => location.hash), '#/jlpt');
    assert.match(await page.locator('[data-course="새 단어"]').innerText(), /25 \/ 25개/);
    assert.equal(await start.count(), 0);
    assert.equal(await page.evaluate(() => window.settlements), 1);
    assert.equal(used.has('myamgiTodayAnswer'), reviewsFirst);
    assert.equal(used.has('answerCard'), !reviewsFirst);
    // A clock just opened still goes at once, when meant.
    await page.waitForTimeout(350);
    await page.getByRole('button', { name: /^독해 공부 중/ }).click();
    await page.waitForTimeout(650);
    await discard.click();
    await clock.waitFor({ state: 'detached' });
    // The records arrive after she went to another tab and came back, or not at all. Neither starts a clock later.
    const config = baseUrl + '/_anki/getAllConfig';
    for (const lost of [false, true]) {
      let release;
      const held = new Promise(done => { release = done; });
      await page.route(config, async r => { await held; await (lost ? r.abort() : r.fallback()); });
      await page.goto('about:blank');
      await page.goto(baseUrl + '/index.html#/jlpt?practice=reading');
      const today = page.getByRole('button', { name: '오늘', exact: true });
      await today.waitFor();
      assert.equal(await page.evaluate(() => location.hash), '#/jlpt');
      await page.waitForTimeout(350);
      if (!lost) await page.getByRole('button', { name: '진도', exact: true }).click();
      release();
      if (lost) {
        await page.getByText('교재·모의고사·문제 기록을 불러오지 못했어요.').first().waitFor();
        await page.unroute(config);
        await page.getByRole('button', { name: '다시 시도' }).first().click();
      }
      await page.waitForTimeout(500);
      await today.click();
      await page.locator('.jlpt-launch').filter({ hasText: '독해 시작' }).waitFor();
      await page.waitForTimeout(500);
      assert.equal(await clock.count(), 0);
      await page.unroute(config);
    }
  } finally { await browser.close(); }
}
