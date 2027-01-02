// From web with Chrome installed: TODAY_CHROME=1 npx vitest run src/components/editor/keepHtml.chrome.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';

const entry = `
  import { createRoot } from 'react-dom/client';
  import { createRef, useState } from 'react';
  import { flushSync } from 'react-dom';
  import { ToastProvider } from '../../ui/Toast';
  import { RichFieldInput, displayedFieldHtml } from './RichFieldInput';
  import { keepHtml } from './keepHtml';
  const root = createRoot(document.querySelector('#root'));
  const field = createRef();
  function Field({ value }) {
    const [now, setNow] = useState(value);
    window.stored = now;
    return <ToastProvider><RichFieldInput ref={field} index={0} label="F" value={now} htmlMode={false}
      onToggleHtmlMode={() => {}} focused onFocus={() => {}} onChange={(_, v) => flushSync(() => setNow(v))} /></ToastProvider>;
  }
  let key = 0;
  window.show = value => root.render(<Field key={++key} value={value} />);
  window.format = cmd => field.current.execFormat(cmd);
  window.shown = displayedFieldHtml;
  window.keep = (stored, find, replace) => {
    const shown = displayedFieldHtml(stored);
    return keepHtml(stored, shown, shown.replace(find, replace), displayedFieldHtml);
  };
  window.time = (stored, find, replace) => {
    const shown = displayedFieldHtml(stored), edited = shown.replace(find, replace), from = performance.now();
    keepHtml(stored, shown, edited, displayedFieldHtml);
    return performance.now() - from;
  };
`;

describe.runIf(import.meta.env.TODAY_CHROME)('stored field text in Chrome', () => {
  let browser: Browser, page: Page;
  beforeAll(async () => {
    const [{ build }, { chromium }] = await Promise.all([import('../../__tests__/browserBuild'), import('playwright')]);
    const out = await build({ stdin: { contents: entry, loader: 'tsx', resolveDir: 'src/components/editor' }, bundle: true,
      write: false, jsx: 'automatic', format: 'esm', define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' }, loader: { '.css': 'empty', '.webp': 'empty', '.png': 'empty' } });
    browser = await chromium.launch({ channel: 'chrome' });
    page = await browser.newPage();
    await page.route('http://field.test/**', r => r.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
    await page.goto('http://field.test/');
    await page.addScriptTag({ content: out.outputFiles[0].text, type: 'module' });
    await page.waitForFunction('window.show');
  }, 30000);
  afterAll(() => browser?.close());

  const stored = () => page.evaluate(() => (window as any).stored as string);
  async function show(html: string) {
    await page.evaluate(v => (window as any).show(v), html);
    await page.waitForFunction(v => (window as any).stored === v, html);
    const box = page.getByRole('textbox');
    await box.click();
    await page.keyboard.press('Control+End');
    return box;
  }

  const code = '<STYLE>.a{color:red}</STYLE><script>var a = "</b>";</script>';

  it('changes only what was typed', async () => {
    const rest = `<span class='a' onclick="x()">友達&#12398;</span><br/><img src="a%20b.png"><!--note--> it&#39;s &hellip; <form><b>f</b></form>`;
    await show(code + rest + 'end');
    await page.keyboard.type('ing');
    await page.keyboard.press('Backspace');
    expect(await stored()).toBe(code + rest + 'endin');
    await page.keyboard.press('Control+Home');
    await page.keyboard.type('A');
    expect((await stored()).replace(/A(?=友)|A(?=<span)/, '')).toBe(code + rest + 'endin');
  });

  it('keeps the code while a word is formatted, retyped and undone', async () => {
    const box = await show(code + '<i onclick="x()">가</i>나');
    await box.press('Control+a');
    await page.evaluate(() => (window as any).format('bold'));
    const bold = await stored();
    for (const part of ['<STYLE>.a{color:red}</STYLE>', '<script>var a = "</b>";</script>', 'onclick="x()"', '<b>']) expect(bold).toContain(part);
    await show(code + '가');
    await page.keyboard.press('Backspace');
    expect(await stored()).toMatch(/^(<br>)?$/);
    await page.keyboard.type('나');
    expect(await stored()).toBe(code + '나');
    await show('가' + code + '나');
    await box.press('Control+a');
    await page.keyboard.type('다');
    await page.evaluate(() => (window as any).format('undo'));
    expect(await stored()).toBe('가' + code + '나');
  });

  it('follows text the parser completes or drops', async () => {
    const keep = (html: string, find: string, replace: string) =>
      page.evaluate(a => (window as any).keep(...a) as string, [html, find, replace] as const);
    for (const [html, find, replace, want] of [
      ['<link href=x><ul><li>하나<li>둘</ul>', '둘', '셋', '<link href=x><ul><li>하나<li>셋</ul>'],
      ['<table>\n<tr><td>a<td>b</table>x', 'b</td>', 'c</td>', '<table>\n<tr><td>a<td>c</table>x'],
      ['a</span>b &amp c &lt; d', ' d', ' e', 'a</span>b &amp c &lt; e'],
      ['<b>굵게', '</b>', '</b>뒤', '<b>굵게</b>뒤'],
      ['<template><div>a</div></template>𠮷野家', '野', '田', '<template><div>a</div></template>𠮷田家'],
      ['line\r\nnext', 'next', 'new', 'line\r\nnew'],
    ]) expect(await keep(html, find, replace), html).toBe(want);
    // Not followed: the code stays, next to the edited text.
    const odd = await keep('<style>p{}</style><p title="a>글', '글', '말');
    expect(odd).toContain('<style>p{}</style>');
  });

  it('keeps the code of a field that holds nothing else', async () => {
    const frame = '<iframe src="https://a.test/v"></iframe>';
    await show(frame);
    await page.keyboard.type('a');
    await page.keyboard.press('Backspace');
    expect(await stored()).toContain(frame);
  });

  it('shows text typed next to code without an end', async () => {
    for (const open of ['<style>.a{color:red}', '<form><b>f', '<noscript>x', '가<style>.a{}', '<template><i>x']) {
      const box = await show(open);
      await page.keyboard.type('나다');
      const text = await stored();
      expect(text, open).toContain(open.replace('가', ''));
      expect(await box.textContent(), open).toContain('나다');
      expect(await page.evaluate(html => (window as any).shown(html) as string, text), open).toContain('나다');
    }
  });

  it('is quick enough for every key in a long field', async () => {
    const ms = await page.evaluate(() => {
      const html = '<style>.a{}</style>' + '<div class=ex><span lang="ja">友だちと会う約束をした。</span><br/><i>친구와 만날 약속을 했다.</i></div>'.repeat(300) + '끝';
      const runs = Array.from({ length: 5 }, () => (window as any).time(html, '끝', '끝!') as number);
      return { size: html.length, ms: runs.sort((a, b) => a - b)[2] };
    });
    console.log('long field', ms);
    expect(ms.ms).toBeLessThan(100);
  });
});
