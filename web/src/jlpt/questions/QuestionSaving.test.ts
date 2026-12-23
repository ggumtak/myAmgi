import { afterEach, expect, it, vi } from 'vitest';
import { elements, renderLive, resetLive, text } from '../../__tests__/liveHooks';
import { hasWaitingSave } from '../../context/waitingSaves';
import { QuestionRunner } from './QuestionRunner';

vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(), ...(await import('../../__tests__/liveHooks')).liveHooks }));
vi.mock('../../context/AppContext', () => ({ useApp: () => ({ prefs: {}, setPrefs: vi.fn(), registerBackHandler: () => vi.fn() }) }));
vi.mock('../../ui/Toast', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
const store = vi.hoisted(() => ({ finish: () => {} }));
vi.mock('./storage', () => ({ storeAttempt: () => new Promise<void>(done => { store.finish = done; }) }));
afterEach(() => { resetLive(); vi.unstubAllGlobals(); });

const props = { path: 'daily', hour: 4, retry: vi.fn(), leave: vi.fn(), celebration: null,
  plan: { goal: { level: 'N2' }, day: '2026-12-24', attempts: [], questions: { log: { collection: 'a' }, blocks: [], excluded: new Set() } },
} as unknown as Parameters<typeof QuestionRunner>[0];
const render = () => renderLive(() => QuestionRunner(props));
const choices = () => elements(elements(render()).find(e => e.props.className === 'jlpt-q-list')).filter(e => e.type === 'button');

function begin(star?: number) {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
  const item = { noteId: 1, level: 'N2', type: star === undefined ? 'usage' : 'sentence_arrangement', prompt: 'p', star,
    correctId: 'c1', order: ['c0', 'c1', 'c2', 'c3'], choices: [0, 1, 2, 3].map(i => ({ id: 'c' + i, front: 'f' + i })) };
  (render() as { props: { start: (set: unknown) => void } }).props.start({ mode: 'practice', items: [item], requested: 1, excluded: 0, seconds: 1 });
}

it('does not cross out the chosen answer while it is being saved, and says a save is waiting', async () => {
  begin();
  choices()[1].props.onClick();
  elements(render()).find(e => text(e) === '정답 확인')!.props.onClick();
  expect(hasWaitingSave()).toBe(true);
  expect(choices().map(c => c.props.disabled)).toEqual([true, true, true, true]);
  expect(choices()[1].props['aria-pressed']).toBe(true);
  expect(choices().map(c => c.props.className)).toEqual(Array(4).fill('jlpt-q-choice'));
  store.finish();
  await vi.waitFor(() => expect(hasWaitingSave()).toBe(false));
});

it('still crosses out the pieces placed in a sentence', async () => {
  begin(1);
  choices()[2].props.onClick();
  expect(choices().map(c => c.props.className.includes('is-placed'))).toEqual([false, false, true, false]);
  // Vitest empties style sheets, so read the file itself.
  const fs = await import(/* @vite-ignore */ ['node', 'fs'].join(':')) as { readFileSync(path: string, encoding: string): string };
  const rules = fs.readFileSync('src/jlpt/questions/questions.css', 'utf8').split('\n').filter(l => l.includes('line-through'));
  expect(rules).toHaveLength(1);
  expect(rules[0]).toMatch(/^\.jlpt-q-choice\.is-placed \{/);
});
