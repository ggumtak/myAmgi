import Long from 'long';
import { Writer } from 'protobufjs/light.js';
import { beforeEach, expect, it, vi } from 'vitest';
import anki from '../anki/generated';
import type { DeckTreeNode } from '../anki/decks';
import { rows } from '../anki/noteFields';
import { readReviews } from './data';
import { readOrder } from './reviewQueue';

vi.mock('../anki/noteFields', () => ({ rows: vi.fn() }));
beforeEach(() => { vi.resetAllMocks(); });

const hex = (bytes: Uint8Array) => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');

it('keeps adjacent 64-bit preset ids separate when choosing a deck order', async () => {
  const preset = (newMix: number) => hex(anki.deck_config.DeckConfig.Config.encode({ newMix }).finish());
  const normal = (id: string) => {
    const message = anki.decks.Deck.Normal.encode({ configId: Long.fromString(id) }).finish();
    return hex(Writer.create().uint32(10).bytes(message).finish());
  };
  const a = '9007199254740992', b = '9007199254740993';
  vi.mocked(rows).mockImplementation(async sql => {
    const id = (value: string) => sql.includes('cast(id as text)') ? value : Number(value);
    return [[id(a), 'preset', preset(1)], [id(b), 'preset', preset(2)],
      [id('11'), 'deck', normal(a)], [id('12'), 'deck', normal(b)], [id(b), 'deck', normal(a)]];
  });
  const order = await readOrder();
  expect(order(11)).toBe(1);
  expect(order(12)).toBe(2);
  expect(order(b)).toBe(1);
  expect(order(a)).toBeUndefined();
  expect(rows).toHaveBeenCalledOnce();
});

const node = (deckId: string, fresh: number, reviews: number, learning = 0, children: DeckTreeNode[] = []) =>
  ({ deckId: Long.fromString(deckId), newCount: fresh, reviewCount: reviews, learnCount: learning,
    intradayLearning: 0, children }) as unknown as DeckTreeNode;
const clock = { today: 3, start: 86400000, cutoff: 172800 };

it('reads a long deck description and isolates malformed hex instead of silently dropping a nibble', async () => {
  const bytes = anki.decks.Deck.Normal.encode({ configId: Long.fromInt(41), description: 'x'.repeat(64 * 1024) }).finish();
  const large = hex(Writer.create().uint32(10).bytes(bytes).finish()).toUpperCase();
  const config = hex(anki.deck_config.DeckConfig.Config.encode({ newMix: 1 }).finish());
  vi.mocked(rows).mockResolvedValue([
    ['41', 'preset', config], ['12', 'deck', large],
    ['13', 'deck', '0A020829F'], ['14', 'deck', '0A020829??'],
  ]);
  const order = await readOrder();
  expect(order(12)).toBe(1);
  expect(order(13)).toBeUndefined();
  expect(order(14)).toBeUndefined();
});

it('skips order metadata entirely when no deck can mix new cards and reviews', async () => {
  const tree = node('0', 4, 9, 0, [node('11', 4, 0), node('12', 0, 9)]);
  vi.mocked(rows).mockImplementation(async sql => sql.includes('deck_config') ? [] : [['12', 'words', 'N5', 9, 0, 0, 0, 0]]);
  const result = await readReviews('N2', tree, clock);
  expect(result.words?.due).toBe(9);
  expect(rows).toHaveBeenCalledOnce();
});

it('binds only eligible deck ids without converting through Number or pruning a capped parent', async () => {
  const large = '9007199254740993';
  const tree = node('0', 0, 0, 0, [
    node('13', 0, 0, 0, [node(large, 1, 3), node('15', 2, 0, 1)]),
    node('16', 1, 0), node('17', 0, 2),
  ]);
  vi.mocked(rows).mockResolvedValue([]);
  await readReviews('N2', tree, clock);
  const order = vi.mocked(rows).mock.calls.find(([sql]) => sql.includes('deck_config'))!;
  expect(order[0]).toMatch(/from decks where id in \(\?,\?\)/);
  expect(order[1]).toEqual([large, '15']);
  expect(rows).toHaveBeenCalledTimes(2);
});

it('bounds deck ids and descriptions even beyond the bind budget', async () => {
  const tree = node('0', 0, 0, 0, Array.from({ length: 1100 }, (_, i) => node(String(i + 1), 1, 1)));
  const normal = anki.decks.Deck.Normal.encode({ configId: 41, description: 'x'.repeat(65536) }).finish();
  const prefix = hex(Writer.create().uint32(10).bytes(normal).finish().slice(0, 32));
  vi.mocked(rows).mockResolvedValueOnce([['41', 'preset', '']]).mockResolvedValueOnce([['1100', 'prefix', prefix]]);
  const order = await readOrder(undefined, tree);
  expect(order(1100)).toBe(0);
  expect(vi.mocked(rows).mock.calls.map(([, ids]) => ids.length)).toEqual([900, 200]);
  for (const [sql] of vi.mocked(rows).mock.calls) expect(sql).toContain('hex(substr(kind,1,32)) from decks where id in');
});

it('loads only the needed deck and its preset on a version refresh', async () => {
  const tree = node('0', 2, 2, 0, [node('11', 1, 1), node('12', 1, 1)]);
  const message = anki.decks.Deck.Normal.encode({ configId: 42 }).finish();
  const normal = hex(Writer.create().uint32(10).bytes(message).finish());
  const config = hex(anki.deck_config.DeckConfig.Config.encode({ newMix: 1 }).finish());
  vi.mocked(rows).mockResolvedValueOnce([['12', 'deck', normal]]).mockResolvedValueOnce([['42', config]]);
  const order = await readOrder(undefined, tree, rows, new Set(['12']));
  expect(order(12)).toBe(1);
  expect(order(11)).toBeUndefined();
  expect(vi.mocked(rows).mock.calls.map(([, args]) => args)).toEqual([['12'], ['42']]);
  expect(vi.mocked(rows).mock.calls[0][0]).not.toContain('deck_config');
});
