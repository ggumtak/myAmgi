import Long from 'long';
import { expect, it } from 'vitest';
import type { DeckTreeNode } from '../../anki/decks';
import { flattenDeckTree, homeDeckRows } from './deckTree';

const deck = (id: string, children: DeckTreeNode[] = [], collapsed = false) =>
  ({ deckId: Long.fromString(id), name: 'D' + id, children, collapsed } as DeckTreeNode);

it('never makes an action target out of a rounded id, and keeps usable descendants', () => {
  const tree = deck('0', [deck('9007199254740992'), deck('9007199254740993', [deck('42')]), deck('3')]);
  expect(flattenDeckTree(tree).map(row => row.deckId)).toEqual([42, 3]);
  const { allRows, rows, unsupported } = homeDeckRows(tree);
  expect(unsupported).toBe(true);
  expect(rows).toEqual(allRows);
  expect(rows[0]).toMatchObject({ depth: 0, fullName: 'D9007199254740993::D42' });
});

it('keeps the same visible and searchable deck order with nested collapses', () => {
  const tree = deck('0', [deck('1', [deck('2', [deck('3')], true), deck('4')]), deck('5', [deck('6')], true), deck('7')]);
  const { allRows, rows, unsupported } = homeDeckRows(tree);
  expect(unsupported).toBe(false);
  expect(rows).toEqual(flattenDeckTree(tree));
  expect(rows.map(r => r.deckId)).toEqual([1, 2, 4, 5, 7]);
  expect(allRows.map(r => r.deckId)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(rows[0]).toBe(allRows[0]);
});
