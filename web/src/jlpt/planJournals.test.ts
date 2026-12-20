import { beforeEach, expect, it, vi } from 'vitest';
import { configByPrefix, setConfigJson } from '../anki/config';
import { questionSource } from '../anki/noteFields';
import { planJournals } from './planJournals';

vi.mock('../anki/config', () => ({ configByPrefix: vi.fn(), setConfigJson: vi.fn() }));
vi.mock('../anki/noteFields', () => ({ questionSource: vi.fn(), questionIndex: async () => [], rows: async () => [] }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(questionSource).mockResolvedValue({ available: true, collection: '123/9007199254740993' });
});

it('shares one plan config response across journals and never mixes their namespaces', async () => {
  const writer = 'a'.repeat(24);
  const answer = [10000, 20270103, 9, 4, 3, 'choice-3', 0, 1121];
  const values = {
    ['myamgi.jlpt.practice1.' + writer]: { books: [] },
    ['myamgi.jlpt.mock1.' + 'b'.repeat(24)]: { mocks: [] },
    ['myamgi.jlpt.q1.' + writer + '.01']: [answer],
    ['myamgi.jlpt.xx.' + 'c'.repeat(24) + '.01']: [answer],
  };
  const fetch = vi.mocked(configByPrefix).mockResolvedValue(values);
  const source = planJournals('123', 'N2');
  expect(fetch).not.toHaveBeenCalled();
  await source.load();
  const { practice, mock, questions, dailyQuestions } = source.get().value!;
  expect(questionSource).not.toHaveBeenCalled();
  await dailyQuestions.load();
  await questions.load();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect([...practice.parts.keys()]).toEqual([writer]);
  expect([...mock.parts.keys()]).toEqual(['b'.repeat(24)]);
  const log = questions.get().value!.log;
  expect(log).toEqual({ collection: '123/9007199254740993', shards: { [writer + '.01']: [answer] } });
  expect(dailyQuestions.get().value!.log).toBe(log);
  expect(setConfigJson).not.toHaveBeenCalled();
});

it('retries only on demand and never reuses a previous plan snapshot for a new collection', async () => {
  const fetch = vi.mocked(configByPrefix).mockRejectedValueOnce(new Error('busy')).mockResolvedValue({});
  const old = planJournals('123', 'N2');
  await old.load();
  await old.load();
  expect(fetch).toHaveBeenCalledOnce();
  expect(old.get().failed).toBe(true);
  await old.retry();
  expect(old.get().value!.mock.stamp).toBe('123');
  const next = planJournals('456', 'N2');
  await next.load();
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(next.get().value!.mock.stamp).toBe('456');
  const { questions, dailyQuestions } = next.get().value!;
  await Promise.all([questions.load(), dailyQuestions.load()]);
  expect(questions.get().failed).toBe(true);
  expect(dailyQuestions.get().failed).toBe(true);
  expect(setConfigJson).not.toHaveBeenCalled();
});
