// The cards that keep failing: the row on the 오늘 page, the list and a round of practice.
// TODAY_CHROME=1 npx vitest run --configLoader native src/__tests__/ankiRpc.test.ts -t 'gathers the cards'
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import root from '../src/anki/generated/anki-json.js';
import { bundle } from './today-study.mjs';

export async function hard({ baseUrl, headers }, total) {
  const main = await bundle();
  const size = Math.min(5, total);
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
    const answers = [];
    page.on('request', r => { if (/answerCard|setSchedulingStates|buryOrSuspend|updateCards/i.test(r.url())) answers.push(r.url()); });
    await page.goto(baseUrl + '/index.html#/jlpt');
    const row = page.locator('.jlpt-task').filter({ hasText: '자주 틀리는 카드' });
    const sheet = page.getByRole('dialog', { name: '자주 틀리는 카드' });
    const button = name => sheet.getByRole('button', { name, exact: true });
    const settle = () => page.waitForTimeout(350); // Buttons that just appeared take no tap for 300 ms.
    await row.getByText(`${total}장 모아뒀어요`).waitFor();
    await settle();

    await row.getByRole('button', { name: '목록 보기' }).click();
    const lines = sheet.locator('.jlpt-hard-list li');
    assert.equal(await lines.count(), total);
    await settle();
    await lines.first().getByRole('button').click();
    await sheet.locator('iframe').waitFor();
    // Back goes to the list, not out of it.
    await settle();
    await page.keyboard.press('Escape');
    await lines.first().waitFor();
    await settle();

    // A card that cannot be read is neither answered nor called missing. It can be read again or left out.
    await page.route(baseUrl + '/_anki/renderExistingCard', r => r.fulfill({ status: 409, body: 'busy' }));
    // The rest of a double tap does not show the answer.
    await button('연습하기').dblclick({ delay: 20 });
    await sheet.getByText(`0/${size} 완료`).waitFor();
    await sheet.getByText('카드를 불러오지 못했어요.').waitFor();
    await settle();
    assert.equal(await button('답 보기').count(), 0);
    await button('건너뛰기').click();
    await sheet.getByText(`0/${size - 1} 완료`).waitFor();
    await page.unroute(baseUrl + '/_anki/renderExistingCard');
    await sheet.getByText('카드를 불러오지 못했어요.').waitFor();
    await button('다시 시도').click();
    await button('답 보기').waitFor();
    await settle();
    await sheet.getByRole('button', { name: '닫기' }).click();
    await row.getByRole('button', { name: '자주 틀리는 카드 연습하기' }).click();
    await sheet.getByText(`0/${size} 완료`).waitFor();
    await page.waitForTimeout(200);
    await settle();
    await button('답 보기').click();
    await settle();
    await button('아직이에요').click();
    for (let i = 1; i < size; i++) {
      await settle();
      await button('답 보기').click();
      await settle();
      await button('알아요').click();
      await sheet.getByText(`${i}/${size} 완료`).waitFor();
    }
    await sheet.getByText('다시 나온 카드').waitFor();
    // A mark that could not be saved still counts in this sitting.
    await page.route(baseUrl + '/api/host/prefs.set', r => r.fulfill({ status: 500, body: '{}' }));
    // Enter alone goes on: show, know.
    await settle();
    await page.keyboard.press('Enter');
    await button('알아요').waitFor();
    await settle();
    await page.keyboard.press('Enter');
    await sheet.getByText(`${size}장 모두 연습했어요`).waitFor();
    await settle();
    await button('끝내기').click();
    await row.getByText('오늘 연습을 마쳤어요').waitFor();
    await row.getByRole('button', { name: '목록 보기' }).click();
    assert.equal(await sheet.getByText('오늘 연습함').count(), size);
    assert.deepEqual(answers, []);
  } finally { await browser.close(); }
}
