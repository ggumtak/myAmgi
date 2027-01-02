// From web with Chrome installed: TODAY_CHROME=1 npx vitest run src/ui/useSteadyTaps.chrome.test.ts
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Browser, CDPSession, Page } from 'playwright';

const ROW = 60;
const entry = `
  import { createRoot } from 'react-dom/client';
  import { useRef } from 'react';
  import { useSteadyTaps } from './useSteadyTaps';
  function Home({ state }) {
    const page = useRef(null);
    useSteadyTaps(page, state, true);
    return <div ref={page} id="page" />;
  }
  const root = createRoot(document.querySelector('.amgi-main'));
  window.show = state => root.render(<Home state={state} />);
`;

describe.runIf(import.meta.env.TODAY_CHROME)('tap guard in Chrome', () => {
  let browser: Browser, page: Page, touch: CDPSession, code: string;
  beforeAll(async () => {
    const [{ build }, { chromium }] = await Promise.all([import('../__tests__/browserBuild'), import('playwright')]);
    const out = await build({ stdin: { contents: entry, loader: 'tsx', resolveDir: 'src/ui' }, bundle: true,
      write: false, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } });
    code = out.outputFiles[0].text;
    browser = await chromium.launch({ channel: 'chrome' });
  }, 30000);
  afterAll(() => browser?.close());
  beforeEach(async () => {
    page = await browser.newPage({ viewport: { width: 360, height: 600 }, hasTouch: true });
    await page.setContent(`<style>body{margin:0}.amgi-main{height:600px;overflow:auto}#page{position:relative}
      button{display:block;width:100%;height:${ROW}px;border:0;padding:0}</style><main class="amgi-main"></main>`);
    await page.addScriptTag({ content: code });
    touch = await page.context().newCDPSession(page);
    await page.evaluate(() => {
      const w = window as any;
      w.taps = [];
      w.errors = [];
      addEventListener('error', e => w.errors.push(e.message));
      addEventListener('click', e => w.taps.push((e.target as Element).id));
      w.rows = (...ids: string[]) => {
        const box = document.querySelector('#list')!;
        const old = new Map(Array.from(box.children, e => [e.id, e]));
        box.replaceChildren(...ids.map(id => old.get(id) ?? Object.assign(document.createElement('button'), { id, textContent: id })));
      };
      w.show('on');
    });
    await page.locator('#page').waitFor({ state: 'attached' });
    await page.evaluate(() => {
      document.querySelector('#page')!.innerHTML = '<button id="top">top</button><div id="list"></div><div id="foot"></div>';
      (window as any).rows('a', 'b', 'c');
    });
    // The guard counts from the first paint, which a busy machine can delay.
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.waitForTimeout(400);
    return () => page.close();
  });

  const run = (fn: string) => page.evaluate(fn);
  const down = (row: number) => touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 100, y: (row + 0.5) * ROW }] });
  const up = () => touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const tap = async (row: number) => { await down(row); await up(); };
  const taps = async (count = 0) => {
    // An accepted click can arrive late on a busy machine. A dropped one never does.
    if (count) await page.waitForFunction(n => (window as any).taps.length >= n, count, { timeout: 2000 }).catch(() => {});
    await page.waitForTimeout(60);
    expect(await run('errors')).toEqual([]);
    return run('taps');
  };

  it('drops taps on what moved and keeps the rest', async () => {
    await run(`rows('new', 'a', 'b', 'c')`);
    await tap(2);
    await tap(0);
    expect(await taps(1)).toEqual(['top']);
    await page.waitForTimeout(350);
    await tap(2);
    expect(await taps(2)).toEqual(['top', 'a']);
  });

  it('protects a second try after a tap on the locked list', async () => {
    await run(`list.inert = true`);
    await tap(1);
    await page.waitForTimeout(150);
    await run(`rows('new', 'a', 'b', 'c'); list.inert = false`);
    await page.waitForTimeout(80);
    await tap(2);
    expect(await taps()).not.toContain('a');
  });

  it('treats an unlocked control as new even in the same place', async () => {
    await run(`list.inert = true`);
    await page.waitForTimeout(400);
    await run(`list.inert = false`);
    await tap(1);
    expect(await taps()).toEqual([]);
    await page.waitForTimeout(350);
    await tap(1);
    expect(await taps(1)).toEqual(['a']);
  });

  it('judges a press by when it began, and drops one that ends elsewhere', async () => {
    await run(`rows('new', 'a', 'b', 'c')`);
    await page.waitForTimeout(80);
    await down(2);
    await run(`document.querySelector('#top').style.height = '66px'`);
    await page.waitForTimeout(80);
    await up();
    expect(await taps()).toEqual([]);
    await page.waitForTimeout(400);
    await down(2);
    await run(`rows('more', 'new', 'a', 'b', 'c')`);
    await up();
    expect(await taps()).toEqual([]);
  });

  // Ten controls fill the screen exactly, so without its footer that page no longer scrolls.
  it.each(['abcdefghijklmnop', 'abcdefghi'])('sees the page slide when it gets shorter at its end: %s', async ids => {
    await run(`rows(...'${ids}'); foot.style.height = '60px'; document.querySelector('.amgi-main').scrollTop = 9999`);
    await page.waitForTimeout(400);
    await run(`foot.style.height = 0`);
    await page.waitForTimeout(50);
    await tap(5);
    expect(await taps()).toEqual([]);
    await page.waitForTimeout(350);
    await tap(5);
    expect(await taps(1)).toHaveLength(1);
  });

  it('keeps a pinned row live while the page scrolls under it', async () => {
    await run(`rows(...'abcdefghijklmnop'); foot.innerHTML = '<button id="next">next</button>';
      foot.dataset.pinned = ''; foot.style.cssText = 'position:sticky;bottom:0'`);
    await page.waitForTimeout(400);
    // The scroll moves the row within the page. The clock then has everything measured again.
    await run(`document.querySelector('.amgi-main').scrollTop = 120; document.querySelector('#top').textContent = '0:01'`);
    await page.waitForTimeout(80);
    await tap(9);
    expect(await taps(1)).toEqual(['next']);
    // A button that takes the place of another one in the row is still new.
    await run(`foot.innerHTML = '<button id="check">check</button>'`);
    await page.waitForTimeout(50);
    await tap(9);
    expect(await taps()).toEqual(['next']);
    await page.waitForTimeout(350);
    await tap(9);
    expect(await taps(2)).toEqual(['next', 'check']);
  });

  it('lets keyboard clicks through', async () => {
    await run(`rows('new', 'a'); a.click()`);
    expect(await taps(1)).toEqual(['a']);
  });
});
