import { expect, it, vi } from 'vitest';
import { deferred, failed, screen, step, success } from './screenHost';
import { leavesNothingBehind } from '../importFile';
import { AnkiIframeView } from '../components/shared/AnkiIframeView';

// What MainActivity publishes for a file opened from another app: no kind and no route.
const opened = (name: string) => ({ path: `/data/tmp/upload/upload-1.${name.split('.').pop()}`, name });
const apkg = '/import-anki-package/upload-1.apkg';
const csv = '/import-csv/upload-1.csv';

function app(hash = '#/decks') {
  const s = screen(hash);
  const classify = vi.fn(({ path, name, replace }: Record<string, unknown>): unknown => {
    if (String(name).endsWith('.colpkg')) return { kind: 'colpkg', path, route: null, ...(replace ? { imported: true } : { needsConfirm: true }) };
    return String(name).endsWith('.csv') ? { kind: 'csv', path, route: csv } : { kind: 'apkg', path, route: apkg };
  });
  s.replies['import.file'] = classify;
  const dropped: unknown[] = [];
  s.replies['import.discard'] = ({ path }) => { dropped.push(path); return { ok: true }; };
  return Object.assign(s, { classify, dropped });
}

it.each([['덱.apkg', apkg], ['단어.csv', csv]])('opens the import screen for %s', async (name, route) => {
  const s = app();
  await s.render();
  await s.emit('open-file', opened(name));
  expect(s.classify).toHaveBeenCalledExactlyOnceWith(opened(name));
  expect(s.location.hash).toBe('#' + route);
});

it('never replaces the collection before a yes', async () => {
  const s = app();
  await s.render();
  await s.emit('open-file', opened('전체.colpkg'));
  expect(s.body.textContent).toContain('컬렉션 바꾸기 (.colpkg)');
  expect(s.classify).toHaveBeenCalledExactlyOnceWith(opened('전체.colpkg'));
  await s.click('취소');
  expect(s.classify).toHaveBeenCalledOnce();
  await s.emit('open-file', opened('전체.colpkg'));
  await s.click('백업 후 교체');
  expect(s.classify).toHaveBeenLastCalledWith({ ...opened('전체.colpkg'), replace: true });
});

it('waits for the first sync of a just opened app instead of failing', async () => {
  const s = app();
  const classify = s.classify.getMockImplementation()!;
  s.classify.mockImplementation(() => failed(409));
  await s.render();
  await s.emit('open-file', opened('덱.apkg'));
  expect(s.body.textContent).not.toContain('가져오기 준비 중');
  await step(undefined, 5000);
  expect(s.body.textContent).toContain('가져오기 준비 중');
  expect(s.location.hash).toBe('#/decks');
  s.classify.mockImplementation(classify);
  await step(undefined, 300);
  expect(s.location.hash).toBe('#' + apkg);
  expect(s.body.textContent).not.toContain('가져오기 준비 중');
});

it('says why a file cannot be opened', async () => {
  const s = app();
  await s.render();
  s.classify.mockImplementation(() => Response.json({ error: '가져올 수 없는 파일 형식입니다: a.pdf' }, { status: 400 }));
  await s.emit('open-file', opened('a.pdf'));
  expect(s.body.textContent).toContain('가져올 수 없는 파일 형식입니다: a.pdf');
  s.classify.mockImplementation(() => failed(409));
  await s.emit('open-file', opened('덱.apkg'));
  await step(undefined, 61_000);
  expect(s.body.textContent).not.toContain('가져오기 준비 중');
  const tries = s.classify.mock.calls.length;
  await step(undefined, 5000);
  expect(s.classify).toHaveBeenCalledTimes(tries);
  expect(s.location.hash).toBe('#/decks');
});

it('can be given up while a long sync holds the collection', async () => {
  const s = app();
  const sync = deferred<unknown>();
  s.replies['sync.run'] = () => sync.promise;
  await s.render();
  await step(() => s.app.startBackgroundSync('download'));
  await s.emit('open-file', opened('덱.apkg'));
  await step(undefined, 180_000);
  expect(s.body.textContent).toContain('가져오기 준비 중');
  expect(s.classify).not.toHaveBeenCalled();
  await s.click('취소');
  expect(s.body.textContent).not.toContain('가져오기 준비 중');
  expect(s.dropped).toEqual([opened('덱.apkg').path]);
  await step(() => sync.resolve(success));
  expect(s.location.hash).toBe('#/decks');
});

it('still opens after a long sync when the first try is refused', async () => {
  const s = app();
  const sync = deferred<unknown>();
  s.replies['sync.run'] = () => sync.promise;
  s.classify.mockImplementationOnce(() => failed(409));
  await s.render();
  await step(() => s.app.startBackgroundSync('download'));
  await s.emit('open-file', opened('덱.apkg'));
  await step(undefined, 180_000);
  await step(() => sync.resolve(success));
  await step(undefined, 1000);
  expect(s.location.hash).toBe('#' + apkg);
});

it('replaces a finished import page', async () => {
  const s = app('#/import-anki-package/old.apkg');
  const replace = vi.fn();
  Object.assign(s.location, { replace });
  await s.render();
  await s.emit('open-file', opened('덱.apkg'));
  await s.click('가져오기 화면 열기');
  expect(replace).toHaveBeenCalledExactlyOnceWith('#' + apkg);
});

it('asks before it leaves unfinished work', async () => {
  const s = app('#/note/42');
  await s.render();
  await s.emit('open-file', opened('덱.apkg'));
  expect(s.location.hash).toBe('#/note/42');
  await s.click('취소');
  expect(s.location.hash).toBe('#/note/42');
  await s.emit('open-file', opened('덱.apkg'));
  await s.click('가져오기 화면 열기');
  expect(s.location.hash).toBe('#' + apkg);
});

it('follows only the newest file', async () => {
  const s = app();
  s.classify.mockImplementationOnce(() => failed(409));
  await s.render();
  await s.emit('open-file', opened('전체.colpkg'));
  await s.emit('open-file', opened('덱.apkg'));
  await step(undefined, 1000);
  expect(s.location.hash).toBe('#' + apkg);
  expect(s.body.textContent).not.toContain('컬렉션 바꾸기 (.colpkg)');
});

it('shows how far the copy is and never keeps the sheet open', async () => {
  const s = app();
  await s.render();
  const copy = (phase: string, transferred = 0) =>
    s.emit('progress', { op: 'open-file', phase, text: '덱.apkg', transferred, total: 1.17 * 2 ** 30 });
  await copy('start');
  expect(s.body.textContent).toContain('덱.apkg · 1.17GB');
  await copy('running', 2 ** 29);
  expect(s.body.textContent).toContain('512.0MB / 1.17GB 옮기는 중');
  await copy('done');
  expect(s.body.textContent).not.toContain('옮기는 중');
  await copy('running', 2 ** 29);
  await step(undefined, 15_000);
  expect(s.body.textContent).not.toContain('옮기는 중');
});

it('does not take its own copy sheet for unfinished work', async () => {
  const s = app();
  await s.render();
  await s.emit('progress', { op: 'open-file', phase: 'running', text: '덱.apkg', transferred: 1, total: 2 });
  // Both arrive before the page is drawn again.
  await step(() => {
    void s.emit('progress', { op: 'open-file', phase: 'done', text: '덱.apkg', transferred: 2, total: 2 });
    void s.emit('open-file', opened('덱.apkg'));
  });
  expect(s.location.hash).toBe('#' + apkg);
});

it('deletes a refused copy and one a newer file replaced', async () => {
  const s = app('#/note/42');
  await s.render();
  const first = opened('덱.apkg'), second = { ...first, path: '/data/tmp/upload/upload-2.apkg' };
  await s.emit('open-file', first);
  await s.emit('open-file', first);
  expect(s.dropped).toEqual([]);
  await s.emit('open-file', second);
  expect(s.dropped).toEqual([first.path]);
  await s.click('취소');
  s.classify.mockImplementation(() => failed(400));
  await s.emit('open-file', first);
  expect(s.dropped).toEqual([first.path, second.path, first.path]);
});

it('deletes the copy of a file that is not imported', async () => {
  const s = app('#/note/42');
  await s.render();
  const deck = opened('덱.apkg'), all = opened('전체.colpkg');
  await s.emit('open-file', deck);
  expect(s.dropped).toEqual([]);
  await s.click('취소');
  expect(s.dropped).toEqual([deck.path]);
  await s.emit('open-file', all);
  await s.click('취소');
  expect(s.dropped).toEqual([deck.path, all.path]);
  // An accepted file stays until its import page is left.
  await s.emit('open-file', deck);
  await s.click('가져오기 화면 열기');
  await s.route('#/import-anki-package/' + encodeURIComponent(deck.path));
  expect(s.dropped).toHaveLength(2);
  await s.route('#/decks');
  expect(s.dropped).toEqual([deck.path, all.path, deck.path]);
});

it('knows the screens with unfinished work', () => {
  for (const hash of ['', '#/', '#/decks', '#/deck/42', '#/browse?q=a', '#/stats', '#/jlpt', '#/jlpt?tab=progress', '#/settings/sync']) {
    expect([hash, leavesNothingBehind(hash)]).toEqual([hash, true]);
  }
  for (const hash of ['#/study/42', '#/note/new', '#/note/42', '#/notetype/42', '#/deck-options/42', '#/jlpt/questions?set=daily',
    '#' + apkg, '#' + csv, '#/image-occlusion/1']) {
    expect([hash, leavesNothingBehind(hash)]).toEqual([hash, false]);
  }
});

// Anki's page asks every 0.1 s and stops with an alert at the first refusal.
it('gives the running import page an empty progress instead of a refusal', async () => {
  const s = app('#' + apkg);
  await s.render(<AnkiIframeView path={apkg} title="" />);
  const frame = s.body.all.find(n => n.tagName === 'IFRAME')!;
  const host = vi.fn(async (_url: string, _init: object) => new Response('파일 이전이 진행 중입니다.', { status: 409 }));
  const page = { fetch: host };
  Object.assign(frame, { contentDocument: { defaultView: page } });
  await step(() => frame.dispatchEvent(new Event('load')));
  const progress = await page.fetch('/_anki/latestProgress', { method: 'POST' });
  expect(progress.status).toBe(200);
  expect((await progress.arrayBuffer()).byteLength).toBe(0);
  expect((await page.fetch('/_anki/importAnkiPackage', { method: 'POST' })).status).toBe(409);
  expect(host).toHaveBeenCalledTimes(2);
});
