import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { DeckTreeNode } from '../../anki/decks';
import { copy } from '../../copy/remaining';
import { DeckRows } from './DeckListView';
import { HomeAnswers, DeckCounts, answerDuration } from './DeckCounts';
import { homeDeckRows } from './deckTree';
import { filterAndSortDeckGroups, scheduledTotal } from './deckListLogic';

it('counts top levels once and labels all zeros', () => {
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
  const props = { groups, isWide: false, selectedDeckId: null, collectionVersion: 1, openMenu() {},
    handleRowTap() {}, handleToggleCollapse() {} };
  const html = renderToStaticMarkup(<DeckRows {...props} />);
  expect(html.match(/class="amgi-deck-counts/g)).toHaveLength(4);
  expect(html).toContain(copy['home.deckCounts']('A', 3, 1, 5));
  const name = 'A::B::C, 새 카드 0장, 학습 중 0장, 복습 0장';
  expect(html).toContain(name);
  const search = renderToStaticMarkup(<DeckRows {...props} matches={[c]} />);
  expect(search).toContain(name);
  expect(search).toContain('is-filtered');
  expect(search.match(/>0<\/b>/g)).toHaveLength(3);
  const counts = renderToStaticMarkup(<DeckCounts counts={zero} />);
  for (const label of ['새 카드', '학습 중', '복습']) expect(counts).toContain(label);
  expect(counts.match(/is-zero/g)).toHaveLength(3);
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
