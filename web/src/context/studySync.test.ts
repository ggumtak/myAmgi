import { expect, it } from 'vitest';
import { decideHidden, shouldFlush } from './studySync';

const study = ['#/study/1', '#/study/9007199254740993?jlpt=1&loop=1', '#/study/2?jlpt=review',
  '#/jlpt/questions', '#/jlpt/questions?set=daily', '#/jlpt/questions?set=retry'];

it('defers only eligible study and question routes with explicit opt-in', () => {
  for (const hash of study) {
    expect(decideHidden(false, hash, true)).toBe('ignore');
    expect(decideHidden(true, hash, true)).toBe('defer');
    expect(decideHidden(true, hash, false)).toBe('run');
  }
  for (const hash of ['', '#/decks', '#/jlpt', '#/study/', '#/study/1/edit', '#/jlpt/questions2']) {
    expect(decideHidden(true, hash, true)).toBe('run');
    expect(decideHidden(false, hash, false)).toBe('ignore');
  }
});

it('requires pending work, visibility, a safe screen and eligibility together', () => {
  for (let mask = 0; mask < 16; mask++) {
    expect(shouldFlush(!!(mask & 1), !!(mask & 2), !!(mask & 4), !!(mask & 8))).toBe(mask === 15);
  }
});
