import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import anki from './generated';
import { READ_TIMEOUT_MS, ReadTimeoutError, withReadTimeout } from './readDeadline';
import { copy } from '../copy/remaining';
import { callRaw, rpc } from './rpc';
import { rows } from './noteFields';
import { host, sendHost } from '../host';

type Call = { url: string; signal?: AbortSignal };

// A transport whose response never arrives (or whose body never arrives) unless aborted.
function hangingFetch(mode: 'headers' | 'body' | 'body-ignores-abort') {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
    const signal = init.signal ?? undefined;
    calls.push({ url, signal });
    const abortable = <T,>() => new Promise<T>((_, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    if (mode === 'headers') return abortable<Response>();
    const never = mode === 'body' ? abortable<ArrayBuffer>() : new Promise<ArrayBuffer>(() => {});
    return Promise.resolve({ ok: true, status: 200, arrayBuffer: () => never, text: () => never } as unknown as Response);
  }));
  return calls;
}

async function outcome(promise: Promise<unknown>) {
  let state: 'pending' | 'resolved' | unknown = 'pending';
  promise.then(() => { state = 'resolved'; }, error => { state = error; });
  await vi.advanceTimersByTimeAsync(0);
  return () => state;
}

describe('withReadTimeout', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('times out only opted-in reads', async () => {
    // Opted-in Anki read: pending just before the deadline, then a typed error and transport abort.
    let calls = hangingFetch('headers');
    let state = await outcome(callRaw('getDeck', new Uint8Array()));
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS - 1);
    expect(state()).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(state()).toBeInstanceOf(ReadTimeoutError);
    expect((state() as Error).message).toBe(copy['read.timeout']);
    expect(calls[0].signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    // A hanging body counts, even when the body reader ignores the abort.
    for (const mode of ['body', 'body-ignores-abort'] as const) {
      hangingFetch(mode);
      state = await outcome(rpc('deckTree', anki.decks.DeckTreeRequest, anki.decks.DeckTreeNode, {}));
      await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
      expect(state()).toBeInstanceOf(ReadTimeoutError);
    }

    // A SELECT through rows() and the audited host reads opt in.
    hangingFetch('headers');
    const selects = [rows('select 1', []), host.prefsGet(), host.info(), host.syncStatus()].map(outcome);
    const states = await Promise.all(selects);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    for (const s of states) expect(s()).toBeInstanceOf(ReadTimeoutError);

    // External abort wins with the caller's reason and leaves no timer behind.
    calls = hangingFetch('headers');
    const caller = new AbortController();
    state = await outcome(callRaw('searchCards', new Uint8Array(), caller.signal));
    await vi.advanceTimersByTimeAsync(1000);
    caller.abort(new DOMException('left', 'AbortError'));
    await vi.advanceTimersByTimeAsync(0);
    expect((state() as DOMException).name).toBe('AbortError');
    expect(calls[0].signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    // Unknown methods, unflagged database commands, writes, sync, import and export keep unbounded semantics.
    // So does graphs: the all-history read before a sync must not fail on a slow phone.
    calls = hangingFetch('headers');
    const unbounded = [
      callRaw('graphs', new Uint8Array()),
      callRaw('someFutureMethod', new Uint8Array()),
      rpc('runDbCommand', anki.generic.Json, anki.generic.Json, { json: new Uint8Array() }),
      callRaw('answerCard', new Uint8Array()),
      sendHost('prefs.set', { x: 1 }),
      sendHost('sync.run', { mode: 'normal' }),
      sendHost('import.file', { path: 'x' }),
      sendHost('export.collection', { path: 'x' }),
    ].map(outcome);
    const pending = await Promise.all(unbounded);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS * 3);
    expect(pending.map(s => s())).toEqual(Array(8).fill('pending'));
    expect(calls).toHaveLength(8);
    expect(calls.every(c => !c.signal)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not dispatch a cancelled read and stops even an uncooperative body on caller abort', async () => {
    const calls = hangingFetch('body-ignores-abort');
    const caller = new AbortController();
    const reason = new Error('left');
    const remove = vi.spyOn(caller.signal, 'removeEventListener');
    const raw = await outcome(callRaw('searchCards', new Uint8Array(), caller.signal));
    const info = await outcome(host.info(caller.signal));
    caller.abort(reason);
    await vi.advanceTimersByTimeAsync(0);
    expect(raw()).toBe(reason);
    expect(info()).toBe(reason);
    expect(calls.every(c => c.signal?.aborted)).toBe(true);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
    await expect(host.prefsGet(caller.signal)).rejects.toBe(reason);
    expect(calls).toHaveLength(2);
  });

  it('never dispatches an already aborted loader or times out a mutation marked read by mistake', async () => {
    const caller = new AbortController();
    caller.abort();
    const read = vi.fn(async () => 1);
    await expect(withReadTimeout(caller.signal, read)).rejects.toBe(caller.signal.reason);
    expect(read).not.toHaveBeenCalled();
    const calls = hangingFetch('headers');
    const write = await outcome(callRaw('answerCard', new Uint8Array(), undefined, true));
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS);
    expect(write()).toBe('pending');
    expect(calls[0].signal).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
