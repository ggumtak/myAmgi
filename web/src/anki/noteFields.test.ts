import Long from 'long';
import { beforeEach, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ ids: [] as unknown[], sql: [] as { sql: string; args: unknown[] }[] }));
// A shared-deck notetype id above Number.MAX_SAFE_INTEGER, as real imported decks have.
const big = Long.fromString('3622249862792070151');
const adjacent = big.add(1);

vi.mock('./notetypes', () => ({
  getNotetypeNames: async () => [{ id: big, name: 'Big' }, { id: adjacent, name: 'Adjacent' }],
  getNotetype: async (id: unknown) => {
    calls.ids.push(id);
    return { fields: [{ name: 'Word' }], templates: [{ name: 'Card' }] };
  },
}));
vi.mock('./rpc', () => ({
  encodeJsonBytes: (value: unknown) => value,
  decodeJsonBytes: () => [],
  rpc: async (_method: string, _req: unknown, _res: unknown, body: { json: { sql: string; args: unknown[] } }) => {
    calls.sql.push(body.json);
    return { json: [] };
  },
}));

beforeEach(() => { calls.ids = []; calls.sql = []; });

it('keeps notetype ids above 2^53 exact and resolves them by name in SQL', async () => {
  const { characterCards, notetypeByName, questionReader, vocabularyFields } = await import('./noteFields');
  expect(await notetypeByName('Missing')).toBeUndefined();
  await notetypeByName('Big');
  await (await questionReader('Adjacent'))([1, 2]);
  expect(calls.ids[0]).toBe(big);
  expect(calls.ids[1]).toBe(adjacent);
  await vocabularyFields('Big', 0, 0, -1);
  await characterCards('Big', 0);
  for (const query of calls.sql) {
    expect(query.sql).toContain('(select id from notetypes where name = ?)');
    expect(query.args).toContain(query.sql.includes('id in (') ? 'Adjacent' : 'Big');
    expect(query.args.every(a => typeof a !== 'number' || Number.isSafeInteger(a))).toBe(true);
  }
  await expect(questionReader('Missing')).rejects.toThrow();
});
