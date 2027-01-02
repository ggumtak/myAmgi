import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';

// Real StudyView, Today, RPC encoder and card-frame.html. Hold the queue,
// frame, config and reviewer's queued DOM update independently.
const entry = `
  import { createRoot } from 'react-dom/client';
  import { StudyView } from '../src/components/study/StudyView';
  import { ToastProvider } from '../src/ui';
  import { startToday } from '../src/jlpt/TodayStudy';
  import { getQueuedCards } from '../src/anki';
  import { timings } from '../src/phoneTimings';
  import proto from '../src/anki/generated';
  const calls = window.calls = [];
  window.readTimings = () => timings.copy();
  timings.first('deck');
  const today = location.search === '?today';
  if (today) {
    const cutoff = Math.floor(Date.now()/1000) + 3600;
    startToday({ stages: [{ course: 'review', deckId: 1, greens: 2, slots: 0, reds: new Map() }], blocked: new Set() },
      cutoff * 1000, 1, 'N2', true);
    const send = window.fetch;
    window.fetch = async (url, init) => {
      if (url.endsWith('myamgiTodayBegin')) return new Response('1 ' + cutoff);
      if (url.endsWith('myamgiTodayQueue')) return new Response(proto.scheduler.QueuedCards.encode(await getQueuedCards()).finish());
      if (url.endsWith('myamgiTodayAnswer')) {
        calls.push('save');
        const grade = proto.scheduler.CardAnswer.decode(new Uint8Array(init.body).slice(2));
        window.elapsed = grade.millisecondsTaken;
        await window.save.promise;
        return new Response();
      }
      return send(url, init);
    };
  }
  for (const key of ['data', 'dom', 'config', 'save']) {
    window[key] = Promise.withResolvers();
  }
  window.Audio = class {
    async play() { calls.push('play'); this.onended?.(); }
    pause() {}
  };
  window.addEventListener('message', e => {
    if (['frameReady', 'rendered', 'contentReady'].includes(e.data?.type)) calls.push(e.data.type);
    if (e.data?.type === 'contentReady') requestAnimationFrame(() => calls.push('paint'));
  });
  const root = createRoot(document.getElementById('root'));
  window.leave = () => root.unmount();
  root.render(<ToastProvider><StudyView deckId={1} today={today}
    reviewerMode={today ? 'jlpt' : 'regular'} /></ToastProvider>);
`;

const context = `
  const noop = () => {};
  const prefs = location.search === '?today' ? { 'study.speedFocusSecs': 5, 'study.speedFocusAutoReveal': true } : {};
  const app = { prefs, collectionVersion: 1, resolvedTheme: 'light', registerKeyHandler: noop, patchPrefsFromLatest: async () => true,
    info: { backendVersion: 'Anki 26.09.4 (anki-backend 0.1.77)',
      engineSource: 'https://github.com/ggumtak/myAmgi/releases/tag/engine-v1-428375b53e9f' },
    setCardInputFocused: noop, registerBackHandler: noop, markLocalActivity: noop, suppressNextHiddenSync: noop };
  export const useApp = () => app;
`;
const engine = `
  export const getStudyDeck = async () => ({ id: 1 });
  export const getCurrentDeck = getStudyDeck;
  export const getPreferences = async () => { window.calls.push('preferences'); return {}; };
  export const undoStatus = async () => ({});
  export const getQueuedCards = async () => {
    window.calls.push('queue');
    await window.data.promise;
    if (window.empty) return { cards: [] };
    if (window.failed) throw Error();
    return { reviewCount: 2, cards: [1, 2].map(id => ({ card: { id, noteId: id, deckId: 1, queue: 2 }, queue: 2, states: {} })) };
  };
  export const answerCard = async () => { window.calls.push('save'); };
  export const getNote = async () => ({ notetypeId: 1, tags: [] });
  export const getNotetype = async () => { window.calls.push('type'); return { fields: [] }; };
  export const describeNextStates = async () => [];
  export const getDeckConfigsForUpdate = async () => { await window.config.promise; return {}; };
  export const renderExistingCard = async id => {
    window.calls.push('render' + id);
    return { questionNodes: [{ text: '[anki:play:q:0]' }], answerNodes: [{ text: window.typed ? '[[type:1]]' : window.back || '<b></b>' }] };
  };
  export const extractAvTags = async () => {
    window.calls.push('av');
    return { text: window.typed ? '[[type:1]]' : '<i></i>', avTags: [{ soundOrVideo: String(1) }] };
  };
  export const graphs = async () => { window.calls.push('graphs'); return {}; };
`;
const reviewer = `
  // Like the installed reviewer, hide #qa during the asynchronous update.
  function replaceSide() {
    const qa = document.querySelector('#qa');
    qa.style.opacity = '0';
    queueMicrotask(() => { qa.style.opacity = '1'; });
  }
  window._showQuestion = (html, preload) => {
    parent.calls.push('question');
    parent.preload = preload;
    parent.dom.promise.then(() => {
      replaceSide();
      document.querySelector('#qa').innerHTML = html;
      const script = document.createElement('script');
      script.text = "parent.calls.push('script')";
      document.body.append(script);
    });
  };
  window._showAnswer = html => { replaceSide(); parent.answer = html; parent.calls.push('answer'); };
  window._queueAction = callback => parent.dom.promise.then(callback);
`;

describe.runIf(import.meta.env.TODAY_CHROME)('first question in Chrome', () => {
  let browser: Browser, page: Page, code: string;
  beforeAll(async () => {
    const [{ build }, { chromium }] = await Promise.all([import('../../__tests__/browserBuild'), import('playwright')]);
    const out = await build({
      stdin: { contents: entry, loader: 'tsx', resolveDir: 'tests' }, bundle: true, write: false, jsx: 'automatic', format: 'esm',
      define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{"BASE_URL":"./"}' },
    }, (path, source) => {
      if (path.endsWith('/src/anki/index.ts')) return source + engine;
      if (path.endsWith('/src/context/AppContext.tsx')) return source.replace('export function useApp()', 'function originalApp()') + context;
      return source;
    });
    code = out.outputFiles[0].text;
    browser = await chromium.launch({ channel: 'chrome' });
  }, 60000);
  afterAll(() => browser?.close());
  let errors: number;
  afterEach(async () => {
    await page?.context().close();
    expect(errors).toBe(0);
  });

  const count = (name: string) => page.evaluate(n => (window as any).calls?.filter((s: string) => s === n).length, name);
  const wait = (name: string) => expect.poll(() => count(name), { timeout: 3000 }).toBe(1);
  const release = (...names: string[]) => page.evaluate(keys => keys.forEach(k => (window as any)[k].resolve()), names);
  async function open(slowFrame = false, today = false) {
    page = await browser.newPage({ viewport: { width: 360, height: 780 } });
    if (today) await page.clock.install();
    errors = 0;
    page.on('pageerror', () => { errors++; });
    let unblock!: () => void;
    const frame = new Promise<void>(r => { unblock = r; });
    await page.route('http://app.test/**', async r => {
      const path = new URL(r.request().url()).pathname;
      if (path === '/') return r.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script type="module" src="/app.js"></script>' });
      if (path === '/app.js') return r.fulfill({ contentType: 'text/javascript', body: code });
      if (path.endsWith('__amgi_frame.html')) {
        if (slowFrame) await frame;
        return r.fulfill({ path: 'public/card-frame.html', contentType: 'text/html' });
      }
      return r.fulfill({ contentType: 'text/javascript', body: path.endsWith('/reviewer.js') ? reviewer : '' });
    });
    await page.goto('http://app.test/' + (today ? '?today' : '') + '#/study/1', { waitUntil: 'domcontentloaded' });
    await wait('queue');
    return unblock;
  }

  it.each([true, false])('sends one visible question, runs scripts and autoplays once, with a slow frame %s', async slow => {
    const show = await open(slow);
    await page.evaluate(() => { (window as any).typed = true; });
    if (!slow) {
      await wait('frameReady');
      expect(await page.locator('iframe').isVisible()).toBe(false);
      expect(await count('question')).toBe(0);
    }
    await release('data', 'dom', 'config');
    await wait('play');
    show();
    await wait('script');
    await expect.poll(() => page.evaluate(() => document.querySelector('iframe')?.contentDocument?.activeElement?.id)).toBe('typeans');
    await page.frames()[1].evaluate(() => parent.postMessage({ type: 'frameReady' }, location.origin));
    await expect.poll(() => count('frameReady')).toBe(2);
    expect(await count('question')).toBe(1);
    expect(await count('script')).toBe(1);
    expect(await count('play')).toBe(1);
  });

  it('does not deliver a hidden question or start playback after leaving during a read', async () => {
    await open();
    await wait('frameReady');
    await page.evaluate(() => (window as any).leave());
    await release('data', 'dom', 'config');
    await page.evaluate(() => new Promise(requestAnimationFrame));
    for (const name of ['question', 'script', 'play', 'render2', 'graphs']) expect(await count(name)).toBe(0);
  });

  it.each(['empty', 'failed'])('discards the ready frame for a queue that is %s', async outcome => {
    await open();
    await wait('frameReady');
    await page.evaluate(key => { (window as any)[key] = true; }, outcome);
    await release('data', 'config', 'dom');
    await expect.poll(() => page.locator('iframe').count()).toBe(0);
    for (const name of ['question', 'render1', 'play', 'script']) expect(await count(name)).toBe(0);
  });

  it.each([false, true])('keeps the full answer on reveal, image candidate %s', async image => {
    await open();
    await page.evaluate(hasImage => { (window as any).back = hasImage ? '<imAge src>' : '<i></i><script></script>'; }, image);
    await release('data', 'dom', 'config');
    await wait('script');
    await page.keyboard.press('Space');
    await wait('answer');
    expect(await page.evaluate(keep => {
      const w = window as any;
      return w.preload === (keep ? w.back : '') && w.answer === w.back;
    }, image)).toBe(true);
  });

  it('measures both sides and a repeated question without requesting any extra content messages', async () => {
    await open();
    await release('data', 'config', 'dom');
    const report = () => page.evaluate(() => (window as any).readTimings() as string);
    await expect.poll(report).toMatch(/^F 1\/.*mount\d+ .*frame\d+ send\d+ dom\d+ paint\d+/m);
    await page.keyboard.press('Space');
    await expect.poll(report).toMatch(/^A 1\/.*op send\d+ dom\d+ paint\d+ buttons\d+/m);
    await page.keyboard.press('3');
    await expect.poll(report).toMatch(/^G 1\/.*op .*save\d+ .*data\d+ send\d+ dom\d+ paint\d+/m);
    expect(await count('save')).toBe(1);
    expect(await count('rendered')).toBe(3);
    expect(await count('contentReady')).toBe(1);
    expect(await count('question')).toBe(2);
  });

  it('reads preferences with Today and starts the timer only after the question', async () => {
    await open(false, true);
    expect(await count('preferences')).toBe(1);
    await wait('frameReady');
    await page.clock.fastForward(60000);
    expect(await count('answer')).toBe(0);
    await release('data', 'config', 'dom');
    await wait('script');
    await page.clock.fastForward(5100);
    await wait('answer');
    await page.frames()[1].evaluate(() => {
      for (const dir of ['right', 'left']) parent.postMessage({ type: 'cardSwipe', dir }, location.origin);
    });
    await wait('save');
    expect(await count('queue')).toBe(1);
    const elapsed = await page.evaluate(() => (window as any).elapsed);
    expect(elapsed).toBeGreaterThanOrEqual(5000);
    expect(elapsed).toBeLessThan(10000);
  });

  it('extracts audio and typing info before config, then waits through the real DOM update for extra reads', async () => {
    await open();
    await page.evaluate(() => { (window as any).typed = true; });
    await release('data');
    await wait('type');
    expect(await count('av')).toBe(1);
    expect(await count('play')).toBe(0);
    await release('config');
    await wait('rendered');
    for (const name of ['script', 'render2', 'graphs']) expect(await count(name)).toBe(0);
    await release('dom');
    await wait('render2');
    expect(await count('graphs')).toBe(1);
    expect(await page.evaluate(() => {
      const calls = (window as any).calls;
      return calls.indexOf('script') < calls.indexOf('contentReady') && calls.indexOf('contentReady') < calls.indexOf('paint')
        && calls.indexOf('paint') < Math.min(calls.indexOf('render2'), calls.indexOf('graphs'));
    })).toBe(true);
  });

  it('recovers when the frame never confirms the content and ignores a late signal', async () => {
    await open();
    await release('data', 'config');
    await wait('render2');
    expect(await count('graphs')).toBe(1);
    expect(await count('contentReady')).toBe(0);
    await release('dom');
    await wait('paint');
    expect(await count('graphs')).toBe(1);
    expect(await count('render2')).toBe(1);
  });
});
