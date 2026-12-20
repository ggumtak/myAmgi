// From web with the desktop engine and Chrome installed:
// TODAY_CHROME=1 npx vitest run --configLoader native src/__tests__/ankiRpc.test.ts -t 'fills the word quota'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import root from '../src/anki/generated/anki-json.js';

// Bundle the current sources in memory. Desktop has no Pro ledger, so count
// calls at the reviewer boundary and leave the production settlement path intact.
export async function studyWords({ baseUrl, headers }) {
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
          'const game = useStudyGame() ?? { settle: () => window.settlements++ };');
        return { contents, loader: path.endsWith('.cjs') ? 'js' : path.split('.').at(-1) };
      });
    } }],
  });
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
    await page.route(baseUrl + '/index.html', r => r.fulfill({ contentType: 'text/html',
      body: '<div id="root"></div><script>window.settlements=0</script><script type="module" src="/main.js"></script>' }));
    await page.route(baseUrl + '/main.js', r => r.fulfill({ contentType: 'application/javascript', body: output.outputFiles[0].text }));
    await page.goto(baseUrl + '/index.html#/jlpt');
    const start = page.getByRole('button', { name: /^오늘 공부( 이어하기)?$/ });
    await start.click();
    async function grade(rating = 'easy') {
      await page.locator('.amgi-show-answer-btn').click();
      await page.locator('.amgi-rate-' + rating).click();
    }
    const word = name => page.frameLocator('iframe').first().locator('body').filter({ hasText: name }).waitFor();
    const counts = page.locator('.amgi-study-count');
    await grade('again');
    await page.locator('.amgi-study-count--review.is-current').filter({ hasText: '복습2' }).waitFor();
    assert.deepEqual(await counts.allTextContents(), ['새25', '학습1', '복습2']);
    await grade();
    await grade();
    await page.locator('.amgi-study-count--learn.is-current').waitFor();
    assert.deepEqual(await counts.allTextContents(), ['새25', '학습1', '복습0']);
    await grade();
    await word('W01');
    await page.keyboard.press('-');
    await word('W02');
    assert.equal(await page.locator('.amgi-study-goal-count').textContent(), '3/28');
    assert.equal(await page.locator('.amgi-study-count').first().textContent(), '새25');
    for (let i = 0; i < 24; i++) await grade();
    await word('W26');
    assert.equal(await page.locator('.amgi-study-goal-count').textContent(), '27/28');
    assert.equal(await page.evaluate(() => window.settlements), 0);
    await grade('again');
    await page.locator('.amgi-study-count--learn.is-current').waitFor();
    assert.deepEqual(await counts.allTextContents(), ['새0', '학습1', '복습0']);
    assert.equal(await page.evaluate(() => window.settlements), 0);
    await grade();
    await page.getByText('오늘 끝', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.settlements), 1);
    await page.getByRole('button', { name: '오늘의 JLPT로' }).click();
    await page.getByText('오늘 카드 공부를 마쳤어요.').waitFor();
    assert.match(await page.locator('[data-course="새 단어"]').innerText(), /25 \/ 25개/);
    assert.equal(await page.locator('.jlpt-breakdown').count(), 0);
    assert.equal(await start.count(), 0);
    assert.equal(await page.evaluate(() => window.settlements), 1);
  } finally { await browser.close(); }
}
