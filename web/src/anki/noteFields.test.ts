import { beforeEach, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ rpcs: [] as string[], sql: [] as { sql: string; args: unknown[] }[] }));

// The full notetype RPCs must not be used: they carry every template and the CSS, and a
// shared-deck notetype id above 2^53 would have to pass through them.
vi.mock('./notetypes', () => ({
  getNotetypeNames: async () => { calls.rpcs.push('getNotetypeNames'); throw Error('unexpected'); },
  getNotetype: async () => { calls.rpcs.push('getNotetype'); throw Error('unexpected'); },
}));
vi.mock('./rpc', () => ({
  encodeJsonBytes: (value: unknown) => value,
  decodeJsonBytes: (query: { sql: string; args: unknown[] }) => {
    if (!query.sql.includes('from fields') || query.args[0] === 'Missing') return [];
    if (query.args[0] === 'Gap') return [[0, 0, 'A'], [0, 2, 'B'], [1, 0, 'C']];
    if (query.args[0] === 'Duplicate') return [[0, 0, 'A'], [1, 0, 'B'], [1, 0, 'C']];
    return [[0, 0, 'Word'], [0, 1, 'Reading'], [1, 0, 'Card']];
  },
  rpc: async (_method: string, _req: unknown, _res: unknown, body: { json: { sql: string; args: unknown[] } }) => {
    calls.sql.push(body.json);
    return { json: body.json };
  },
}));

beforeEach(() => { calls.rpcs = []; calls.sql = []; });

it('never shifts the next field or template into a missing or duplicated ordinal', async () => {
  const { notetypeByName } = await import('./noteFields');
  for (const name of ['Gap', 'Duplicate']) {
    await expect(notetypeByName(name)).rejects.toThrow();
  }
  expect(calls.rpcs).toEqual([]);
  expect(calls.sql).toHaveLength(2);
});

it('keeps notetype ids above 2^53 exact and resolves them by name in SQL', async () => {
  const { characterCards, notetypeByName, questionReader, vocabularyFields } = await import('./noteFields');
  expect(await notetypeByName('Missing')).toBeUndefined();
  expect(await notetypeByName('Big')).toEqual({ fields: [{ name: 'Word' }, { name: 'Reading' }], templates: [{ name: 'Card' }] });
  expect(calls.sql.map(q => q.args)).toEqual([['Missing', 'Missing'], ['Big', 'Big']]);
  calls.sql = [];
  await (await questionReader('Adjacent'))([1, 2]);
  await vocabularyFields('Big', 0, 0, -1);
  expect(calls.sql.at(-1)?.sql).toContain('cast(n.id as text)');
  await characterCards('Big', 0);
  expect(calls.rpcs).toEqual([]);
  for (const query of calls.sql) {
    expect(query.sql).toContain('(select id from notetypes where name = ?)');
    expect(query.args).toContain(query.sql.includes('id in (') || query.sql.includes('from fields') ? 'Adjacent' : 'Big');
    expect(query.args.every(a => typeof a !== 'number' || Number.isSafeInteger(a))).toBe(true);
  }
  await expect(questionReader('Missing')).rejects.toThrow();
});
