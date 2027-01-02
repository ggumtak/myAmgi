// From web with Chrome installed: TODAY_CHROME=1 npx vitest run src/components/shared/ConfirmDelete.chrome.test.ts
import { expect, it } from 'vitest';

const entry = `
  import { createRoot } from 'react-dom/client';
  import { flushSync } from 'react-dom';
  import { ConfirmDelete } from './ConfirmDelete';
  let now = 5000;
  performance.now = () => now;
  window.wait = ms => { now += ms; };
  window.answers = 0;
  const root = createRoot(document.querySelector('#app'));
  window.show = open => flushSync(() => root.render(
    <ConfirmDelete open={open} title="t" body="b" action="delete" onCancel={() => {}} onConfirm={() => { window.answers++; }} />));
  window.tap = () => { [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'delete').click(); return window.answers; };
`;

it.runIf(import.meta.env.TODAY_CHROME)('does not take the second tap of a double tap as the answer', async () => {
  const [{ build }, { chromium }] = await Promise.all([import('../../__tests__/browserBuild'), import('playwright')]);
  const out = await build({ stdin: { contents: entry, loader: 'tsx', resolveDir: 'src/components/shared' }, bundle: true,
    write: false, jsx: 'automatic', loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' } });
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
    await page.setContent('<div id="app"></div>');
    await page.addScriptTag({ content: out.outputFiles[0].text });
    const run = (code: string) => page.evaluate(code);
    expect(await run('show(true); wait(250); tap()')).toBe(0);
    expect(await run('wait(200); tap()')).toBe(1);
    // Each opening starts its own wait.
    await run('show(false); wait(1000); show(true)');
    expect(await run('wait(250); tap()')).toBe(1);
    expect(await run('wait(200); tap()')).toBe(2);
  } finally {
    await browser.close();
  }
}, 30000);
