// The undo button of a toast takes back what the toast names, or says that it cannot.
// TODAY_CHROME=1 npx vitest run --configLoader native src/__tests__/ankiRpc.test.ts -t 'takes back only what its toast names'
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { bundle } from './today-study.mjs';

export async function undoToasts({ baseUrl, headers, deck, add, state, status, flag }) {
  const main = await bundle();
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ extraHTTPHeaders: headers, viewport: { width: 400, height: 820 } });
    page.setDefaultTimeout(5000);
    await page.route(baseUrl + '/index.html', r => r.fulfill({ contentType: 'text/html',
      body: '<div id="root"></div><script type="module" src="/main.js"></script>' }));
    await page.route(baseUrl + '/main.js', r => r.fulfill({ contentType: 'application/javascript', body: main }));
    const shown = text => page.frameLocator('iframe').first().locator('body').filter({ hasText: text }).waitFor();
    const button = page.locator('.amgi-toast-action');
    const none = page.getByText('되돌릴 수 있는 작업이 없습니다.');
    let n = 0;
    // Three new notes in front of a fresh screen.
    async function open() {
      const names = [`note ${++n}a`, `note ${n}b`, `note ${n}c`];
      const ids = await add(names);
      await page.goto('about:blank');
      await page.goto(baseUrl + '/index.html#/study/' + deck);
      await shown(names[0]);
      await page.waitForTimeout(350); // A tap right after the first card appears is dropped.
      return { names, ids };
    }
    const menu = async name => {
      await page.getByRole('button', { name: '학습 메뉴' }).click();
      await page.getByRole('dialog').getByText(name, { exact: true }).click();
    };
    const confirm = name => page.getByRole('dialog').getByRole('button', { name, exact: true }).click();

    const hide = { '-': -3, '=': -3, '@': -1, '!': -1 };
    for (const [key, queue] of Object.entries(hide)) {
      const { names, ids } = await open();
      await page.keyboard.press(key);
      await shown(names[1]);
      assert.equal((await state(ids[0])).queue, queue);
      await button.click();
      await shown(names[0]);
      assert.equal((await state(ids[0])).queue, 0);
    }

    // Something newer was done on the next card.
    const later = {
      grade: async () => {
        await page.locator('.amgi-show-answer-btn').click();
        await page.keyboard.press('4');
        await page.locator('.amgi-show-answer-btn').waitFor();
      },
      star: () => page.getByRole('button', { name: '별표 표시', exact: true }).click(),
      flag: async () => {
        await page.getByRole('button', { name: '학습 메뉴' }).click();
        await page.locator('.amgi-study-flag-dot-btn').nth(1).click();
      },
      due: async () => { await menu('복습 날짜 지정'); await confirm('적용'); },
      reset: async () => { await menu('처음부터 다시'); await confirm('처음부터 다시'); },
      delete: async () => {
        await menu('노트 삭제');
        await page.getByText('실수로 삭제해도 위쪽 되돌리기로 되살릴 수 있어요.').waitFor();
        await page.waitForTimeout(450);
        await confirm('삭제');
      },
    };
    for (const [name, act] of Object.entries(later)) {
      const { names, ids } = await open();
      await page.keyboard.press('@');
      await shown(names[1]);
      const { lastStep } = await status();
      await act();
      for (let i = 0; i < 40 && (await status()).lastStep === lastStep; i++) await page.waitForTimeout(50);
      const before = [await state(ids[0]), await state(ids[1]), await status()];
      assert.notEqual(before[2].lastStep, lastStep, name);
      await button.first().click();
      await none.waitFor();
      assert.deepEqual([await state(ids[0]), await state(ids[1]), await status()], before, name);
      // The button on top still takes back the newest one.
      if (name !== 'grade') continue;
      await page.locator('.amgi-study-top-btn[aria-label="되돌리기"]').click();
      await shown(names[1]);
      assert.deepEqual([(await state(ids[0])).queue, (await state(ids[1])).reps], [-1, 0]);
    }

    // Two hides: only the newer toast works, and then the older one again does not.
    const { names, ids } = await open();
    await page.keyboard.press('-');
    await shown(names[1]);
    await page.keyboard.press('@');
    await button.nth(1).waitFor();
    await button.first().click();
    await none.waitFor();
    assert.deepEqual([(await state(ids[0])).queue, (await state(ids[1])).queue], [-3, -1]);
    await button.last().click();
    await shown(names[1]);
    assert.deepEqual([(await state(ids[0])).queue, (await state(ids[1])).queue], [-3, 0]);

    // Another screen is open by now.
    await page.keyboard.press('-');
    await button.waitFor();
    const before = await status();
    await page.evaluate(() => { location.hash = '#/decks'; });
    await page.locator('.amgi-show-answer-btn').waitFor({ state: 'detached' });
    await button.last().click();
    await none.waitFor();
    assert.deepEqual([(await state(ids[1])).queue, await status()], [-3, before]);

    // 찾아보기: many cards at once, then one card's preview. `flag` is written behind the toast's back.
    const late = page.getByText('그 뒤에 바뀐 내용이 있어 여기서는 되돌릴 수 없어요.');
    const browse = async () => {
      const made = await add([`note ${++n}a`, `note ${n}b`]);
      await page.goto('about:blank');
      await page.goto(baseUrl + '/index.html#/browse?q=' + encodeURIComponent('did:' + deck));
      await page.getByText(`note ${n}a`).first().waitFor();
      return made;
    };
    const change = {
      many: async () => {
        await page.getByRole('button', { name: '선택', exact: true }).click();
        await page.getByRole('button', { name: '모두 선택', exact: true }).click();
        await page.waitForTimeout(350);
        await page.getByRole('region', { name: '선택 항목 일괄 작업' }).getByText('깃발', { exact: true }).click();
        await page.waitForTimeout(350);
        await page.getByRole('dialog').getByText('3 초록').click();
      },
      one: async () => {
        await page.getByText(`note ${n}a`).first().click();
        await page.waitForTimeout(500);
        await page.getByRole('button', { name: '카드 작업' }).click();
        await page.waitForTimeout(350);
        await page.getByText('일시중단', { exact: true }).click();
      },
    };
    for (const [name, act] of Object.entries(change)) for (const newer of [false, true]) {
      const [id] = await browse();
      const start = await state(id);
      await act();
      await button.last().waitFor();
      const changed = await state(id);
      assert.notDeepEqual(changed, start, name);
      if (newer) await flag(id, 5);
      const step = await status();
      await button.last().click();
      await (newer ? late : page.getByText('되돌렸습니다.', { exact: true })).waitFor();
      assert.deepEqual(await state(id), newer ? { ...changed, flags: 5 } : start, name);
      if (newer) assert.deepEqual(await status(), step, name);
    }
  } finally { await browser.close(); }
}
