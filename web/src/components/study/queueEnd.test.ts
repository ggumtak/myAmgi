import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as anki from '../../anki';
import { queueEndReads } from './queueEnd';
import { OPTIONAL_DEADLINE_MS } from '../../jlpt/optionalRead';

afterEach(() => { vi.useRealTimers(); });

vi.mock('../../anki', () => ({
  congratsInfo: vi.fn(), graphs: vi.fn(), deckTree: vi.fn(),
  buildSearchTerm: (_: string, name: string) => 'deck:' + name,
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(anki.congratsInfo).mockResolvedValue({ secsUntilNextLearn: 60 } as never);
  vi.mocked(anki.graphs).mockResolvedValue({} as never);
  vi.mocked(anki.deckTree).mockResolvedValue({} as never);
});

describe('empty queue reads', () => {
  it('bounds only the JLPT wait and aborts it when a new queue replaces this one', async () => {
    vi.useFakeTimers();
    vi.mocked(anki.congratsInfo).mockImplementation(() => new Promise(() => {}));
    const done = vi.fn();
    const first = new AbortController();
    void queueEndReads(true, undefined, first.signal).then(done);
    first.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledExactlyOnceWith({ cg: null });
    const second = queueEndReads(true);
    await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS);
    expect(await second).toEqual({ cg: null });
    for (const [signal] of vi.mocked(anki.congratsInfo).mock.calls) expect(signal?.aborted).toBe(true);
    expect(anki.deckTree).not.toHaveBeenCalled();
    expect(anki.graphs).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the original unrestricted wait for ordinary study and normal JLPT study', async () => {
    vi.useFakeTimers();
    let finish!: () => void;
    vi.mocked(anki.congratsInfo).mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ secsUntilNextLearn: 5 } as never);
    }));
    const done = vi.fn();
    const read = queueEndReads(false).then(done);
    await vi.advanceTimersByTimeAsync(OPTIONAL_DEADLINE_MS * 5);
    expect(done).not.toHaveBeenCalled();
    finish();
    await read;
    expect(done.mock.calls[0][0].cg.secsUntilNextLearn).toBe(5);
  });

  it('reads only congratsInfo at the end of a JLPT review-only session', async () => {
    const result = await queueEndReads(true, 'N5');
    expect(result).toEqual({ cg: { secsUntilNextLearn: 60 } });
    expect(anki.congratsInfo).toHaveBeenCalledOnce();
    expect(anki.graphs).not.toHaveBeenCalled();
    expect(anki.deckTree).not.toHaveBeenCalled();
  });

  it('keeps the deck stats, streak and deck tree reads for regular study', async () => {
    const result = await queueEndReads(false, 'N5');
    expect(result.full).toBeDefined();
    expect(anki.graphs).toHaveBeenCalledTimes(2);
    expect(vi.mocked(anki.graphs).mock.calls.map(c => c[0])).toEqual(['deck:N5', '']);
    expect(anki.deckTree).toHaveBeenCalledOnce();
  });

  it('turns a failed learning wait read into no wait instead of an error', async () => {
    vi.mocked(anki.congratsInfo).mockRejectedValueOnce(new Error('busy'));
    expect(await queueEndReads(true)).toEqual({ cg: null });
  });
});
