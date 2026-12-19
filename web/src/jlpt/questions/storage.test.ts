import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setConfigJson } from '../../anki/config';
import type { HostPrefs } from '../../host';
import { allAttempts, journalKey, maxPerMonth, readLog, repairLog, storeAttempt } from './storage';
import type { Attempt } from './types';

const config = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../../anki/config', () => ({
  configByPrefix: async (prefix: string) => Object.fromEntries([...config].filter(([k]) => k.startsWith(prefix))),
  getConfigJson: async (key: string) => config.get(key) ?? null,
  setConfigJson: vi.fn(async (key: string, value: unknown) => { config.set(key, value); }),
}));

const first: Attempt = {
  noteId: 9, choice: 'choice-3', level: 'N3', type: 'usage', mode: 'practice', correct: false,
  unknown: false, ms: 1121, at: 10000, day: '2027-01-03',
};
const second: Attempt = {
  ...first, noteId: 10, choice: null, unknown: true, mode: 'exam', finished: 70,
};
const load = () => readLog('synthetic');
function device() {
  const prefs: HostPrefs = {};
  const write = async (patch: HostPrefs) => { Object.assign(prefs, patch); return true; };
  const dirty = vi.fn();
  return { prefs, dirty, save: async (a: Attempt) => storeAttempt(await load(), async () => prefs, a, write, dirty) };
}

describe('v1 attempt journal', () => {
  beforeEach(() => { config.clear(); vi.clearAllMocks(); });

  it('unions equal timestamps from independent writers and only replaces the edited answer', async () => {
    const phone = device();
    const tablet = device();
    await phone.save(first);
    await tablet.save(second);
    expect(config.size).toBe(2);
    const annotated = { ...first, reason: '실수' } as const;
    await phone.save(annotated);
    const log = await load();
    const attempts = allAttempts(log, tablet.prefs);
    expect(attempts).toHaveLength(2);
    expect(attempts).toContainEqual(annotated);
    expect(attempts).toContainEqual(second);
    await repairLog(log, phone.prefs, async () => phone.prefs, phone.dirty);
    expect(phone.dirty).toHaveBeenCalledTimes(2);
    expect(JSON.stringify([...config.values()])).not.toContain('실수');
    await phone.save(first);
    expect(allAttempts(await load(), {})).toContainEqual(first);
  });

  it('repairs only local records, never carries the journal into a different collection', async () => {
    const phone = device();
    const tablet = device();
    await phone.save(first);
    const [key] = config.keys();
    await tablet.save(second);
    config.delete(key);
    const overwritten = await load();
    expect(allAttempts(overwritten, tablet.prefs)).toEqual([second]);
    expect(allAttempts(overwritten, phone.prefs)).toHaveLength(2);
    const foreign = { collection: 'other', shards: {} };
    expect(allAttempts(foreign, phone.prefs)).toEqual([]);
    await repairLog(foreign, phone.prefs, async () => phone.prefs, phone.dirty);
    expect(config.size).toBe(1);
    await repairLog(overwritten, phone.prefs, async () => phone.prefs, phone.dirty);
    expect(config.size).toBe(2);
    expect(allAttempts(await load(), {})).toHaveLength(2);
  });

  it('bounds the active slot and rotates it next year, retaining other months', async () => {
    const phone = device();
    await phone.save(first);
    const [key] = config.keys();
    const [tuple] = config.get(key) as number[][];
    config.set(key, Array.from({ length: maxPerMonth }, (_, i) => [i + 1, ...tuple.slice(1)]));
    await phone.save({ ...first, at: first.at + 1 });
    const january = allAttempts(await load(), {});
    expect(january).toHaveLength(maxPerMonth);
    expect(january.at(-1)?.at).toBe(first.at + 1);
    await phone.save({ ...second, day: '2027-02-08' });
    await phone.save({ ...first, at: first.at + 2, day: '2028-01-01' });
    expect(config.size).toBe(2);
    expect(allAttempts(await load(), {}).map(a => a.day)).toEqual(['2027-02-08', '2028-01-01']);
  });

  it('does not publish an optimistic journal from a remounted view before the local save succeeds', async () => {
    const phone = device();
    const log = await load();
    await expect(storeAttempt(log, async () => phone.prefs, first, async patch => {
      void repairLog(log, patch, async () => phone.prefs, phone.dirty);
      return false;
    }, phone.dirty)).rejects.toThrow();
    expect(config.size).toBe(0);
    expect(phone.dirty).not.toHaveBeenCalled();
    await phone.save(first);
    expect(allAttempts(await load(), {})).toEqual([first]);
  });

  it('serializes remounted writers with repair and reports a restored shard', async () => {
    const phone = device();
    await Promise.all([phone.save(first), phone.save({ ...second, at: first.at + 1 })]);
    expect(config.size).toBe(1);
    expect(allAttempts(await load(), {})).toHaveLength(2);
    config.clear();
    const log = await load();
    expect(await repairLog(log, phone.prefs, async () => phone.prefs, phone.dirty)).toBe(true);
    expect(log.restored).toBe(true);
    expect(allAttempts(await load(), {})).toHaveLength(2);
  });

  it('decodes the original six v1 type indices alongside appended grammar attempts', async () => {
    const key = 'myamgi.jlpt.q1.' + 'b'.repeat(24) + '.01';
    config.set(key, Array.from({ length: 9 }, (_, i) =>
      [10000 + i, 20270103, 20 + i, i, 3, i === 7 ? 'segment-1' : 'choice-1', 2, 100]));
    expect(allAttempts(await load(), {}).map(a => a.type)).toEqual([
      'kanji_reading', 'orthography', 'context_defined', 'paraphrase', 'usage', 'word_formation',
      'grammar_form', 'sentence_arrangement', 'passage_blank',
    ]);
  });

  it('rejects corrupt config values, malformed choices and impossible dates', async () => {
    const key = 'myamgi.jlpt.q1.' + 'a'.repeat(24) + '.01';
    const valid = [10000, 20270103, 9, 4, 3, 'choice-3', 0, 1121];
    config.set(key, [null, 'junk', [0], [1, 20270132, ...valid.slice(2)],
      [...valid.slice(0, 5), '<bad>', 0, 100], [...valid.slice(0, 5), null, 7, 123], valid]);
    config.set(key + '.unknown', [valid]);
    config.set(key.replace('.01', '.12'), [valid]);
    expect(allAttempts(await load(), {})).toEqual([first]);
  });

  it('preserves a failed config write locally and never publishes if durable local storage failed', async () => {
    const phone = device();
    vi.mocked(setConfigJson).mockRejectedValueOnce(new Error('temporary failure'));
    expect(await phone.save(first)).toBe(false);
    expect(phone.prefs[journalKey]).toBeDefined();
    expect(allAttempts(await load(), phone.prefs)).toEqual([first]);
    await repairLog(await load(), phone.prefs, async () => phone.prefs, phone.dirty);
    expect(allAttempts(await load(), {})).toEqual([first]);
    await expect(storeAttempt(await load(), async () => phone.prefs, second, async () => false, phone.dirty)).rejects.toThrow();
    expect(allAttempts(await load(), {})).toEqual([first]);
  });
});
