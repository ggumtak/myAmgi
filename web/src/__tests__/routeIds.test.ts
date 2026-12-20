import { expect, it } from 'vitest';
import { parseHashRoute } from '../App';

it('does not route a rounded id to a different editor, reviewer or deck', () => {
  const id = '9007199254740993';
  for (const route of ['#/deck/', '#/deck-options/', '#/study/', '#/note/', '#/note/new?deck=']) {
    expect(parseHashRoute(route + id)).toEqual({ kind: 'decks' });
  }
  expect(parseHashRoute('#/notetype/' + id)).toEqual({ kind: 'notetypeEdit', notetypeId: id });
  expect(parseHashRoute('#/study/42?jlpt=review')).toEqual({ kind: 'study', deckId: 42, mode: 'jlpt-review' });
});
