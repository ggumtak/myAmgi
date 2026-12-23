import { graphs } from '../../anki';
import { hasCards } from '../../anki/hasCards';
import { HostApiError, sendHost, type HistoryAction, type HostPrefs } from '../../host';
import { companionFor, homeCompanion, lookPatch, readAlbum, readDraws } from './hatching';
import type { Friend, Look } from './friends';
import { clock, encode, nonce, requireValid } from '../../game/ledger';
import { advance, elapsedSince, tap, type Mill, type Options } from '../../game/work';
import { goal, offer, pinOf, purchase, type Offer } from '../../game/offers';
import { readWorld } from '../../game/world/records';
import {
  ledgerPatch, merged, readGame, settleGame, type Evidence, type GameRecord, type GameStatus, type OpenRequest,
} from './settlement';

export { readGame, settleGame, type GameRecord, type GameStatus } from './settlement';

type Planner<T> = (prefs: HostPrefs, record: GameRecord) => { patch: HostPrefs; result: T } | null;
export type Snapshot = Evidence & { epoch: string; generation: string | null; prefs: HostPrefs };
type Request = Pick<Snapshot, 'epoch' | 'generation'> & { rev: string; patch: HostPrefs; reconcile: boolean };
export interface ProfileClient {
  read(activity: boolean): Promise<Snapshot>;
  commit(request: Request): Promise<HostPrefs>;
}
export const profileClient: ProfileClient = {
  read: activity => sendHost('profile.snapshot', { activity }),
  commit: request => sendHost('profile.commit', request),
};

const interrupted = () => new Error('기록을 확인할 수 없어요. 잠시 뒤에 다시 해 주세요.');
const sessionKey = 'myamgi.review.checkpoint';
/** Longest a normal sync waits for the game's record check, before and after it. */
export const SYNC_CHECK_MS = 3_000;
/** Resolves when the work has ended, however it ended, or when the time is up. */
export function within(work: Promise<unknown>, ms = SYNC_CHECK_MS) {
  return new Promise<void>(done => {
    const timer = setTimeout(done, ms);
    const end = () => { clearTimeout(timer); done(); };
    work.then(end, end);
  });
}
const receipt = (s: Mill) => ({ work: s.work, gross: s.gross, spent: s.spent });

export function createStudyGame(
  client: ProfileClient, notify: (status: GameStatus) => void, publishPrefs: (prefs: HostPrefs) => void = () => {},
  reload: () => void = () => {},
) {
  let tail = Promise.resolve();
  const inFlight = new Set<string>();
  let epoch: string | undefined, retired = false, reviewing = false, lastToken = '', replacing = 0;
  let currentTime = 0;
  const publish = (unavailable: boolean) => notify({ pending: 0, unavailable });
  function serial<T>(task: () => Promise<T>) {
    const job = tail.then(() => {
      if (retired) throw interrupted();
      return task();
    });
    tail = job.then(() => undefined, () => undefined);
    return job;
  }

  function run<T>(key: string | undefined, task: () => Promise<T>) {
    if (key && inFlight.has(key)) return Promise.resolve(null);
    if (key) inFlight.add(key);
    return serial(task).catch(() => {
      publish(true);
      return undefined;
    }).finally(() => { if (key) inFlight.delete(key); });
  }

  function accept(prefs: HostPrefs, time: number) {
    const state = readGame(prefs);
    requireValid(state?.mill.rev && readWorld(prefs));
    lastToken = state.mill.tx;
    currentTime = time;
    publishPrefs(prefs);
    publish(false);
  }

  async function read(activity = false) {
    const snap = await client.read(activity);
    requireValid(nonce(snap.epoch) && (snap.generation === null || nonce(snap.generation)));
    clock(snap.stamp);
    epoch ??= snap.epoch;
    if (snap.epoch !== epoch) {
      retired = true;
      reload();
      throw interrupted();
    }
    return { ...snap, sampledAt: performance.now() };
  }

  async function commit(before: Snapshot & { sampledAt: number }, patch: HostPrefs, reconcile = false) {
    const expected = readGame(merged(before.prefs, patch));
    requireValid(expected && readWorld(merged(before.prefs, patch)));
    const { rev, tx } = expected.mill;
    const request: Request = { epoch: before.epoch, generation: before.generation, patch,
      rev: String(rev - 1n), reconcile };
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await client.commit(request).catch(() => null);
      const saved = response ?? (await read().catch(error => {
        if (retired) throw error;
        return read();
      })).prefs;
      const actual = readGame(saved);
      if (actual?.mill.tx === tx && actual.mill.rev === rev) {
        accept(saved, before.sampledAt);
        return;
      }
      if (actual === null || (actual?.mill.rev ?? 0n) !== rev - 1n || response) {
        if (actual?.mill.rev) accept(saved, before.sampledAt);
        throw interrupted();
      }
    }
    throw interrupted();
  }

  async function checkpoint(open?: OpenRequest) {
    const before = await read(true);
    const g = await graphs('', 0);
    const state = readGame(before.prefs);
    try {
      before.interrupted = !reviewing && !!state?.mill.rev && localStorage.getItem(sessionKey) === state.mill.tx;
    } catch { /* Missing local evidence never backdates income. */ }
    const tx = settleGame(before.prefs, g, before, open);
    if (!tx) throw interrupted();
    await commit(before, tx.patch, true);
    try { localStorage.removeItem(sessionKey); } catch { /* optional evidence */ }
    return tx.result;
  }

  function mutate<T>(key: string, plan: Planner<T>) {
    return run(key, async () => {
      const before = await read();
      const state = readGame(before.prefs);
      requireValid(state?.mill.rev && !state.mill.fence && !before.generation && readWorld(before.prefs));
      const s = state.mill;
      const elapsed = elapsedSince(s.stamp, before.stamp);
      advance(s, elapsed.ms);
      s.stamp = elapsed.stamp;
      const prefs = { ...before.prefs, 'room.ledger': encode(s) };
      const tx = plan(prefs, state);
      if (!tx) {
        if (lastToken !== s.tx) accept(before.prefs, before.sampledAt - elapsed.ms);
        return null;
      }
      const next = tx.patch['room.ledger'] ? readGame(merged(prefs, tx.patch))?.mill : s;
      requireValid(next && next.rev === s.rev);
      await commit(before, { ...tx.patch, ...ledgerPatch(next) });
      return tx.result;
    });
  }

  /*
   * Study records come before the game. A normal sync goes out even if the check in front of
   * it fails or is slow. Rewards follow the highest rating total ever settled, and the host
   * accepts a settlement only if it pays exactly the increase, so the next one catches up.
   * It never overtakes a replacement in the queue. Without cards on the device it stays
   * blocked: Anki would turn it into a full download.
   */
  async function sync<T>(action: () => Promise<T>): Promise<T> {
    let sent: Promise<T> | undefined;
    const send = () => sent ??= action();
    const pass = () => {
      // The sync may bring reviews from another device, which are never backdated.
      try { localStorage.removeItem(sessionKey); } catch { /* optional evidence */ }
      return send();
    };
    const job = serial(async () => {
      try {
        await checkpoint();
      } catch {
        publish(true);
        if (!sent && (retired || !await hasCards().catch(() => false))) throw interrupted();
        if (!sent) void pass();
      }
      try {
        return await send();
      } finally {
        await checkpoint().catch(() => publish(true));
      }
    });
    await within(job);
    const free = () => !sent && !retired && !replacing;
    if (free() && await hasCards().catch(() => false) && free()) void pass();
    if (!sent) return job;
    // A settlement that hangs must not leave the finished sync looking unfinished.
    try { return await sent; } finally { await within(job); }
  }

  function collection<T>(kind: HistoryAction, action: () => Promise<T>): Promise<T> {
    // The native host guards replacements in both editions, including implicit full downloads.
    if (kind === 'sync') return reviewing ? action() : sync(action);
    replacing++;
    return serial(async () => {
      if (kind === 'transfer') {
        try {
          const response = await action();
          if (!response) throw interrupted();
          retired = true;
          return response;
        } catch (error) {
          if (!(error instanceof HostApiError)) { retired = true; reload(); }
          throw error;
        }
      }
      await checkpoint().catch(() => { publish(true); throw interrupted(); });
      if (kind === 'snapshot') return action();
      try {
        return await action();
      } finally {
        // The replacement itself is never retried if its response is lost.
        await checkpoint().catch(() => publish(true));
      }
    }).finally(() => { replacing--; });
  }

  return {
    anchoredAt: () => currentTime,
    beginReview() {
      reviewing = true;
      return run(undefined, async () => {
        if (!lastToken) await checkpoint();
        try { localStorage.setItem(sessionKey, lastToken); } catch { /* optional evidence */ }
      });
    },
    endReview() {
      reviewing = false;
      try { localStorage.removeItem(sessionKey); } catch { /* optional evidence */ }
      return run(undefined, () => checkpoint());
    },
    settle(open?: OpenRequest) {
      return run(open && 'egg-' + open.number, () => checkpoint(open));
    },
    dress(friend: Friend, choice: Look) {
      return mutate('look-' + friend, prefs => {
        const patch = lookPatch(prefs, friend, choice);
        return patch ? { patch, result: true } : null;
      });
    },
    pin(friend: Friend, expected: Friend | undefined) {
      return mutate('pin', prefs => {
        const album = readAlbum(prefs);
        if (!album[friend]?.length || homeCompanion(prefs, album)?.friend !== expected) return null;
        const { crowned } = companionFor(prefs, friend, album, readDraws(prefs, album));
        return { patch: { 'friends.home': expected === friend ? null : { friend, crowned } }, result: true };
      });
    },
    choose(o: Offer) {
      return mutate('goal', (_, { mill: s }) => {
        const actual = offer(s, ...pinOf(o));
        if (!actual || actual.from !== o.from || actual.price !== o.price) return null;
        s.pin = pinOf(actual);
        return { patch: {}, result: true };
      });
    },
    buy(rows: Offer[]) {
      return mutate('buy', (_, { mill: s }) => {
        if (!rows.length || !rows.every(row => purchase(s, row))) return null;
        s.pin ??= pinOf(goal(s));
        s.last = receipt(s);
        return { patch: { 'room.owned': s.owned }, result: true };
      });
    },
    tap() {
      return mutate('tap', (_, { mill: s, start }) => {
        const paid = tap(s, Number(start.replaceAll('-', '')));
        if (!paid) return null;
        s.last = receipt(s);
        return { patch: {}, result: { paid, boost: s.tap[0] % 5n ? 1 : s.tap[2] } };
      });
    },
    options(value: Options) {
      return mutate('options', (_, { mill: s }) => {
        s.options = value;
        return { patch: {}, result: true };
      });
    },
    acknowledge() {
      return mutate('receipt', (_, { mill: s }) => {
        s.pin ??= pinOf(goal(s));
        s.last = receipt(s);
        s.notice = false;
        return { patch: {}, result: true };
      });
    },
    mutate, collection,
  };
}
