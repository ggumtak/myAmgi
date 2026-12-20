import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { DeckTreeNode } from '../../anki/decks';
import { HomeAnswers, DeckCounts, answerDuration } from './DeckCounts';
import { homeDeckRows } from './deckTree';
import { filterAndSortDeckGroups, scheduledTotal } from './deckListLogic';

it('renders only the three numbers in new, learning, review order', () => {
  const html = renderToStaticMarkup(<DeckCounts counts={{ newCount: 20, learnCount: 7, reviewCount: 1234 }} />);
  expect(html).toContain('aria-hidden="true"');
  expect(html.replace(/<[^>]+>/g, ' ').trim().split(/\s+/)).toEqual(['20', '7', '1234']);
  expect(html.match(/is-\w+/g)).toEqual(['is-new', 'is-learn', 'is-review']);
});

it('keeps muted zeros in their own columns', () => {
  const html = renderToStaticMarkup(<DeckCounts counts={{ newCount: 0, learnCount: 2, reviewCount: 0 }} />);
  expect(html.match(/is-\w+/g)).toEqual(['is-zero', 'is-learn', 'is-zero']);
  expect(html.match(/>0<\/b>/g)).toHaveLength(2);
});

it('counts top levels once regardless of collapse and filtering', () => {
  const zero = { newCount: 0, learnCount: 0, reviewCount: 0 };
  const tree = { reviewCount: 999, children: [
    { name: 'A', deckId: 1, collapsed: true, totalInDeck: 2, newCount: 3, reviewCount: 5, learnCount: 1,
      children: [{ name: 'B', deckId: 2, newCount: 20, reviewCount: 3, children: [
        { name: 'C', deckId: 3, ...zero, filtered: true },
      ] }] },
    { name: 'D', deckId: 4, reviewCount: 2 },
  ] } as unknown as DeckTreeNode;
  expect(scheduledTotal(tree)).toBe(11);
  expect(scheduledTotal({ children: [] } as unknown as DeckTreeNode)).toBe(0);
  expect(homeDeckRows(tree).rows).toHaveLength(2);
  tree.children[0].collapsed = false;
  const { allRows: [a, b, c, d] } = homeDeckRows(tree);
  const groups = [{ root: a, descendants: [b, c] }, { root: d, descendants: [] }];
  expect(filterAndSortDeckGroups(groups, true, 'due')[0].descendants).toEqual([b]);
  expect(scheduledTotal(tree)).toBe(11);
});

it('answers include repetitions and unknown stays unknown', () => {
  expect(renderToStaticMarkup(<HomeAnswers />)).toBe('');
  expect(renderToStaticMarkup(<HomeAnswers today={{ answerCount: 0, answerMillis: 0 }} />))
    .toContain('오늘 0번 답했어요 · 0초');
  expect(renderToStaticMarkup(<HomeAnswers today={{ answerCount: 3, answerMillis: 125999 }} />))
    .toContain('오늘 3번 답했어요 · 2분 5초');
  expect([18_000, 725_000, 4_500_000, 120_000, 3_600_999].map(answerDuration))
    .toEqual(['18초', '12분 5초', '1시간 15분', '2분', '1시간']);
});
