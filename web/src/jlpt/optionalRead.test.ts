import { expect, it, vi } from 'vitest';
import { questionSource } from '../anki/noteFields';
import { optionalRead } from './optionalRead';
import { loadQuestions } from './questions/catalog';

vi.mock('../anki/noteFields', () => ({ questionSource: vi.fn(), questionIndex: async () => [{ id: 1, fields: { JLPT: 'N3', QuestionType: 'usage' }, tags: '' }] }));
vi.mock('../anki/search', () => ({ searchNotes: async () => [1] }));
vi.mock('./questions/storage', () => ({ readLog: async () => ({}) }));

it('shares a failed question RPC across routes and retries just that read on demand', async () => {
  const source = vi.mocked(questionSource).mockRejectedValueOnce(new Error('RPC failed'))
    .mockResolvedValue({ name: 'Synthetic', collection: 'test' });
  const questions = optionalRead(() => loadQuestions('N3'));
  const other = vi.fn(async () => 'ready');
  const kanji = optionalRead(other);
  await Promise.all([kanji.load(), questions.load()]);
  expect(questions.get()).toEqual({ pending: false, failed: true });
  expect(kanji.get().value).toBe('ready');
  await questions.load();
  expect(source).toHaveBeenCalledTimes(1);
  const listener = vi.fn();
  const unsubscribe = questions.subscribe(listener);
  await Promise.all([questions.retry(), questions.retry()]);
  expect(listener).toHaveBeenCalledTimes(2);
  unsubscribe();
  expect(questions.get().value?.ids).toEqual([1]);
  expect(source).toHaveBeenCalledTimes(2);
  expect(other).toHaveBeenCalledOnce();
});
