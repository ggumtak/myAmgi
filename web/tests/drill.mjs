// The daily practice of verb forms and particles, from the row on the 오늘 page to the answers in the collection.
// TODAY_CHROME=1 npx vitest run --configLoader native src/__tests__/ankiRpc.test.ts -t 'practises the forms'
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import root from '../src/anki/generated/anki-json.js';
import { bundle } from './today-study.mjs';

export async function drill({ baseUrl, headers, log, stored }) {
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
    const open = async (hash = '#/jlpt') => { await page.goto('about:blank'); await page.goto(baseUrl + '/index.html' + hash); };
    const row = page.locator('.jlpt-task').filter({ hasText: '활용·조사 연습' });
    const sheet = page.getByRole('dialog', { name: '활용·조사 연습' });
    const choices = sheet.locator('.jlpt-q-choice');
    const next = sheet.locator('footer button');
    const settle = () => page.waitForTimeout(350); // Buttons that just appeared take no tap for 300 ms.
    /** Enter held down where the focus is. The first one is a press, the others are repeats. */
    async function hold(times) {
      for (let i = 0; i < times; i++) { await page.keyboard.down('Enter'); await page.waitForTimeout(80); }
      await page.keyboard.up('Enter');
    }
    /** Answers the question on screen and tells whether the choice was right. */
    async function answer(at) {
      await settle();
      // Particles have three choices or four, and the recording comes only after the answer.
      const blank = await sheet.getByRole('img', { name: '빈칸' }).count();
      const count = await choices.count();
      assert.ok(blank ? count === 3 || count === 4 : count === 4, String(count));
      assert.equal(await sheet.getByRole('button', { name: '문장 듣기' }).count(), 0);
      assert.equal(await next.isDisabled(), true);
      at %= count;
      await choices.nth(at).click();
      assert.equal(await sheet.getByRole('button', { name: '문장 듣기' }).count(), blank);
      const right = await choices.nth(at).getAttribute('data-answer') === 'right';
      await sheet.getByText(right ? '맞았어요' : '틀렸어요', { exact: true }).waitFor();
      assert.equal(await sheet.locator('[data-answer="right"]').count(), 1);
      // A second tap changes nothing.
      assert.equal(await choices.first().isDisabled(), true);
      return right;
    }

    await open();
    await row.getByText('배운 동사 형태 바꾸기와 조사 고르기').waitFor();
    await settle();
    const start = row.getByRole('button', { name: '활용·조사 연습 시작' });
    // The rest of a double tap lands on a choice or beside the sheet. It answers and closes nothing.
    await start.dblclick({ delay: 20 });
    await sheet.getByText('1 / 10', { exact: true }).waitFor();
    await page.waitForTimeout(200);
    assert.equal(await sheet.locator('[data-answer]').count(), 0);
    // A digit typed into something on top is not an answer.
    await settle();
    await page.evaluate(() => {
      const input = document.body.appendChild(document.createElement('input'));
      input.focus();
    });
    await page.keyboard.press('3');
    assert.equal(await sheet.locator('[data-answer]').count(), 0);
    await page.evaluate(() => document.querySelector('body > input').remove());
    const results = [];
    // A sync holds the collection all the while. This device keeps the answers without it.
    let free;
    const held = new Promise(done => { free = done; });
    const engine = async r => { await held; await r.fallback(); };
    await page.route(baseUrl + '/_anki/**', engine);
    for (let i = 0; i < 4; i++) {
      await sheet.getByText(`${i + 1} / 10`, { exact: true }).waitFor();
      results.push(await answer(i));
      await next.click();
    }
    await page.waitForTimeout(200);
    assert.equal((await stored()).length, 4);
    assert.equal((await log()).length, 0);
    free();
    await page.unroute(baseUrl + '/_anki/**', engine);
    // Closed halfway, the day goes on where it was, also after a restart.
    await sheet.getByRole('button', { name: '닫기' }).click();
    await row.getByText('10개 중 4개 풀었어요').waitFor();
    await open();
    await row.getByText('10개 중 4개 풀었어요').waitFor();
    assert.equal((await log()).length, 4);
    // The link at the end of a session opens it by itself, once.
    await open('#/jlpt?practice=drill');
    await sheet.getByText('5 / 10', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => location.hash), '#/jlpt');
    for (let i = 4; i < 10; i++) {
      await sheet.getByText(`${i + 1} / 10`, { exact: true }).waitFor();
      results.push(await answer(i % 4));
      await next.click();
    }
    // What was missed in this sitting comes back once and is not counted.
    const again = results.slice(4).filter(right => !right).length;
    for (let i = 0; i < again; i++) {
      await sheet.getByText(`다시 풀기 ${i + 1} / ${again}`, { exact: true }).waitFor();
      await answer(0);
      // Neither the rest of a double tap on the last one nor Enter held down on it starts ten more.
      if (i % 2) await next.dblclick({ delay: 20 });
      else await hold(i + 1 < again ? 1 : 8);
    }
    await sheet.getByText('10문제를 모두 풀었어요').waitFor();
    const right = results.filter(Boolean).length;
    if (right < 10) await sheet.getByText(`처음에 10개 중 ${right}개를 맞혔어요.`).waitFor();
    const saved = await log();
    assert.deepEqual(saved.map(r => !!r[4]), results);
    assert.equal(new Set(saved.map(r => r[0])).size, 10);
    // Four of ten are particles, and two of the six after the restart.
    assert.ok(saved.filter(r => r[2] >= 100).length >= 2, JSON.stringify(saved));
    await settle();
    await sheet.getByRole('button', { name: '닫기' }).last().click();
    await row.getByText(`한 번에 ${right}/10 정답`).waitFor();
    // Keys: a number answers, Enter goes on. Held down, it does not run past the explanation.
    await settle();
    await row.getByRole('button', { name: '활용·조사 연습 더 풀기' }).click();
    await settle();
    await choices.nth(1).focus();
    await hold(8);
    await sheet.locator('.jlpt-drill-why[data-correct]').waitFor();
    await sheet.getByText('1 / 10', { exact: true }).waitFor();
    await page.keyboard.press('Enter');
    await sheet.getByText('2 / 10', { exact: true }).waitFor();
    await settle();
    await page.keyboard.press('2');
    await sheet.locator('.jlpt-drill-why[data-correct]').waitFor();
    // Leaving for another page ends the round. Coming back soon does not open it again.
    await page.evaluate(() => { location.hash = '#/decks'; });
    await page.locator('.jlpt-page').waitFor({ state: 'detached' });
    await page.evaluate(() => { location.hash = '#/jlpt'; });
    await row.waitFor();
    await settle();
    assert.equal(await sheet.count(), 0);
    assert.equal((await log()).length, 12);
  } finally { await browser.close(); }
}
