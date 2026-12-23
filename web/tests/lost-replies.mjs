// The engine or the host stores a change, but its reply never reaches the page.
// TODAY_CHROME=1 npx vitest run --configLoader native src/__tests__/ankiRpc.test.ts -t 'never stores a record twice'
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import root from '../src/anki/generated/anki-json.js';
import { bundle } from './today-study.mjs';

export async function lostReplies({ baseUrl, headers, deck, host, add, read, change, find, reviews, mature }) {
  const main = await bundle();
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ extraHTTPHeaders: headers, viewport: { width: 400, height: 820 } });
    page.setDefaultTimeout(5000);
    await page.route(baseUrl + '/_anki/getConfigJson', r => {
      const key = root.lookupType('anki.generic.String').decode(r.request().postDataBuffer()).val;
      if (key !== 'myamgi.jlpt.v1') return r.continue();
      const json = Buffer.from(JSON.stringify({ level: 'N3', examDate: '2099-07-04' }));
      return r.fulfill({ body: Buffer.from(root.lookupType('anki.generic.Json').encode({ json }).finish()) });
    });
    await page.route(baseUrl + '/index.html', r => r.fulfill({ contentType: 'text/html',
      body: '<div id="root"></div><script type="module" src="/main.js"></script>' }));
    await page.route(baseUrl + '/main.js', r => r.fulfill({ contentType: 'application/javascript', body: main }));
    const open = async hash => { await page.goto('about:blank'); await page.goto(baseUrl + '/index.html' + hash); };
    const sent = {};
    // The next `count` calls of a method are carried out without an answer.
    async function lose(path, count, match = () => true) {
      sent[path] = 0;
      await page.route(baseUrl + path, async r => {
        if (!match(r.request().postData() ?? '')) return r.fallback();
        sent[path]++;
        if (count-- <= 0) return r.fallback();
        await r.fetch();
        return r.abort();
      });
    }
    const shown = text => page.frameLocator('iframe').first().locator('body').filter({ hasText: text }).waitFor();
    const lost = () => page.getByText('연결이 잠시 끊겨').waitFor();
    async function grade(key) {
      await page.locator('.amgi-show-answer-btn').click();
      await page.keyboard.press(key);
    }

    // Again on a learning card at its first step changes nothing that the engine checks,
    // so without FSRS it takes the same grade a second time.
    const first = await add('card 1');
    await open('#/study/' + deck);
    await shown('card 1');
    await page.waitForTimeout(350); // A tap right after the first card appears is dropped.
    await grade('1');
    await page.locator('.amgi-study-count--learn.is-current').waitFor();
    await lose('/_anki/answerCard', 1);
    await grade('1');
    await lost();
    await shown('card 1');
    for (const key of ['1', '1']) await page.keyboard.press(key);
    await page.waitForTimeout(300);
    assert.deepEqual([sent['/_anki/answerCard'], await reviews(first)], [1, 2]);

    // Undo: the card it brought back is on screen before anything else can be undone.
    await add('card 2');
    await add('card 3');
    await open('#/study/' + deck);
    for (const n of [2, 3]) {
      await shown('card ' + n);
      await page.waitForTimeout(350);
      await grade('4');
    }
    await shown('card 1');
    await lose('/_anki/undo', 1);
    await page.keyboard.press('u');
    await lost();
    await shown('card 3');
    assert.equal(sent['/_anki/undo'], 1);
    assert.equal(await reviews((await find('"card 2"'))[0]), 1);

    // Buttons name the interval that will be stored, also when it changed after the card was prepared.
    const prepared = await add('card 4');
    await open('#/study/' + deck);
    await shown('card 3');
    await page.waitForTimeout(500);
    await mature(prepared);
    await grade('4');
    await shown('card 4');
    await page.locator('.amgi-show-answer-btn').click();
    assert.match(await page.locator('.amgi-rate-good').innerText(), /달/);

    // The editor keeps what changed elsewhere and takes no input while it is saving.
    const note = await add('front');
    await open('#/browse');
    await page.evaluate(id => { location.hash = '#/note/' + id; }, note);
    const box = page.locator('[contenteditable=true]');
    await box.first().waitFor();
    await change(note, ['front', 'from the PC'], ['new']);
    await box.first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' mine');
    let go;
    const held = new Promise(done => { go = done; });
    await page.route(baseUrl + '/_anki/updateNotes', async r => { await held; await r.continue(); });
    await page.keyboard.press('Control+s');
    await page.locator('.amgi-editor-form-pane[inert]').waitFor();
    await page.keyboard.type('late');
    assert.equal(await box.first().textContent(), 'front mine');
    go();
    await page.waitForFunction(() => location.hash.startsWith('#/browse'));
    assert.deepEqual(await read(note), { fields: ['front mine', 'from the PC'], tags: ['new'] });

    await page.unroute(baseUrl + '/_anki/updateNotes');

    // An edit that was stored without an answer can still be taken back. The focus stays in the form.
    await page.evaluate(id => { location.hash = '#/note/' + id; }, note);
    await box.first().waitFor();
    await box.first().click();
    await page.keyboard.press('End');
    await page.keyboard.type('X');
    await lose('/_anki/updateNotes', 1);
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => !document.querySelector('.amgi-editor-form-pane[inert]') &&
      document.activeElement?.isContentEditable);
    assert.equal((await read(note)).fields[0], 'front mineX');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => location.hash.startsWith('#/browse'));
    assert.equal((await read(note)).fields[0], 'front mine');

    // A new note is added once.
    await page.unroute(baseUrl + '/_anki/updateNotes');
    await page.evaluate(() => { location.hash = '#/note/new'; });
    await box.first().click();
    await page.keyboard.type('added once');
    await lose('/_anki/addNote', 1);
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => !document.querySelector('.amgi-editor-form-pane[inert]') &&
      document.activeElement?.isContentEditable);
    assert.equal((await find('"added once"')).length, 1);
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => !document.querySelector('[contenteditable=true]').textContent);
    assert.equal((await find('"added once"')).length, 1);

    // One form is one record, also when it is sent twice.
    const journal = async (key, kind) => (await host.prefsGet())[key]?.records[kind] ?? [];
    const jlpt = async () => {
      await open('#/jlpt');
      await page.locator('.jlpt-launch').first().waitFor();
      // A tap within 300 ms of the page appearing is dropped (useSteadyTaps).
      await page.waitForTimeout(350);
    };
    await jlpt();
    await page.getByRole('button', { name: '실전', exact: true }).click();
    await page.getByRole('button', { name: '모의고사 기록하기', exact: true }).first().click();
    for (const i of [0, 1, 2]) {
      await page.locator(`[name=correct${i}]`).fill('10');
      await page.locator(`[name=total${i}]`).fill('20');
    }
    await lose('/api/host/prefs.set', 1, body => body.includes('jlpt.mock.v1'));
    const save = page.getByRole('button', { name: '기록 저장', exact: true });
    await save.click();
    await page.getByText('저장하지 못했어요. 다시 시도해 주세요.').waitFor();
    assert.equal((await journal('jlpt.mock.v1', 'mocks')).length, 1);
    await save.click();
    await save.waitFor({ state: 'detached' });
    assert.equal((await journal('jlpt.mock.v1', 'mocks')).length, 1);
    await page.unroute(baseUrl + '/api/host/prefs.set');

    // Neither is an answer to one question. The next set may start with that question again.
    const attempts = async () => Object.values((await host.prefsGet())['jlpt.attempts.v1']?.months ?? {}).flat().length;
    await open('#/jlpt/questions');
    await page.getByRole('button', { name: '연습 시작하기' }).click();
    const unknown = page.getByRole('button', { name: '모르겠어요', exact: true });
    await unknown.waitFor();
    // A tap on a button that has only just appeared does not count.
    await page.waitForTimeout(350);
    await lose('/api/host/prefs.set', 1, body => body.includes('jlpt.attempts.v1'));
    await unknown.click();
    await page.getByText('풀이 기록을 저장하지 못했어요.').waitFor();
    assert.equal(await attempts(), 1);
    await unknown.click();
    await unknown.waitFor({ state: 'detached' });
    assert.equal(await attempts(), 1);
    await page.unroute(baseUrl + '/api/host/prefs.set');

    // A session that ended yesterday belongs to yesterday, whenever its form is filled in.
    // A press this soon after the sheet or its form opens is dropped as the rest of a double tap.
    const settled = () => page.waitForTimeout(650);
    await jlpt();
    await page.locator('.jlpt-launch', { hasText: '독해' }).click();
    await settled();
    await page.getByRole('button', { name: '마치고 시간 입력', exact: true }).click();
    await settled();
    await save.waitFor();
    // The form opens before the end of the timer is stored.
    let timer;
    do timer = (await host.prefsGet())['jlpt.timer.v1']; while (!timer.end);
    const day = 86400000;
    await host.prefsSet({ 'jlpt.timer.v1': { ...timer, start: timer.start - day, end: timer.end - day } });
    await jlpt();
    await page.locator('.jlpt-launch', { hasText: '기록 이어 쓰기' }).click();
    await settled();
    // Stored without an answer, and the app cannot look either: the form comes back and is sent again.
    await lose('/api/host/prefs.set', 1, body => body.includes('jlpt.practice.v1'));
    let blind = true;
    await page.route(baseUrl + '/api/host/prefs.get', r => blind && sent['/api/host/prefs.set'] ? r.abort() : r.fallback());
    await save.click();
    await page.waitForTimeout(1500);
    assert.equal((await journal('jlpt.practice.v1', 'sessions')).length, 1);
    blind = false;
    await host.prefsSet({ 'jlpt.timer.v1': { ...timer, start: timer.start - day, end: timer.end - day } });
    await jlpt();
    await page.locator('.jlpt-launch', { hasText: '기록 이어 쓰기' }).click();
    await settled();
    await save.click();
    await save.waitFor({ state: 'detached' });
    assert.equal((await journal('jlpt.practice.v1', 'sessions')).length, 1);
    const [session] = await journal('jlpt.practice.v1', 'sessions');
    const [mock] = await journal('jlpt.mock.v1', 'mocks');
    assert.equal(Date.parse(mock.day) - Date.parse(session.day), day);

    // A refused save leaves the open form as it was filled in.
    await jlpt();
    await page.getByRole('button', { name: '청해 교재 추가', exact: true }).click();
    await page.locator('[name=title]').fill('A');
    await page.locator('[name=total]').fill('10');
    await page.getByRole('button', { name: '저장', exact: true }).click();
    await page.locator('.jlpt-launch', { hasText: '청해 시작A' }).click();
    await settled();
    await page.getByRole('button', { name: '마치고 시간 입력', exact: true }).click();
    await settled();
    const yes = page.getByRole('button', { name: '다 끝냈어요', exact: true });
    const reason = page.getByRole('dialog').getByRole('button', { name: '어휘', exact: true });
    await yes.click();
    await reason.click();
    for (const [name, value] of [['minutes', '33'], ['correct', '4'], ['total', '5']]) await page.locator(`[name=${name}]`).fill(value);
    const refuse = r => r.request().postData()?.includes('jlpt.practice.v1') ? r.fulfill({ status: 500, body: '' }) : r.fallback();
    await page.route(baseUrl + '/api/host/prefs.set', refuse);
    await save.click();
    await page.getByText('잠시 문제가 생겼어요. 다시 시도해 주세요.').waitFor();
    for (const [name, value] of [['minutes', '33'], ['correct', '4'], ['total', '5']]) assert.equal(await page.locator(`[name=${name}]`).inputValue(), value);
    for (const button of [yes, reason]) assert.equal(await button.getAttribute('aria-pressed'), 'true');
    await page.unroute(baseUrl + '/api/host/prefs.set', refuse);
    await save.click();
    await save.waitFor({ state: 'detached' });
    const [heard] = (await journal('jlpt.practice.v1', 'sessions')).filter(s => s.skill === 'listening');
    assert.deepEqual([heard.minutes, heard.correct, heard.total], [33, 4, 5]);
    assert.equal((await journal('jlpt.practice.v1', 'books'))[0].current, 2);
  } finally { await browser.close(); }
}
