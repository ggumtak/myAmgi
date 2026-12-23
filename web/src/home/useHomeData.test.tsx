import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { deckTree, getCurrentDeck, type DeckTreeNode } from '../anki/decks';
import { graphs } from '../anki/stats';
import { rows } from '../anki/noteFields';
import { pendingReads } from '../anki/readScheduler';
import { readHomeStats, readHomeTree } from '../components/decks/homeReads';
import { homeDeckRows } from '../components/decks/deckTree';
import { DEFAULT_DAILY, HOME_PREF } from '../jlpt/settings';
import { checklist } from '../jlpt/plan';
import HomeCard from '../jlpt/HomeCard';
import { usePlan, type Plan } from '../jlpt/usePlan';
import { OPTIONAL_DEADLINE_MS } from '../jlpt/optionalRead';
import { timing } from '../jlpt/reviewQueue';
import { loadSnapshot } from '../jlpt/data';
import { afterPaint, homePlan, keptHome } from './useHomeData';

vi.mock('../context/AppContext', () => ({ useApp: () => ({ prefs: {}, prefsHydrated: true }) }));
vi.mock('../jlpt/usePlan', async original => ({ ...await original<object>(), usePlan: vi.fn() }));
vi.mock('../anki/decks', async original => ({ ...await original<object>(), deckTree: vi.fn(), getCurrentDeck: vi.fn() }));
vi.mock('../anki/stats', () => ({ graphs: vi.fn() }));
vi.mock('../anki/noteFields', () => ({ rows: vi.fn() }));
vi.mock('../jlpt/settings', async original => ({ ...await original<object>(),
  readGoal: async () => ({ level: 'N3', examDate: '2027-07-04', savedAt: 123 }) }));
vi.mock('../jlpt/reviewQueue', async original => ({ ...await original<object>(), timing: vi.fn() }));

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('paints before requests and renders tree and JLPT without graphs', async () => {
  vi.useFakeTimers();
  const frames = new Map<number, () => void>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => { frames.set(++id, fn); return id; });
  vi.stubGlobal('cancelAnimationFrame', (index: number) => frames.delete(index));
  const root = { children: [{ deckId: 2, name: 'A', totalIncludingChildren: 5, children: [] }] } as unknown as DeckTreeNode;
  vi.mocked(deckTree).mockResolvedValue(root);
  vi.mocked(getCurrentDeck).mockImplementation(() => new Promise(() => {}));
  vi.mocked(graphs).mockImplementation(() => new Promise(() => {}));
  vi.mocked(rows).mockResolvedValueOnce([['123', '4/5']]).mockResolvedValue([]);
  const start = new Date(2026, 11, 20, 4).getTime();
  vi.mocked(timing).mockResolvedValue({ today: 10, start, cutoff: start / 1000 + 86400 });
  const owner = new AbortController();
  const select = vi.fn();
  const { signal } = owner;
  let tree!: DeckTreeNode;
  let stats!: ReturnType<typeof readHomeStats>;
  afterPaint(() => {
    void readHomeTree(signal, select).then(value => {
      tree = value;
      stats = readHomeStats(signal, null);
    });
  });
  expect(deckTree).not.toHaveBeenCalled();
  frames.get(1)!();
  expect(deckTree).not.toHaveBeenCalled();
  frames.get(2)!();
  await vi.advanceTimersByTimeAsync(0);
  expect(homeDeckRows(tree).rows[0].shortName).toBe('A');
  expect(await homePlan(tree, { [HOME_PREF]: false }, signal)).toBeNull();
  expect(rows).not.toHaveBeenCalled();
  const source = await homePlan(tree, {}, signal);
  const plan = await loadSnapshot(tree, signal, source!.goal, source!.timingToday, source!.id);
  const computed = checklist({ ...plan.today, reviews: plan.reviews! }, source!.day,
    plan.goal, DEFAULT_DAILY, 0, plan.progress);
  vi.mocked(usePlan).mockReturnValue({ retry: vi.fn(), stale: false, error: undefined,
    plan: { ...computed, goal: plan.goal, daily: DEFAULT_DAILY } as Plan });
  expect(renderToStaticMarkup(<HomeCard day={source!.day} tree={plan.root} />)).toContain('JLPT N3');
  expect(source?.day).toBe('2026-12-20');
  expect(timing).toHaveBeenCalledOnce();
  expect(deckTree).toHaveBeenCalledOnce();
  expect(graphs).toHaveBeenCalledOnce();
  expect(pendingReads()).toBe(2);
  await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS);
  expect(await stats).toMatchObject({ failed: true });
  expect(select).toHaveBeenCalledWith(null);
  const cancel = afterPaint(() => { throw Error('navigated'); });
  frames.get(3)!();
  cancel();
  expect(frames.has(4)).toBe(false);
  const late = readHomeStats(signal, null);
  await vi.advanceTimersByTimeAsync(0);
  owner.abort();
  expect(await late).toBeUndefined();
  expect(pendingReads()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps the earlier home on screen after a sync until its new tree or an error arrives', () => {
  const old = { version: 1 };
  expect(keptHome(old, 1, null)).toBe(old);
  expect(keptHome(old, 2, null)).toBe(old);
  expect(keptHome(old, 2, 'failed')).toBeUndefined();
  expect(keptHome(old, 1, 'failed')).toBe(old);
  expect(keptHome(undefined, 1, null)).toBeUndefined();
});
