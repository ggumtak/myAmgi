import { expect, it, vi } from 'vitest';
import { questionReader, questionSource } from '../anki/noteFields';
import { DeadlineError, OPTIONAL_DEADLINE_MS, optionalDeadline, optionalRead, returnRefresh, RETURN_REFRESH_GAP_MS } from './optionalRead';
import { buildSet, loadQuestions, type QuestionData } from './questions/catalog';

vi.mock('../anki/noteFields', () => ({ questionReader: vi.fn(), questionSource: vi.fn(),
  questionIndex: async () => [{ id: 1, fields: { JLPT: 'N3', QuestionType: 'usage' }, tags: '' }] }));
vi.mock('../anki/search', () => ({ searchNotes: async () => [1] }));
vi.mock('./questions/storage', () => ({ readLog: async () => ({}) }));

it('bounds manual and quick sets and never excludes questions from a late batch', async () => {
  vi.useFakeTimers();
  try {
    for (const path of ['custom', 'daily', 'exam'] as const) {
      const data = { blocks: [{ ids: [1], level: 'N3', type: 'usage' }], excluded: new Set<number>() } as QuestionData;
      let finish!: () => void;
      vi.mocked(questionReader).mockResolvedValueOnce(() => new Promise(resolve => {
        finish = () => resolve(new Map());
      }));
      const result = buildSet(data, ['N3'], 'mixed', 1, [], new AbortController().signal, path).catch(e => e);
      await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS);
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(await result).toBeInstanceOf(DeadlineError);
      expect(data.excluded.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    }
  } finally {
    vi.useRealTimers();
  }
});

it('shares a failed question RPC across routes and retries just that read on demand', async () => {
  const source = vi.mocked(questionSource).mockRejectedValueOnce(new Error('RPC failed'))
    .mockResolvedValue({ name: 'Synthetic', collection: 'test' });
  const questions = optionalRead(() => loadQuestions('N3'));
  const other = vi.fn(async () => 'ready');
  const kanji = optionalRead(other);
  await Promise.all([kanji.load(), questions.load()]);
  expect(questions.get()).toEqual({ pending: false, failed: true, reason: 'error' });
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

it('settles at the optional deadline and ignores a late generation', async () => {
  vi.useFakeTimers();
  try {
    // The loader ignores its signal and answers late. Each call resolves to its own generation.
    const resolvers: ((value: string | null) => void)[] = [];
    const rejecters: ((error: Error) => void)[] = [];
    const read = optionalRead(() => new Promise<string | null>((resolve, reject) => {
      resolvers.push(resolve);
      rejecters.push(reject);
    }));
    const seen: ReturnType<typeof read.get>[] = [];
    read.subscribe(() => seen.push(read.get()));

    void read.load();
    await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS - 1);
    expect(read.get()).toEqual({ pending: true, failed: false });
    await vi.advanceTimersByTimeAsync(1);
    // No spinner after the deadline: a failed state with an inline retry.
    expect(read.get()).toEqual({ pending: false, failed: true, reason: 'timeout' });
    resolvers[0]('late');
    await vi.advanceTimersByTimeAsync(0);
    expect(read.get().value).toBeUndefined();

    void read.retry();
    expect(read.get()).toEqual({ pending: true, failed: false });
    resolvers[1]('fresh');
    await vi.advanceTimersByTimeAsync(0);
    expect(read.get()).toEqual({ pending: false, failed: false, value: 'fresh' });

    // A failed refresh keeps the previous value of the same read, marked stale.
    void read.refresh();
    rejecters[2](new Error('engine'));
    await vi.advanceTimersByTimeAsync(0);
    expect(read.get()).toEqual({ pending: false, failed: true, reason: 'error', value: 'fresh', stale: true });
    void read.retry();
    expect(read.get()).toEqual({ pending: true, failed: false, value: 'fresh', stale: true });
    resolvers[3](null);
    await vi.advanceTimersByTimeAsync(0);
    expect(read.get()).toEqual({ pending: false, failed: true, reason: 'empty' });

    // Cancel supersedes: the cancelled result is dropped and the next load starts a new read.
    void read.retry();
    const before = seen.length;
    read.cancel();
    resolvers[4]('cancelled');
    await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS * 2);
    expect(seen.length).toBe(before);
    void read.load();
    expect(resolvers).toHaveLength(6);
    resolvers[5]('again');
    await vi.advanceTimersByTimeAsync(0);
    expect(read.get().value).toBe('again');
    expect(vi.getTimerCount()).toBe(0);

    // The parent abort settles at once even when the work ignores it.
    const parent = new AbortController();
    const pending = optionalDeadline(() => new Promise(() => {}), parent.signal);
    parent.abort(new Error('left'));
    await expect(pending).rejects.toThrow('left');
    await expect(optionalDeadline(() => new Promise(() => {}), parent.signal)).rejects.toThrow('left');
    const late = optionalDeadline(() => new Promise(() => {}), new AbortController().signal);
    const check = expect(late).rejects.toBeInstanceOf(DeadlineError);
    await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS);
    await check;
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('shares a refresh of a previous value and releases it only after the last subscriber leaves', async () => {
  const signals: AbortSignal[] = [];
  const read = optionalRead(async signal => {
    signals.push(signal);
    if (signals.length === 1) return 'previous';
    if (signals.length === 2) return new Promise<string>(() => {});
    return 'next';
  });
  const leaveA = read.subscribe(() => {});
  const leaveB = read.subscribe(() => {});
  await read.load();
  const pending = read.refresh();
  void read.refresh();
  void read.retry();
  expect(signals).toHaveLength(2);
  expect(read.get()).toEqual({ pending: true, failed: false, stale: true, value: 'previous' });
  leaveA();
  expect(signals[1].aborted).toBe(false);
  leaveB();
  expect(signals[1].aborted).toBe(true);
  await pending;
  await read.load();
  expect(read.get()).toEqual({ pending: false, failed: false, value: 'next' });
});

it('uses the snapshot review result immediately and retries a failed one only on demand', async () => {
  const reload = vi.fn(async () => 'new');
  const good = optionalRead(reload, 'snapshot');
  const failed = optionalRead(reload, null);
  await Promise.all([good.load(), failed.load()]);
  expect(reload).not.toHaveBeenCalled();
  expect(good.get()).toEqual({ pending: false, failed: false, value: 'snapshot' });
  expect(failed.get()).toMatchObject({ pending: false, failed: true });
  await failed.retry();
  expect(reload).toHaveBeenCalledOnce();
  expect(failed.get().value).toBe('new');
});

it('cancels the other branches of a failed batch before they can queue more engine reads', async () => {
  const parent = new AbortController();
  const failure = Error('first read failed');
  let sibling!: AbortSignal;
  for (const sync of [false, true]) {
    const batch = optionalDeadline(signal => {
      sibling = signal;
      if (sync) throw failure;
      return Promise.all([Promise.reject(failure), new Promise(() => {})]);
    }, parent.signal);
    await expect(batch).rejects.toBe(failure);
    expect(sibling.aborted).toBe(true);
    expect(sibling.reason).toBe(failure);
    expect(parent.signal.aborted).toBe(false);
  }
});

it('cleans up a synchronous optional loader failure and releases parent listeners on success', async () => {
  vi.useFakeTimers();
  try {
    const parent = new AbortController();
    const remove = vi.spyOn(parent.signal, 'removeEventListener');
    const failed = optionalRead(() => { throw new Error('invalid query'); });
    await failed.load();
    expect(failed.get()).toEqual({ pending: false, failed: true, reason: 'error' });
    expect(vi.getTimerCount()).toBe(0);
    await expect(optionalDeadline(() => { throw Error('sync'); }, parent.signal)).rejects.toThrow('sync');
    await expect(optionalDeadline(async () => 42, parent.signal)).resolves.toBe(42);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('runs one refresh when focus and visibility both fire, and none right after a load', async () => {
  vi.useFakeTimers();
  try {
    const run = vi.fn();
    let loadedAt: number | undefined;
    let hidden = false;
    const { handler, cancel } = returnRefresh(run, () => loadedAt, () => hidden);
    // Returning to the app: focus and visibilitychange in the same task.
    handler();
    handler();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledOnce();
    // A load that finished less than 30 s ago is reused.
    loadedAt = Date.now();
    await vi.advanceTimersByTimeAsync(RETURN_REFRESH_GAP_MS - 1);
    handler();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    handler();
    handler();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);
    // Hidden pages and an unmount in between run nothing.
    loadedAt = undefined;
    hidden = true;
    handler();
    hidden = false;
    handler();
    cancel();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('rechecks an ongoing or just finished load on the next task and tolerates a clock rollback', async () => {
  vi.useFakeTimers();
  try {
    let at: number | null | undefined;
    const run = vi.fn(() => { at = null; });
    const { handler } = returnRefresh(run, () => at);
    handler();
    at = Date.now();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).not.toHaveBeenCalled();
    vi.setSystemTime(at - 1000);
    handler();
    await vi.advanceTimersByTimeAsync(150);
    expect(run).toHaveBeenCalledOnce();
    handler(); // visibilitychange in a later task, while the first read still owns the refresh
    await vi.advanceTimersByTimeAsync(10);
    expect(run).toHaveBeenCalledOnce();
    at = undefined; // that read failed, so a later return can try again
    handler();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
