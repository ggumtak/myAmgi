import Long from 'long';
import { expect, it, vi } from 'vitest';
import anki from '../anki/generated';
import { otherLevels } from './Milestones';

it('does not merge adjacent note ids above the safe integer range in completed levels', async () => {
  const ids = ['9007199254740992', '9007199254740993', '9007199254740993'].map(id => Long.fromString(id));
  const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    expect(String(url)).toMatch(/\/searchNotes$/);
    const query = anki.search.SearchRequest.decode(new Uint8Array(init?.body as ArrayBuffer)).search;
    const body = anki.search.SearchResponse.encode({ ids: query.endsWith('-is:new') ? ids : [] }).finish();
    return new Response(new Uint8Array(body));
  });
  try {
    const levels = await otherLevels('N2', new AbortController().signal);
    expect(levels.map(row => row.count)).toEqual([2, 2]);
    expect(fetcher).toHaveBeenCalledTimes(4);
  } finally {
    fetcher.mockRestore();
  }
});
