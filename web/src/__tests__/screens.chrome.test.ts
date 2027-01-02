// From web with Chrome installed: TODAY_CHROME=1 npx vitest run src/__tests__/screens.chrome.test.ts
// Real screens over a small fake engine: `engine.<name>` answers, `calls` records.
import { afterEach, beforeAll, afterAll, describe, expect, it } from 'vitest';
import type { Browser, Page } from 'playwright';

const engineCalls = ['getDeckNames', 'getNotetypeNames', 'getPreferences', 'defaultsForAdding', 'getNotetype', 'newNote',
  'getNote', 'cardsOfNote', 'getCard', 'noteFieldsCheck', 'addNote', 'updateNotes', 'addMediaFile', 'renderUncommittedCard',
  'clozeNumbersInNote', 'renderExistingCard', 'getDeckConfigsForUpdate', 'updateDeckConfigs', 'computeFsrsWeights', 'getDeckTree', 'deckTree', 'setPreferences', 'getAllTags', 'removeTags', 'undoStatus', 'undo'];

const appStub = `
  import { useEffect, useState } from 'react';
  const app = { prefs: {}, setPref: async () => {}, resolvedTheme: 'light', collectionVersion: 0, bumpCollection() {},
    navigate: hash => { window.location.hash = hash; }, goBack: () => { window.location.hash = '#/left'; }, registerBackHandler: () => () => {} };
  export const useApp = () => {
    const [version, setVersion] = useState(0);
    useEffect(() => { const on = () => setVersion(v => v + 1); addEventListener('changed', on); return () => removeEventListener('changed', on); }, []);
    return { ...app, collectionVersion: version };
  };
  export const useAppSync = () => ({});
`;

const entry = `
  import { createRoot } from 'react-dom/client';
  import { useEffect, useState } from 'react';
  import { ToastProvider } from './src/ui/Toast';
  import { NoteEditorView } from './src/components/editor/NoteEditorView';
  import { useDraftNotice } from './src/components/editor/useNoteDraft';
  import { BrowserPreviewPane } from './src/components/browser/BrowserPreviewPane';
  import { SettingsView } from './src/components/settings/SettingsView';
  import { TagManagerSheet } from './src/components/shared/TagManagerSheet';
  import { DeckOptionsView } from './src/components/options/DeckOptionsView';
  function App() {
    const [hash, setHash] = useState(location.hash);
    useDraftNotice();
    useEffect(() => { const on = () => setHash(location.hash); addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
    const [, kind, id] = hash.split('/');
    if (kind === 'note') return <NoteEditorView noteId={id === 'new' ? undefined : Number(id)} />;
    if (kind === 'preview') return <BrowserPreviewPane activeItemId={Number(id)} isNotesMode={false} onMutated={() => {}} />;
    if (kind === 'options') return <DeckOptionsView deckId={1} />;
    if (kind === 'settings') return <SettingsView subPath="study" />;
    if (kind === 'tags') return <TagManagerSheet open onClose={() => {}} />;
    return <p>home</p>;
  }
  createRoot(document.querySelector('#root')).render(<ToastProvider><App /></ToastProvider>);
`;

function fakeEngine() {
  const w = window as any;
  const type = (id: number, names: string[]) => ({ id, name: 'T' + id, config: {}, templates: [{ name: 'C' }], fields: names.map((name, i) => ({ name, ord: { val: i }, config: {} })) });
  const types: Record<number, unknown> = { 1: type(1, ['F', 'B', 'X']), 2: type(2, ['F']) };
  w.calls = [];
  w.prefs = { scheduling: { rollover: 4 }, reviewing: { showIntervalsOnButtons: true, showRemainingDueCounts: true } };
  w.stored = JSON.parse(sessionStorage.stored ?? '{"mtimeSecs":100,"fields":["front","back","x"]}');
  const config = (id: number) => ({ config: { id, name: 'P' + id, config: { newPerDay: id * 10 } }, useCount: 1 });
  const note = (id: number) => ({ id, notetypeId: 1, tags: [], ...w.stored });
  w.engine = {
    getDeckNames: () => [{ id: 1, name: 'D' }], getNotetypeNames: () => [{ id: 1, name: 'T1' }, { id: 2, name: 'T2' }],
    getPreferences: () => structuredClone(w.prefs), setPreferences: (next: unknown) => { w.prefs = next; },
    getAllTags: () => ['책', '책::1과', '책::2과', '책장', '단어_1'], removeTags: () => { (window as any).step = 4; return { count: 1, changes: { tag: true } }; }, undoStatus: () => ({ undo: 'Remove Tag', lastStep: (window as any).step ?? 3 }), undo: () => ({}), defaultsForAdding: () => ({ deckId: 1, notetypeId: 1 }),
    getNotetype: (id: unknown) => types[Number(id)], newNote: (id: unknown) => ({ id: 0, notetypeId: Number(id), fields: Number(id) === 1 ? ['', '', ''] : [''], tags: [] }),
    getNote: note, cardsOfNote: (id: number) => [id], getCard: (id: number) => ({ id, noteId: id, deckId: 1, queue: 0 }),
    noteFieldsCheck: () => ({ state: 0 }), addNote: () => ({ noteId: 9, changes: { count: 1 } }), updateNotes: () => ({}),
    addMediaFile: () => new Promise(resolve => { w.finishMedia = () => resolve('p.png'); }),
    renderUncommittedCard: () => ({}), clozeNumbersInNote: () => [], renderExistingCard: () => ({ questionNodes: [], answerNodes: [] }),
    getDeckConfigsForUpdate: () => ({ allConfig: [config(1), config(2)], currentDeck: { name: 'D', configId: 1, limits: {} }, fsrs: true, defaults: config(1).config }),
    computeFsrsWeights: () => new Promise(() => {}),
    getDeckTree: () => ({ children: [] }), deckTree: () => ({ children: [] }),
  };
}

describe.runIf(import.meta.env.TODAY_CHROME)('screens in Chrome', () => {
  let browser: Browser, page: Page, script: string;
  beforeAll(async () => {
    const [{ build }, { chromium }] = await Promise.all([import('./browserBuild'), import('playwright')]);
    const out = await build({
      stdin: { contents: entry, loader: 'tsx', resolveDir: '.' }, bundle: true, write: false, jsx: 'automatic', format: 'esm',
      define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{"BASE_URL":"./"}' },
      loader: { '.css': 'empty', '.webp': 'empty', '.png': 'empty', '.svg': 'empty' },
      plugins: [{ name: 'fakes', setup(b) {
        b.onResolve({ filter: /\/anki$/ }, a => a.namespace === 'fake' ? undefined : { path: 'anki', namespace: 'fake' });
        b.onResolve({ filter: /^\.\/tools$/ }, a => a.importer.endsWith('patchPreferences.ts') ? { path: 'anki', namespace: 'fake' } : undefined);
        b.onResolve({ filter: /context\/AppContext$/ }, () => ({ path: 'app', namespace: 'fake' }));
        b.onLoad({ filter: /.*/, namespace: 'fake' }, a => ({ resolveDir: '.', contents: a.path === 'app' ? appStub
          : `export * from './src/anki/index.ts';\n` + engineCalls.map(name =>
            `export const ${name} = async (...args) => { window.calls.push(['${name}', ...args]); return window.engine.${name}(...args); };`).join('\n') }));
      } }],
    });
    script = out.outputFiles[0].text;
    browser = await chromium.launch({ channel: 'chrome' });
  }, 60000);
  afterAll(() => browser?.close());
  afterEach(() => page?.context().close());

  async function open(hash: string) {
    page = await (await browser.newContext({ viewport: { width: 360, height: 780 } })).newPage();
    await page.route('http://app.test/**', r => new URL(r.request().url()).pathname === '/'
      ? r.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script type="module" src="/app.js"></script>' })
      : r.request().url().endsWith('/app.js') ? r.fulfill({ contentType: 'text/javascript', body: script }) : r.fulfill({ status: 500, body: '' }));
    await page.addInitScript(fakeEngine);
    await page.goto('http://app.test/' + hash);
  }
  const go = (hash: string) => page.evaluate(h => { location.hash = h; }, hash);
  const field = (i: number) => page.locator('[contenteditable=true]').nth(i);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const calls = (name: string) => page.evaluate(n => (window as any).calls.filter((c: unknown[]) => c[0] === n), name);
  const drafts = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('amgi.noteDraft')).length);

  it('gives an unfinished note back after leaving and after the app was stopped', async () => {
    await open('#/note/new');
    await field(1).fill('half');
    await go('#/left');
    await button('이어 쓰기').click();
    await expect.poll(() => field(1).textContent()).toBe('half');
    await field(0).fill('front');
    await page.waitForTimeout(600);
    expect(await calls('addNote')).toEqual([]);
    await page.reload();
    // Offered, not forced.
    expect(await field(0).textContent()).toBe('');
    await button('이어 쓰기').click();
    await expect.poll(() => field(0).textContent()).toBe('front');
    await button('추가').click();
    await expect.poll(() => calls('addNote')).toHaveLength(1);
    await expect.poll(drafts).toBe(0);
  }, 20000);

  it('adds a note once when the next blank note or the page fails', async () => {
    await open('#/note/new');
    await field(0).fill('word');
    await page.waitForTimeout(600);
    await page.evaluate(() => { const w = window as any; w.blank = w.engine.newNote; w.engine.newNote = () => Promise.reject(Error('busy')); });
    await button('추가').click();
    await page.getByText('busy').waitFor();
    // Not added, so the text and its copy stay.
    expect(await calls('addNote')).toEqual([]);
    expect([await field(0).textContent(), await drafts()]).toEqual(['word', 1]);
    await page.evaluate(() => { const w = window as any; w.engine.newNote = w.blank;
      w.engine.addNote = () => { setTimeout(() => { w.engine.newNote = () => new Promise(() => {}); }); return { changes: { count: 1 } }; }; });
    await button('추가').click();
    await expect.poll(() => field(0).textContent()).toBe('');
    await page.evaluate(() => dispatchEvent(new Event('pagehide')));
    expect([(await calls('addNote')).length, await drafts()]).toEqual([1, 0]);
  }, 20000);

  it('leaves an earlier draft alone while a picture is on its way', async () => {
    await open('#/note/new');
    await field(1).fill('earlier');
    await page.waitForTimeout(600);
    await page.reload();
    await button('이어 쓰기').waitFor();
    await page.locator('input[type=file][accept^=image]').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: (globalThis as any).Buffer.from('x') });
    await expect.poll(() => button('이어 쓰기').isEnabled()).toBe(false);
    await page.evaluate(() => (window as any).finishMedia());
    await expect.poll(() => button('이어 쓰기').isEnabled()).toBe(true);
    await expect.poll(() => field(0).innerHTML()).toContain('p.png');
    await button('이어 쓰기').click();
    await expect.poll(() => field(1).textContent()).toBe('earlier');
    expect(await field(0).innerHTML()).not.toContain('p.png');
  }, 20000);

  it('does not resume by itself under a picture on its way', async () => {
    await open('#/note/new');
    await page.locator('#note-type-select').selectOption('2');
    await field(0).fill('earlier');
    await go('#/left');
    // The note type of the draft arrives late.
    await page.evaluate(() => { const w = window as any, get = w.engine.getNotetype;
      w.engine.getNotetype = (id: unknown) => Number(id) === 2 ? new Promise(r => { w.arrive = () => r(get(id)); }) : get(id); });
    await button('이어 쓰기').click();
    await page.waitForFunction(() => (window as any).arrive);
    await page.locator('input[type=file][accept^=image]').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: (globalThis as any).Buffer.from('x') });
    await expect.poll(() => calls('addMediaFile')).toHaveLength(1);
    await page.evaluate(() => { (window as any).arrive(); });
    await page.waitForTimeout(200);
    await page.evaluate(() => (window as any).finishMedia());
    await expect.poll(() => field(0).innerHTML()).toContain('p.png');
    expect(await field(0).textContent()).not.toContain('earlier');
    expect(await button('이어 쓰기').isEnabled()).toBe(true);
  }, 20000);

  it('does not put edits over a note that changed since', async () => {
    await open('#/note/5');
    await field(1).fill('mine');
    await page.waitForTimeout(600);
    await page.evaluate(() => { sessionStorage.stored = '{"mtimeSecs":200,"fields":["front","synced","x"]}'; });
    await page.reload();
    await button('복사하기').waitFor();
    expect(await button('이어 쓰기').count()).toBe(0);
    expect(await field(1).textContent()).toBe('synced');
    await button('버리기').click();
    expect(await drafts()).toBe(0);
  }, 20000);

  it('adds the note only once the picture is in it', async () => {
    await open('#/note/new');
    await field(1).fill('word');
    await page.locator('input[type=file][accept^=image]').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: (globalThis as any).Buffer.from('x') });
    await expect.poll(() => calls('addMediaFile')).toHaveLength(1);
    await field(0).click();
    await page.keyboard.type('front');
    await button('추가').click();
    await button('넣는 중').waitFor();
    expect(await calls('addNote')).toEqual([]);
    await page.evaluate(() => (window as any).finishMedia());
    await expect.poll(() => calls('addNote')).toHaveLength(1);
    const [[, note]] = await calls('addNote') as [string, { fields: string[] }][];
    expect(note.fields[0]).toBe('front');
    expect(note.fields[1]).toMatch(/word.*<img src="p.png">|<img src="p.png">.*word/);
  }, 20000);

  it('returns the text of fields that another note type does not have', async () => {
    await open('#/note/new');
    await field(2).fill('extra');
    const types = page.locator('#note-type-select');
    await types.selectOption('2');
    await expect.poll(() => page.locator('[contenteditable=true]').count()).toBe(1);
    await types.selectOption('1');
    await expect.poll(() => field(2).textContent()).toBe('extra');
  }, 20000);

  it('acts on the shown item only', async () => {
    await open('#/preview/1');
    await expect.poll(() => button('편집').isEnabled()).toBe(true);
    await page.evaluate(() => { const w = window as any, get = w.engine.getCard;
      w.engine.getCard = (id: number) => new Promise(r => { w.arrive = () => r(get(id)); }); });
    await go('#/preview/2');
    await expect.poll(() => button('편집').isEnabled()).toBe(false);
    expect(await button('카드 작업 더 보기').isEnabled()).toBe(false);
    await page.evaluate(() => (window as any).arrive());
    await expect.poll(() => button('편집').isEnabled()).toBe(true);
  }, 20000);

  it('shows and keeps the preferences of a restored collection', async () => {
    await open('#/settings');
    const intervals = page.locator('#pref-anki-intervals'), remaining = page.locator('#pref-anki-remaining');
    await expect.poll(() => intervals.isEnabled()).toBe(true);
    const restored = { scheduling: { rollover: 6 }, reviewing: { showIntervalsOnButtons: false, showRemainingDueCounts: true } };
    // Not yet noticed by the screen.
    await page.evaluate(prefs => { (window as any).prefs = prefs; }, restored);
    await remaining.click();
    const saved = { scheduling: { rollover: 6 }, reviewing: { showIntervalsOnButtons: false, showRemainingDueCounts: false } };
    await expect.poll(() => page.evaluate(() => (window as any).prefs)).toEqual(saved);
    await page.evaluate(prefs => { (window as any).prefs = prefs; dispatchEvent(new Event('changed')); }, { ...restored, reviewing: { ...restored.reviewing, showIntervalsOnButtons: true } });
    await expect.poll(async () => [await intervals.getAttribute('aria-checked'), await remaining.getAttribute('aria-checked')]).toEqual(['true', 'true']);
  }, 20000);

  it('names the tags that go too, takes the deletion back and finds the exact tag', async () => {
    await open('#/tags');
    await page.locator('.amgi-tag-row', { has: page.getByText('책', { exact: true }) }).getByRole('button', { name: /삭제/ }).click();
    await page.getByText("모든 노트에서 '책' 태그와 하위 태그 2개를 지워요.").waitFor();
    await page.getByRole('dialog', { name: '태그 삭제' }).getByRole('button', { name: '삭제', exact: true }).click();
    await button('되돌리기').click();
    await page.getByText('지운 태그를 되돌렸어요.').waitFor();
    expect(await calls('undo')).toHaveLength(1);
    await page.getByText('단어_1', { exact: true }).click();
    expect(decodeURIComponent(new URL(page.url()).hash)).toBe('#/browse?q=tag:단어\\_1');
  }, 20000);

  it('does not offer to undo when the tag was already gone', async () => {
    await open('#/tags');
    await page.evaluate(() => { (window as any).engine.removeTags = () => ({ count: 0, changes: {} }); });
    await page.locator('.amgi-tag-row', { has: page.getByText('책장', { exact: true }) }).getByRole('button', { name: /삭제/ }).click();
    await page.getByRole('dialog', { name: '태그 삭제' }).getByRole('button', { name: '삭제', exact: true }).click();
    await page.getByText(/태그를 삭제했습니다/).waitFor();
    expect(await button('되돌리기').count()).toBe(0);
  }, 20000);

  it('keeps the preset while its values are computed', async () => {
    await open('#/options');
    const preset = page.locator('#opt-preset-select');
    expect(await preset.isEnabled()).toBe(true);
    await page.getByRole('button', { name: /최적화/ }).first().click();
    await expect.poll(() => preset.isEnabled()).toBe(false);
  }, 20000);
});
