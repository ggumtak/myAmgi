import { beforeEach, expect, it, vi } from 'vitest';
import type { DeckTreeNode } from '../anki/decks';
import { searchCards } from '../anki/search';
import { loadReview, loadToday } from './data';
import { groupsFor, reviewGroups } from './scope';

vi.mock('../anki/search', () => ({
  searchNotes: async () => [], searchCards: vi.fn(),
  getCard: async (id: number) => ({ deckId: id }), buildSearchTerm: () => 'deck:Test',
}));
vi.mock('../anki/decks', () => ({ getDeck: async () => ({ name: 'Test' }) }));
vi.mock('../anki/tools', () => ({ getPreferences: async () => ({}) }));
vi.mock('../anki/noteFields', () => ({ learningAfterRollover: async () => new Set() }));
beforeEach(() => vi.resetAllMocks());

it.each([
  ['words', ['N5 기본', 'N5 추가', 'N4', 'N3']],
  ['grammar', ['N5', 'N4', 'N3']],
] as const)('starts the lowest unfinished group of new %s and skips each completed group', async (course, order) => {
  const groups = groupsFor('N3', course);
  const tree = { deckId: 0, children: [] } as unknown as DeckTreeNode;
  for (let done = 0; done <= order.length; done++) {
    vi.mocked(searchCards).mockImplementation(async query => {
      const i = groups.findIndex(group => query.startsWith(group.query + ' is:new'));
      return i >= done ? [i + 1] : [];
    });
    const { target } = (await loadToday('N3', tree))[course];
    expect(target?.label).toBe(order[done]);
    expect(target?.deckId).toBe(done < order.length ? done + 1 : undefined);
  }
});

it.each(['words', 'grammar'] as const)('counts cross-tagged %s once and skips future learning until ready', async kind => {
  const groups = reviewGroups('N3', kind);
  const levels = [[1], [1, 2], [3]];
  let waiting = true;
  vi.mocked(searchCards).mockImplementation(async query => {
    if (query.includes('rated:1')) return [1, 4];
    if (query.endsWith('is:learn prop:due<=0')) return [1];
    if (query.endsWith(' is:due')) return waiting ? [] : [1];
    if (query.startsWith('deck:')) return [2, 9];
    return levels[groups.findIndex(group => query.startsWith(group.query))];
  });
  expect(await loadReview('N3', kind)).toMatchObject({
    due: 3, later: 1, finished: kind === 'words' ? 1 : 0,
    steps: [{ due: 1, later: 1 }, { due: 1 }, { due: 1 }], target: { deckId: 2, mixed: true },
  });
  waiting = false;
  expect((await loadReview('N3', kind)).target?.deckId).toBe(1);
  levels[0] = [];
  levels[1] = [];
  expect((await loadReview('N3', kind)).target?.deckId).toBe(3);
});
