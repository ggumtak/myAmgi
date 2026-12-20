import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as anki from '../../anki';
import { queueEndReads } from './queueEnd';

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
