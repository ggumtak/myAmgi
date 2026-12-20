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
  it('finishes replacement JLPT queues immediately even when congratsInfo would hang', async () => {
    vi.useFakeTimers();
    vi.mocked(anki.congratsInfo).mockImplementation(() => new Promise(() => {}));
    const done = vi.fn();
    void queueEndReads(true).then(done);
    void queueEndReads(true).then(done);
    await vi.advanceTimersByTimeAsync(0);
    expect(done.mock.calls).toEqual([[{ cg: null }], [{ cg: null }]]);
    expect(anki.congratsInfo).not.toHaveBeenCalled();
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

  it('does not start a countdown for review-only completion even with a learning step', async () => {
    vi.useFakeTimers();
    expect(await queueEndReads(true)).toEqual({ cg: null });
    await vi.advanceTimersByTimeAsync(60000);
    expect(anki.congratsInfo).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves the JLPT recommendation to the boundary read', async () => {
    const result = await queueEndReads(true, 'N5');
    expect(result).toEqual({ cg: null });
    expect(anki.congratsInfo).not.toHaveBeenCalled();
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
    expect(anki.congratsInfo).not.toHaveBeenCalled();
    expect((await queueEndReads(false)).cg).toBeNull();
  });
});
