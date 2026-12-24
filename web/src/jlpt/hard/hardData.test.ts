import { expect, it, vi } from 'vitest';
import { answerRound, mark, pickRound, plain, practised, skipRound, startRound, type HardCard, type HardSource } from './hardData';

vi.mock('../../anki/noteFields', () => ({ rows: vi.fn() }));
vi.mock('../reviewQueue', () => ({ timing: vi.fn() }));

const DAY = 86_400_000;
const now = Date.parse('2026-12-24T12:00:00+09:00');
const card = (id: number, more: Partial<HardCard> = {}): HardCard =>
  ({ id: String(id), note: String(id), days: 3, last: id, waiting: false, text: 'w' + id, reading: '', meaning: '', ...more });
const source = (...cards: HardCard[]): HardSource => ({ stamp: '1', cards });
const ids = (cards: HardCard[]) => cards.map(c => c.id).join(' ');

it('reads a field as plain text, also when it was cut inside a tag', () => {
  expect(plain('<style>.a{b:c}</style><div>漢<ruby>字<rt>じ</rt></ruby> &amp; [sound:a.mp3]x</div><span cl')).toBe('漢 字 & x');
  expect(plain('&amp;lt;')).toBe('&lt;');
});

it('takes the most missed cards that rested and are not in the reviews of today', () => {
  const all = source(card(1, { days: 6, waiting: true }), card(2, { days: 5 }), card(3), card(4), card(5), card(6), card(7, { days: 9 }));
  const prefs = mark(all, {}, '7', '2026-12-23', now - DAY);
  expect(ids(pickRound(all, practised(all, prefs), now))).toBe('2 6 5 4 3');
  // Three days later it is back on top.
  expect(ids(pickRound(all, practised(all, prefs), now + 2 * DAY))).toBe('7 2 6 5 4');
  // Those practised come in the order of their practice, waiting or not.
  const both = source(card(1, { waiting: true }), card(2));
  expect(ids(pickRound(both, practised(both, mark(both, mark(both, {}, '1', 'd', now - 9), '2', 'd', now - 5)), now))).toBe('1 2');
  // With nothing else left, a waiting card comes before one that has not rested, then the oldest practice.
  const few = source(card(1, { waiting: true }), card(2), card(3));
  let kept = mark(few, {}, '3', 'd', now - DAY);
  kept = mark(few, kept, '2', 'd', now - 5);
  expect(ids(pickRound(few, practised(few, kept), now))).toBe('1 3 2');
});

it('forgets marks of another collection and of cards long gone', () => {
  const one = source(card(1), card(2));
  const old = mark(one, {}, '1', '2026-12-01', now - 20 * DAY);
  expect(Object.keys(practised(one, mark(one, old, '2', '2026-12-24', now)))).toEqual(['2']);
  expect(practised({ ...one, stamp: '2' }, old)).toEqual({});
  expect(practised(one, { 'jlpt.hard.v1': { stamp: '1' } })).toEqual({});
});

it('brings a missed card back after the others and ends when all are known', () => {
  let round = startRound([card(1), card(2), card(3)]);
  round = answerRound(round, false);
  expect(ids(round.queue)).toBe('2 3 1');
  round = answerRound(answerRound(round, true), true);
  expect(round.cleared).toHaveLength(2);
  // Alone, it is not asked twice in a row.
  round = answerRound(round, false);
  expect(ids(round.queue)).toBe('2 1');
  round = answerRound(round, true);
  expect(round.cleared).toHaveLength(2);
  round = answerRound(round, true);
  expect(round.queue).toEqual([]);
  expect(ids(round.cleared)).toBe('2 3 1');
  expect(round.size).toBe(3);
  expect(skipRound(startRound([card(1), card(2)]))).toMatchObject({ queue: [card(2)], cleared: [], size: 1 });
  // A known card that only stood between is not one of those left.
  const between = answerRound(answerRound(startRound([card(1), card(2)]), true), false);
  expect(skipRound(between)).toMatchObject({ queue: [card(2)], size: 2 });
  // The only card there is comes straight back.
  expect(ids(answerRound(startRound([card(1)]), false).queue)).toBe('1');
});
