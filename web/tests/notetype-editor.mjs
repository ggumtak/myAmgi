// Run after the web build with Chrome installed. All requests, including the
// synthetic template and preview frame, stay inside Playwright's route handler.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import root from '../src/anki/generated/anki-json.js';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const origin = 'http://127.0.0.1:45678';
const type = name => root.lookupType('anki.' + name);
const template = { name: 'Synthetic', ord: { val: 0 }, config: { qFormat: '{{A}}', aFormat: 'answer' } };
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const errors = [], renders = [], writes = [];
  page.on('pageerror', error => errors.push(error.name));
  await page.route('**/*', route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    const path = url.pathname;
    if (path === '/') return route.fulfill({ path: dist + 'index.html' });
    if (/^\/assets\/[\w.-]+$/.test(path)) return route.fulfill({ path: dist + path.slice(1) });
    if (path === '/media/__amgi_frame.html') return route.fulfill({ contentType: 'text/html',
      body: '<script>onmessage = e => { if (e.data.type === "render") window.last = e.data }</script>' });
    if (path === '/api/host/events') return route.fulfill({ contentType: 'text/event-stream', body: '' });
    if (path.startsWith('/api/host/')) return route.fulfill({ json: {} });
    const respond = (name, value) => route.fulfill({ body: Buffer.from(type(name).encode(value).finish()) });
    if (path === '/_anki/getNotetype') return respond('notetypes.Notetype', {
      id: 101, name: 'Synthetic', fields: [{ name: 'A', ord: { val: 0 } }],
      templates: [template], config: { css: 'body {}' },
    });
    if (path === '/_anki/runDbCommand') return respond('generic.Json', { json: Buffer.from('[]') });
    if (path === '/_anki/renderUncommittedCard') {
      const request = type('card_rendering.RenderUncommittedCardRequest').decode(req.postDataBuffer());
      renders.push(request.template.config.qFormat);
      return respond('card_rendering.RenderCardResponse', { questionNodes: [{ text: 'sample' }] });
    }
    if (path === '/_anki/updateNotetype') writes.push(path);
    return route.abort();
  });
  await page.goto(origin + '/#/notetype/101');
  await page.getByRole('tab', { name: /CSS/ }).click();
  const editor = page.locator('.amgi-chunked-textarea');
  await page.waitForFunction(() => document.querySelector('.amgi-nt-preview-pane iframe')?.contentWindow?.last?.html === 'sample');
  // Changing only CSS should update the frame without sending the template again.
  await editor.fill('body { color: blue }');
  await page.waitForFunction(() =>
    document.querySelector('.amgi-nt-preview-pane iframe')?.contentWindow?.last?.css === 'body { color: blue }');
  assert.deepEqual(renders, ['{{A}}']);
  await editor.fill('body { color: red }');
  await page.getByRole('tab', { name: /카드 템플릿/ }).click();
  // Cover the old document's 350 ms debounce as well as the immediate preview.
  await page.waitForTimeout(600);
  assert.deepEqual(renders, ['{{A}}', '{{A}}']);
  assert.equal(await page.locator('.amgi-nt-preview-pane iframe').evaluate(el => el.contentWindow.last.css),
    'body { color: red }');
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  console.log('Template preview passed');
} finally {
  await browser.close();
}
