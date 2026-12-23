import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { elements, renderLive, resetLive, text } from '../__tests__/liveHooks';
import { Ear } from './Ear';

vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(), ...(await import('../__tests__/liveHooks')).liveHooks }));
const app = vi.hoisted(() => ({ collectionVersion: 1, prefs: {}, setPrefs: vi.fn(), markLocalActivity: vi.fn() }));
const showToast = vi.hoisted(() => vi.fn());
const read = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
vi.mock('../context/AppContext', () => ({ useApp: () => app }));
vi.mock('../ui', () => ({ SheetOrDialog: 'dialog', useToast: () => ({ showToast }) }));
vi.mock('./KanjiSheet', () => ({ KanjiText: 'span', useKanjiOpen: () => false }));
vi.mock('../ui/useKeepAwake', () => ({ useKeepAwake: vi.fn() }));
vi.mock('./usePlan', () => ({ useOptional: () => read.state }));

class Track {
  static all: Track[] = [];
  onerror?: () => void;
  pause = vi.fn();
  play = vi.fn(async () => {});
  constructor(readonly url: string) { Track.all.push(this); }
}
const items = ['1', '2', '3'].map(id => ({ id, audio: `w${id}.wav`, word: 'w' + id, reading: 'r', meaning: 'm',
  started: true, example: { file: `s${id}.wav`, sentence: 'sentence ' + id, translation: 't' } }));
const ready = (patch = {}) => ({ pending: false, value: { items, stamp: '100', ring: [], started: new Set(['1', '2', '3']), ...patch } });
let level: 'N2' | 'N1' = 'N2';
const render = () => renderLive(() => Ear({ level }));
const open = (output: unknown) => elements(output).some(e => e.type === 'dialog');
const press = (name: string) => {
  elements(render()).find(e => e.type === 'button' && text(e) === name)!.props.onClick();
  return render();
};
beforeEach(() => {
  vi.stubGlobal('Audio', Track);
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  vi.stubGlobal('document', new EventTarget());
  Track.all = [];
  level = 'N2';
  app.collectionVersion = 1;
  read.state = ready();
  showToast.mockClear();
});
afterEach(() => { resetLive(); vi.unstubAllGlobals(); });

function second() {
  press('귀로 익히기');
  press('문장과 뜻 보기');
  press('다음');
  const shown = press('문장과 뜻 보기');
  expect(text(shown)).toContain('sentence 2');
}

it('keeps the queue and its place while a finished sync reads the words again', () => {
  second();
  app.collectionVersion++;
  read.state = { pending: true };
  expect(text(render())).toContain('sentence 2');
  read.state = ready({ items: [items[2]] }); // a fresh selection waits for the next start
  expect(text(render())).toContain('sentence 2');
  expect(Track.all.at(-1)!.pause).not.toHaveBeenCalled();
  press('다음');
  expect(text(press('문장과 뜻 보기'))).toContain('sentence 3');
});

it('keeps the queue when the words cannot be read again', () => {
  second();
  read.state = { pending: false, failed: true };
  expect(text(render())).toContain('sentence 2');
});

it('closes for a replaced collection, a missing word or another level', () => {
  for (const change of [
    () => { read.state = ready({ stamp: '200' }); },
    () => { read.state = ready({ started: new Set(['1', '2']) }); }, // restored: a queued word is gone
    () => { read.state = ready({ items: [], started: new Set() }); },
    () => { level = 'N1'; },
  ]) {
    second();
    change();
    expect(open(render())).toBe(false);
    expect(Track.all.at(-1)!.pause).toHaveBeenCalled();
    resetLive();
    level = 'N2';
    read.state = ready();
  }
  expect(showToast).not.toHaveBeenCalled();
});

it('says why when no recording is on the device, once', () => {
  press('귀로 익히기');
  for (let i = 0; i < items.length; i++) {
    expect(showToast).not.toHaveBeenCalled();
    Track.all[i].onerror!();
    render();
  }
  expect(open(render())).toBe(false);
  expect(showToast).toHaveBeenCalledExactlyOnceWith('음성을 재생할 수 없어요. 덱 미디어를 확인해 주세요.', 'error');
});

it('counts the sentences, says when the round is over and offers another one', () => {
  press('귀로 익히기');
  expect(text(render())).toContain('1 / 3');
  press('문장과 뜻 보기');
  expect(text(press('다시'))).toContain('1 / 3'); // heard again later, so nothing is done yet
  for (let i = 0; i < items.length; i++) { press('문장과 뜻 보기'); press('다음'); }
  expect(open(render())).toBe(true);
  expect(text(render())).toContain('3문장을 다 들었어요.');
  read.state = ready({ items: items.slice(1) });
  const footer = elements(render()).find(e => e.type === 'dialog')!.props.footer;
  elements(footer).find(e => text(e) === '더 듣기' && e.type === 'button')!.props.onClick();
  expect(text(render())).toContain('1 / 2');
  expect(showToast).not.toHaveBeenCalled();
});

it('says nothing when the queue is finished normally', () => {
  press('귀로 익히기');
  for (let i = 0; i < items.length; i++) { press('문장과 뜻 보기'); press('다음'); }
  const footer = elements(render()).find(e => e.type === 'dialog')!.props.footer;
  elements(footer).find(e => text(e) === '끝내기' && e.type === 'button')!.props.onClick();
  expect(open(render())).toBe(false);
  expect(showToast).not.toHaveBeenCalled();
});
