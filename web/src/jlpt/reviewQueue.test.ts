import Long from 'long';
import { Writer } from 'protobufjs/light.js';
import { expect, it, vi } from 'vitest';
import anki from '../anki/generated';
import { rows } from '../anki/noteFields';
import { readOrder } from './reviewQueue';

vi.mock('../anki/noteFields', () => ({ rows: vi.fn() }));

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
