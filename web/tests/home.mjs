// Run after the web build with Chrome installed. Requests never leave Playwright.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import root from '../src/anki/generated/anki-json.js';
import { pro, watchStudyOnly } from './study-only.mjs';
import { copy } from '../src/copy/remaining.ts';
import { choiceNeeded, fullSyncText } from '../src/components/sync/fullSyncText.ts';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const origin = 'http://127.0.0.1:45678';

// Also catch a static import folded into a shared chunk or a never-opened lazy route.
for (const file of Object.keys(JSON.parse(readFileSync(dist + 'ui-checks.json', 'utf8')))) {
  assert.doesNotMatch(file, /^friends\/(?!README\.txt$)|\.glb(?:\.pack)?$/i);
  if (file.endsWith('.js')) {
    const js = readFileSync(dist + file, 'utf8');
    assert.equal(/profile\.(?:snapshot|commit)|동물키우기|\/friends\//.test(js), false, file);
  }
}

async function checkNavigation(page, leftHanded) {
  for (const width of [320, 360, 400, 839, 840, 1200]) {
    await page.setViewportSize({ width, height: 900 });
    const wide = width >= 840;
    const nav = page.locator(wide ? '.amgi-rail' : '.amgi-bottomnav');
    await nav.waitFor();
    assert.equal(await page.locator('nav[aria-label]:visible').filter({ has: page.locator('.amgi-nav-item') }).count(), 1);
    assert.deepEqual(await nav.locator('.amgi-nav-item').allTextContents(), ['학습', '찾아보기', '통계', '설정']);
    assert.equal(await nav.locator('[aria-current=page]').textContent(), '학습');
    const boxes = await nav.getByRole('button').evaluateAll(nodes => nodes.map(el => {
      const { top, left, bottom, right } = el.getBoundingClientRect();
      return { top, left, bottom, right, add: el.getAttribute('aria-label') === '추가' };
    }));
    assert.equal(boxes.length, 5);
    boxes.sort((a, b) => wide ? a.top - b.top : a.left - b.left);
    assert.equal(boxes.findIndex(box => box.add), wide || leftHanded ? 0 : 4);
    for (const [i, box] of boxes.entries()) {
      assert.ok(box.top >= 0 && box.left >= 0 && box.bottom <= 900 && box.right <= width);
      if (i) assert.ok(wide ? box.top >= boxes[i - 1].bottom : box.left >= boxes[i - 1].right);
    }
  }
}

const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const showHome of [true, false]) {
    const page = await browser.newPage({ viewport: { width: 400, height: 900 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(5000);
    const errors = [];
    const assertStudyOnly = watchStudyOnly(page);
    let trees = 0, current = 0, graphs = 0;
    // Test's count is unique. Neither a stats failure nor a retry changes that row.
    await page.addInitScript(() => {
      const format = Number.prototype.toLocaleString;
      window.rowFormats = 0;
      Number.prototype.toLocaleString = function (...args) {
        if (Number(this) === 317) window.rowFormats++;
        return format.apply(this, args);
      };
    });
    page.on('pageerror', error => errors.push(error.name));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const path = url.pathname;
      if (path === '/') return route.fulfill({ path: dist + 'index.html' });
      if (/^\/assets\/[\w.-]+$/.test(path)) return route.fulfill({ path: dist + path.slice(1) });
      if (path === '/api/host/events') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path === '/api/host/info') return route.fulfill({ json: { ...pro, platform: 'android' } });
      if (path === '/api/host/prefs.get') return route.fulfill({ json: {
        'jlpt.showHome': showHome, 'study.leftHanded': !showHome,
      } });
      if (path.startsWith('/api/host/')) return route.fulfill({ json: {} });
      const respond = (type, data) =>
        route.fulfill({ body: Buffer.from(root.lookupType('anki.' + type).encode(data).finish()) });
      if (path === '/_anki/deckTree') {
        trees++;
        return respond('decks.DeckTreeNode', { children: [
          { deckId: 2, level: 1, name: 'A', reviewCount: 1, totalIncludingChildren: 1 },
          { deckId: 3, level: 1, name: 'B', reviewCount: 1, totalIncludingChildren: 1 },
          { deckId: 4, level: 1, name: 'Test', reviewCount: 317, totalIncludingChildren: 317, children: [
            { deckId: 5, level: 2, name: 'D' },
            { deckId: 6, level: 2, name: '어휘', children: [{ deckId: 8, level: 3, name: 'N5', reviewCount: 7 }] },
            { deckId: 7, level: 2, name: '문법', children: [{ deckId: 9, level: 3, name: 'N5', reviewCount: 7 }] },
          ] },
        ] });
      }
      if (path === '/_anki/setDeckCollapsed') return respond('collection.OpChanges', {});
      if (path === '/_anki/getCurrentDeck') {
        current++;
        return respond('decks.Deck', { id: current === 1 ? 3 : 2 });
      }
      if (path === '/_anki/graphs') {
        graphs++;
        return graphs === 2 ? respond('stats.GraphsResponse', { today: { answerCount: 1 } }) : route.abort();
      }
      return route.abort();
    });
    await page.goto(origin + (showHome ? '/#/animals?tab=album' : '/#/animals/'));
    await page.waitForFunction(() => location.hash === '#/decks');
    const retry = page.locator('.amgi-home-statistics .jlpt-retry');
    await retry.waitFor();
    assert.equal(await retry.locator('[role=status]').textContent(), copy['home.statsFailed']);
    assert.equal(await page.locator('.amgi-home-start-deck').textContent(), 'B');
    // Taps within 300 ms of a block moving are dropped (useSteadyTaps). A cold start loads fonts late.
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(600);
    await retry.locator('button').click();
    await page.locator('button.amgi-week-link').waitFor();
    assertStudyOnly('Home');
    assert.deepEqual({ trees, current, graphs }, { trees: 1, current: 1, graphs: 2 });
    assert.equal(await page.evaluate(() => window.rowFormats), 1);
    assert.equal(await page.locator('.amgi-goal-copy strong').textContent(), copy['home.scheduled'](319));
    assert.equal(await page.locator('.amgi-home-answers').textContent(), copy['home.answers'](1, '0초'));
    assert.equal(await page.locator('[data-deck-id="5"]').getAttribute('aria-label'),
      copy['home.deckCounts']('Test::D', 0, 0, 0));
    const measureColumns = () => page.locator('.amgi-deck-list [data-deck-id]').evaluateAll(rows => rows.map(row => {
      const name = row.querySelector('.amgi-deck-name, .amgi-deck-row-name').getBoundingClientRect();
      return Array.from(row.querySelectorAll('.amgi-deck-counts b'), number => {
        const rect = number.getBoundingClientRect();
        return rect.top < name.bottom && rect.bottom > name.top && rect.left >= name.right ? rect.right : null;
      });
    }));
    const columns = await measureColumns();
    for (const row of columns) {
      assert.equal(row.length, 3);
      assert(!row.includes(null));
      assert.deepEqual(row, columns[0]);
    }
    if (!showHome) {
      // The week that came back with the retry has just moved the rows below it.
      await page.waitForTimeout(350);
      for (const trigger of ['.amgi-home-goal', '.amgi-deck-more-btn']) {
        const button = page.locator(trigger).first();
        await button.click();
        await page.getByRole('dialog').waitFor();
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'detached' });
        await page.waitForFunction(() => document.body.style.overflow !== 'hidden');
        assert.equal(await button.evaluate(el => el === document.activeElement), true);
      }
      const child = page.locator('[data-deck-id="5"]');
      await child.waitFor();
      // A second finger can collapse the branch before the original touch ends.
      await child.evaluate(el => {
        const touch = new Touch({ identifier: 1, target: el, clientX: 48, clientY: 32 });
        el.dispatchEvent(new TouchEvent('touchstart', { touches: [touch], bubbles: true }));
        document.querySelector('.amgi-deck-chevron').click();
      });
      await child.waitFor({ state: 'detached' });
      await page.waitForTimeout(550);
      assert.equal(await page.getByRole('dialog').count(), 0);
      await page.locator('.amgi-deck-search input').fill('D');
      await child.waitFor();
      assert.equal(await page.locator('.amgi-deck-row--search').count(), 1);
      assert.deepEqual(await child.locator('.amgi-deck-counts b').allTextContents(), ['0', '0', '0']);
      assert.equal(await page.locator('.amgi-goal-copy strong').textContent(), copy['home.scheduled'](319));
      await page.setViewportSize({ width: 320, height: 792 });
      await page.locator('.amgi-deck-search input').fill('N5');
      const results = page.locator('.amgi-deck-row--search');
      await results.nth(1).waitFor();
      await page.evaluate(() => document.fonts.ready);
      const names = results.locator('.amgi-deck-row-name');
      assert.deepEqual(await names.allTextContents(), ['어휘 › N5', '문법 › N5']);
      assert(await names.evaluateAll(nodes => nodes.every(el =>
        el.scrollWidth <= el.clientWidth && getComputedStyle(el).whiteSpace === 'nowrap')));
      assert.deepEqual(await results.locator('.amgi-deck-counts b').allTextContents(), ['0', '0', '7', '0', '0', '7']);
      const [first, second] = await measureColumns();
      assert(!first.includes(null));
      assert.deepEqual(first, second);
      // The narrower screen has just moved the search field.
      await page.waitForTimeout(350);
      await page.locator('.amgi-search-clear').click();
      await child.waitFor({ state: 'detached' });
      await page.waitForTimeout(350); // The rows have just come back.
      await page.locator('.amgi-deck-chevron').click();
      await child.waitFor();
      assert.deepEqual(await measureColumns().then(rows => rows[0]), first);
      await page.setViewportSize({ width: 400, height: 900 });
      await page.keyboard.press('F5');
      await retry.waitFor();
      assert.equal(await retry.locator('[role=status]').textContent(), copy['read.stale']);
      await page.waitForFunction(() => document.querySelector('.amgi-home-start-deck')?.textContent === 'A');
      // Returning to a cached list restores the page after the shell has switched routes.
      // The settings screen should still open at its own top.
      await page.setViewportSize({ width: 400, height: 520 });
      const main = page.locator('.amgi-main');
      await main.evaluate(el => { el.scrollTop = 144; });
      const frame = () => page.evaluate(() => new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await frame();
      assert.equal(await main.evaluate(el => el.scrollTop), 144);
      await page.evaluate(() => { window.location.hash = '#/settings'; });
      await page.locator('.amgi-settings-page').waitFor();
      await frame();
      assert.equal(await main.evaluate(el => el.scrollTop), 0);
      await page.evaluate(() => { window.location.hash = '#/decks'; });
      await page.locator('.amgi-deck-card-main').first().waitFor();
      await frame();
      assert.equal(await main.evaluate(el => el.scrollTop), 144);
      // On the first switch to a wide layout the overview should match the most recent selection.
      await page.setViewportSize({ width: 1200, height: 900 });
      const selected = page.locator('.amgi-deck-card-main[aria-current=true]');
      await selected.waitFor();
      assert.match(await selected.getAttribute('aria-label'), /^A,/);
    }
    await checkNavigation(page, !showHome);
    assertStudyOnly('navigation');
    assert.deepEqual(errors, []);
    await page.close();
  }
  // The JLPT card stands first only while its stored summary has work left, from the first frame on,
  // and its button opens the session page at once even though the plan is still being read.
  for (const end of [undefined, 'done']) {
    const page = await browser.newPage({ viewport: { width: 400, height: 900 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(5000);
    const now = new Date(Date.now() - 4 * 3600e3);
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
    const days = (Date.parse('2099-07-04') - Date.parse(day)) / 864e5;
    const summary = { level: 'N2', date: '2099-07-04', countdown: 'D-' + days, status: '측정 중', due: 1, words: 1, grammar: 1,
      started: 1, count: 2, next: 'N5 어휘', kanji: 3, ...(end && { end }) };
    const prefs = { 'jlpt.home.summary.v1': { id: `1/${day}/1/N2/2099-07-04/1/-1/session/105/16/2/210/4`, summary }, 'home.jlptDeck.v1': 3 };
    await page.addInitScript(() => {
      window.places = new Set();
      const look = () => {
        const boxes = ['.jlpt-home', '.amgi-daily', '.amgi-home-start', '.amgi-deck-heading'].map(q => document.querySelector(q)?.getBoundingClientRect().top);
        if (boxes.some(top => top !== undefined)) window.places.add(boxes.join());
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const path = url.pathname;
      if (path === '/') return route.fulfill({ path: dist + 'index.html' });
      if (/^\/assets\/[\w.-]+$/.test(path)) return route.fulfill({ path: dist + path.slice(1) });
      if (path === '/api/host/events') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path.startsWith('/api/host/')) return route.fulfill({ json: path.endsWith('prefs.get') ? prefs : {} });
      const respond = (type, data) =>
        route.fulfill({ body: Buffer.from(root.lookupType('anki.' + type).encode(data).finish()) });
      if (path === '/_anki/deckTree') return respond('decks.DeckTreeNode', { children: ['A', 'B'].map((name, i) =>
        ({ deckId: i + 2, level: 1, name, reviewCount: 1, totalIncludingChildren: 1 })) });
      if (path === '/_anki/getCurrentDeck') {
        await new Promise(done => setTimeout(done, 300));
        return respond('decks.Deck', { id: 3 });
      }
      // The plan and the statistics never answer.
    });
    await page.goto(origin);
    await page.locator('.jlpt-home[data-waiting]').waitFor();
    await page.waitForTimeout(700);
    const places = (await page.evaluate(() => [...window.places])).map(place => place.split(',').map(Number));
    assert.equal(places.length, 1, 'Home moved: ' + JSON.stringify(places));
    assert.equal(places[0][0] < places[0][1], !end);
    // B was selected by a JLPT session, so it is not offered as something to continue.
    assert.equal(await page.locator('.amgi-home-start-deck').textContent(), 'A');
    assert.equal(await page.locator('.amgi-home-start-verb').textContent(), '학습 시작');
    const strong = page.locator('.amgi-btn-primary, .jlpt-home .amgi-btn-blue');
    assert.equal(await strong.count(), 1);
    assert.equal(await strong.evaluate(el => !!el.closest('.jlpt-home')), !end);
    if (!end) {
      await strong.click();
      // The wish to start is used once and never stays in the address.
      await page.locator('.jlpt-page').waitFor();
      await page.waitForFunction(() => location.hash === '#/jlpt');
      // A session started on that page that was interrupted asks to start again. Whether or not it does,
      // the page must not be left twice in the way back.
      await page.evaluate(() => {
        location.hash = '#/study/2?jlpt=1&today=1';
        history.replaceState({ amgiFromPlan: true }, '');
      });
      await page.waitForFunction(() => location.hash === '#/jlpt' && !history.state?.amgiFromPlan);
      await page.locator('.jlpt-page').waitFor();
      await page.waitForTimeout(300);
      await page.evaluate(() => history.back());
      await page.waitForFunction(() => location.hash === ''); // Home
    }
    await page.close();
  }
  // Sync button and back key. The host answers every sync with what `status` holds.
  {
    const page = await browser.newPage({ viewport: { width: 400, height: 900 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(5000);
    const assertStudyOnly = watchStudyOnly(page);
    let status = { loggedIn: true, needsFullSync: true }, exits = 0, succeed = false;
    const runs = [];
    await page.addInitScript(() => {
      const Source = window.EventSource;
      window.EventSource = class extends Source { constructor(...args) { super(...args); window.events = this; } };
    });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      const path = url.pathname;
      if (path === '/') return route.fulfill({ path: dist + 'index.html' });
      if (/^\/assets\/[\w.-]+$/.test(path)) return route.fulfill({ path: dist + path.slice(1) });
      if (path === '/api/host/events') return route.fulfill({ contentType: 'text/event-stream', body: '' });
      if (path === '/api/host/info') return route.fulfill({ json: pro });
      if (path === '/api/host/sync.status') return route.fulfill({ json: status });
      if (path === '/api/host/sync.run') {
        runs.push(route.request().postDataJSON().mode);
        if (succeed) {
          status = { loggedIn: true, lastSync: Date.now() };
          return route.fulfill({ json: { ok: true, needsFullSync: false, lastSync: status.lastSync } });
        }
        return route.fulfill({ status: 502, json: { error: 'offline' } });
      }
      if (path === '/api/host/platform.exit') exits++;
      if (path.startsWith('/api/host/')) return route.fulfill({ json: {} });
      return route.abort();
    });
    await page.goto(origin);
    const sync = page.locator('.amgi-sync-btn'), dialog = page.getByRole('dialog');
    const button = name => dialog.getByRole('button', { name, exact: true });
    await sync.getByText(choiceNeeded).waitFor();
    await page.waitForTimeout(350);
    for (const [option, { title, action }, mode] of [['가져오기', fullSyncText.download, 'download'], ['보내기', fullSyncText.upload, 'upload']]) {
      await sync.click();
      // A second tap right behind the choice must not confirm it, and 취소 goes back to the choice.
      const tap = name => [...document.querySelectorAll('[role=dialog] button')].find(el => el.textContent.includes(name))
        .dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      await dialog.getByRole('button', { name: option }).waitFor();
      await page.evaluate(`(async () => { const tap = ${tap}; tap(${JSON.stringify(option)});
        await new Promise(done => setTimeout(done, 60)); tap(${JSON.stringify(action)}); })()`);
      await dialog.getByText(title).waitFor();
      assert.deepEqual(runs, []);
      await button('취소').click();
      await dialog.getByRole('button', { name: option }).click();
      await page.waitForTimeout(350);
      await button(action).click();
      await dialog.waitFor({ state: 'detached' });
      assert.deepEqual(runs.splice(0), [mode]);
      assertStudyOnly(mode);
      // The failure message would lie over the next sheet.
      const message = page.locator('.amgi-toast-action');
      await message.waitFor();
      await page.locator('.amgi-toast-region').getByRole('button', { name: '닫기' }).last().click();
      await message.waitFor({ state: 'detached' });
      await sync.getByText(choiceNeeded).waitFor();
      await page.waitForTimeout(350);
    }
    // After a failure one tap tries again, and the way to the details is in the message.
    status = { loggedIn: true, lastError: 'offline' };
    await page.reload();
    await page.locator('.amgi-sync-badge-error').waitFor();
    await page.waitForTimeout(350);
    await sync.click();
    await page.getByRole('button', { name: '동기화 열기' }).first().click();
    await dialog.waitFor();
    assert.deepEqual(runs, ['normal']);
    assertStudyOnly('normal sync');
    // Back: the open sheet first, then 학습 from any tab, then out. Another page keeps the real way back.
    const at = async hash => { await page.waitForFunction(hash => location.hash === hash, hash); };
    const back = () => page.evaluate(() => { window.events.dispatchEvent(new MessageEvent('back', { data: '{}' })); });
    await back();
    await dialog.waitFor({ state: 'detached' });
    for (const tab of ['통계', '설정']) await page.locator('.amgi-bottomnav').getByRole('button', { name: tab, exact: true }).click();
    await page.evaluate(() => { location.hash = '#/notetypes'; });
    await page.waitForTimeout(100);
    await back();
    await at('#/settings');
    await back();
    await at('#/decks');
    assert.equal(exits, 0);
    // An old tab restored from WebView history must also behave like Home on Back.
    await page.evaluate(() => {
      history.replaceState({ amgiTab: true }, '', '#/animals');
      location.reload();
    });
    await page.waitForURL('**/#/decks');
    await page.locator('.amgi-bottomnav [aria-current=page]').waitFor();
    assertStudyOnly('saved tab');
    succeed = true;
    await page.locator('.amgi-sync-badge-error').waitFor();
    await page.waitForTimeout(350); // The toolbar ignores taps just after the label moves.
    await sync.click();
    await page.getByText('동기화를 마쳤습니다.', { exact: true }).waitFor();
    assert.deepEqual(runs, ['normal', 'normal']);
    assertStudyOnly('completed sync');
    await back();
    await page.waitForTimeout(100);
    assert.equal(exits, 1);
    await page.close();
  }
  console.log('Home statistics passed');
} finally {
  await browser.close();
}
