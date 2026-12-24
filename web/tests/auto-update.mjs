// Run after the web build with Chrome installed. Requests never leave Playwright.
// Downloaded screens replace the page by themselves, but only while nobody uses it.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import root from '../src/anki/generated/anki-json.js';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const origin = 'http://127.0.0.1:45678';
const minute = 60_000;
const browser = await chromium.launch({ channel: 'chrome' });

/** Home with an update that the launch check does not find yet. */
async function open(hash = '') {
  const context = await browser.newContext({ viewport: { width: 400, height: 520 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const state = { context, page, loads: 0, applied: 0, version: '2.0.1', prefs: {}, found: false, staged: false, hold: null, errors: [] };
  page.on('pageerror', error => state.errors.push(error.message));
  await page.clock.install();
  await page.addInitScript(() => {
    const seen = () => sessionStorage.hiddenForTest ? 'hidden' : 'visible';
    Object.defineProperty(document, 'visibilityState', { get: seen });
    Object.defineProperty(document, 'hidden', { get: () => seen() === 'hidden' });
    window.see = visible => {
      if (visible) sessionStorage.removeItem('hiddenForTest'); else sessionStorage.hiddenForTest = '1';
      document.dispatchEvent(new Event('visibilitychange'));
    };
  });
  const update = () => ({ supported: true, available: state.found, uiAvailable: state.found, apkAvailable: false,
    remoteUiVersion: '2.0.2', version: '2.0.2', reloadRequired: state.staged });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const path = url.pathname;
    if (path === '/') { state.loads++; return route.fulfill({ path: dist + 'index.html' }); }
    if (/^\/assets\/[\w.-]+$/.test(path)) return route.fulfill({ path: dist + path.slice(1) });
    if (path === '/api/host/events') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    const answers = {
      'info': () => ({ platform: 'android', build: 98, uiVersion: state.version }),
      'sync.status': () => ({ loggedIn: false, running: false }),
      'prefs.get': () => state.prefs,
      'prefs.set': () => Object.assign(state.prefs, route.request().postDataJSON()),
      'update.check': update, 'update.status': update,
      'update.apply': () => { state.applied++; state.staged = true; return { ...update(), applied: true }; },
    };
    if (path.startsWith('/api/host/')) return route.fulfill({ json: answers[path.slice(10)]?.() ?? {} });
    const respond = (type, data) =>
      route.fulfill({ body: Buffer.from(root.lookupType('anki.' + type).encode(data).finish()) });
    if (path === '/_anki/deckTree') return respond('decks.DeckTreeNode', { children: Array.from({ length: 12 }, (_, i) =>
      ({ deckId: i + 2, level: 1, name: 'D' + i, reviewCount: 1, totalIncludingChildren: 1,
        children: i ? [] : [{ deckId: 90, level: 2, name: 'C' }] })) });
    if (path === '/_anki/getCurrentDeck') return respond('decks.Deck', { id: 2 });
    if (path === '/_anki/setDeckCollapsed') {
      await state.hold;
      return respond('collection.OpChanges', {});
    }
    return route.abort();
  });
  await page.goto(origin + '/' + hash);
  await page.locator('.amgi-bottomnav').waitFor();
  await page.clock.runFor(1000);
  return state;
}
const idle = state => new Promise(done => setTimeout(done, 150)).then(() => state.page.locator('body').waitFor());
const see = (state, visible) => state.page.evaluate(visible => window.see(visible), visible);
/** Out of sight for a while, still hidden. */
async function away(state, ms = 6000) {
  await see(state, false);
  await state.page.clock.runFor(ms);
  await idle(state);
}
/** A long absence during which a return would find the update. */
async function find(state) {
  await see(state, false);
  await state.page.clock.runFor(31 * minute);
  state.found = true;
  await see(state, true);
  await state.page.locator('.amgi-update-banner').waitFor();
  await state.page.clock.runFor(100);
  await idle(state);
  assert.deepEqual([state.applied, state.loads], [1, 1], 'downloaded ahead, not applied under the finger');
}
async function close(state) {
  assert.deepEqual(state.errors, []);
  await state.context.close();
}

try {
  // Home, scrolled: applied once, at the same place, with one message on the next opening.
  {
    const state = await open();
    const { page } = state;
    await find(state);
    const main = page.locator('.amgi-main');
    await main.evaluate(el => { el.scrollTop = 200; });
    await page.clock.runFor(100);
    await see(state, false);
    await page.clock.runFor(2000);
    await idle(state);
    assert.equal(state.loads, 1, 'a glance at another app');
    const top = await main.evaluate(el => el.scrollTop);
    assert(top > 100);
    // The host serves the new screens to the next document but keeps offering them.
    state.version = '2.0.2';
    await page.clock.runFor(4000);
    await idle(state);
    assert.equal(state.loads, 2);
    await page.locator('.amgi-bottomnav').waitFor();
    await page.clock.runFor(5000);
    assert.equal(await page.locator('.amgi-toast').count(), 0);
    // Home reads its decks when it is seen, as at a launch.
    await see(state, true);
    await page.locator('.amgi-toast', { hasText: '2.0.2' }).waitFor();
    await page.locator('.amgi-deck-card-main').first().waitFor();
    await page.clock.runFor(100);
    assert.equal(await main.evaluate(el => el.scrollTop), top);
    assert.equal(new URL(page.url()).hash.replace('#/decks', ''), '');
    for (let i = 0; i < 3; i++) {
      await away(state, 40 * minute);
      await see(state, true);
      await idle(state);
    }
    assert.deepEqual([state.loads, state.applied], [2, 1], 'one reload for one version');
    await close(state);
  }

  // Each of these is somebody's work. The update stays in the banner.
  const work = {
    study: page => page.evaluate(() => { location.hash = '#/study/2'; }),
    edit: page => page.evaluate(() => { location.hash = '#/note/new'; }),
    statistics: page => page.evaluate(() => { location.hash = '#/stats'; }),
    sheet: async page => {
      await page.locator('.amgi-home-goal').first().click();
      await page.getByRole('dialog').waitFor();
    },
    text: page => page.locator('.amgi-deck-search input').fill('D'),
    picker: page => page.evaluate(() => {
      const input = Object.assign(document.createElement('input'), { type: 'file' });
      document.body.append(input);
      input.addEventListener('click', event => event.preventDefault());
      input.click();
    }),
  };
  for (const [name, start] of Object.entries(work)) {
    const state = await open();
    await find(state);
    await state.page.clock.runFor(1000);
    await start(state.page);
    await state.page.clock.runFor(500);
    await away(state, 40 * minute);
    await see(state, true);
    await idle(state);
    assert.equal(state.loads, 1, name);
    await close(state);
  }

  // A change that is still being stored goes first, and Home after studying waits for a long absence.
  {
    const state = await open();
    const { page } = state;
    await find(state);
    await page.clock.runFor(1000);
    let release;
    state.hold = new Promise(done => { release = done; });
    await page.locator('.amgi-deck-chevron').first().click();
    await away(state, 30_000);
    assert.equal(state.loads, 1, 'storing');
    release();
    await idle(state);
    await page.clock.runFor(11_000);
    await idle(state);
    assert.equal(state.loads, 2);
    await close(state);
  }
  for (const screen of ['#/study/2', '#/browse']) {
    const state = await open();
    const { page } = state;
    await find(state);
    await page.evaluate(screen => { location.hash = screen; }, screen);
    await page.clock.runFor(1000);
    await page.evaluate(() => { location.hash = '#/decks'; });
    await page.locator('.amgi-deck-card-main').first().waitFor();
    await away(state, 5 * minute);
    assert.equal(state.loads, 1, 'right after ' + screen);
    await page.clock.runFor(26 * minute);
    await idle(state);
    assert.equal(state.loads, 2);
    await close(state);
  }
  // Switched off: the banner only.
  {
    const state = await open();
    state.prefs['update.auto'] = false;
    await state.page.reload();
    await state.page.locator('.amgi-bottomnav').waitFor();
    await see(state, false);
    await state.page.clock.runFor(31 * minute);
    state.found = true;
    await see(state, true);
    await state.page.clock.runFor(1000);
    await idle(state);
    await away(state, 40 * minute);
    assert.deepEqual([state.loads, state.applied], [2, 0]);
    await close(state);
  }
  console.log('Automatic screen updates passed');
} finally {
  await browser.close();
}
