import { graphs } from '../../anki';
import { host, HostApiError, type HistoryAction, type HostPrefs } from '../../host';
import { companionFor, homeCompanion, lookPatch, readAlbum, readDraws } from './hatching';
import type { Friend, Look } from './friends';
import {
  packBookmark, readGame, settleGame, type GameRecord, type GameStatus, type OpenRequest,
} from './settlement';

export { readGame, settleGame, type GameRecord, type GameStatus } from './settlement';

type Planner<T> = (prefs: HostPrefs, record: GameRecord) => { patch: HostPrefs; result: T } | null;
export type Writer = (patch: HostPrefs) => Promise<HostPrefs | boolean>;

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  return Object.keys(a).length === Object.keys(b).length
    && Object.entries(a).every(([k, v]) => Object.hasOwn(b, k) && same(v, (b as HostPrefs)[k]));
}

function committed(actual: HostPrefs, changes: HostPrefs) {
  return !!actual && Object.entries(changes).every(([k, v]) => v === null ? !Object.hasOwn(actual, k) : same(actual[k], v));
}

function merged(before: HostPrefs, changes: HostPrefs) {
  const result = { ...before, ...changes };
  for (const key in changes) if (changes[key] === null) delete result[key];
  return result;
}

const interrupted = () => new Error('기록을 확인할 수 없어요. 잠시 뒤에 다시 해 주세요.');

/** 불러온 프로필마다 하나의 쓰기 순서만 유지한다. */
export function createStudyGame(
  save: Writer, notify: (status: GameStatus) => void, publishPrefs: (prefs: HostPrefs) => void = () => {},
  reload: () => void = () => {},
) {
  let tail = Promise.resolve();
  const inFlight = new Set<string>();
  let answers = 0;
  let through = 0;
  let retired = false;
  let failed = false;
  function publish(unavailable: boolean) {
    failed = unavailable;
    notify({ pending: Math.max(0, answers - through), unavailable });
  }
  function serial<T>(task: () => Promise<T>) {
    const job = tail.then(() => {
      if (retired) throw interrupted();
      return task();
    });
    tail = job.then(() => {}, () => {});
    return job;
  }

  // 응답이 끊겼다면 같은 요청을 보내기 전에 원래 한 번에 쓴 항목을 모두 확인한다.
  async function commit(before: HostPrefs, patch: HostPrefs) {
    const after = merged(before, patch);
    if (!readGame(after)) throw interrupted();
    if (!committed(before, patch)) {
      const response = await save(patch).catch(() => false);
      if (response !== true && (!response || !committed(response, patch))) {
        // 같은 연결에서 확인 응답까지 끊기면 읽기만 한 번 더 시도한다.
        const fresh = await host.prefsGet().catch(() => host.prefsGet());
        if (!committed(fresh, patch)) throw interrupted();
      }
    }
    publishPrefs(after);
    return after;
  }

  async function checkpoint(open?: OpenRequest, reconcile = false) {
    const before = answers;
    let g = await graphs('', 0);
    if (answers !== before) g = await graphs('', 0);
    const checked = answers;
    const prefs = await host.prefsGet();
    if (!reconcile && readGame(prefs)?.bookmark.fenced) {
      const sync = await host.syncStatus();
      if (sync?.running !== false) throw interrupted();
      g = await graphs('', 0);
    }
    const tx = settleGame(prefs, g, new Date(), open);
    if (!tx) throw interrupted();
    const after = await commit(prefs, tx.patch);
    through = checked + tx.debt;
    publish(false);
    const cards = g.cardCounts?.includingInactive ?? g.cardCounts?.excludingInactive;
    const empty = cards ? ![cards.newCards, cards.learn, cards.relearn, cards.young, cards.mature,
      cards.buried, cards.suspended].some(n => n && n > 0) : !readGame(after)!.wallet.at;
    return { result: tx.result, after, empty };
  }

  function run<T>(key: string | undefined, task: () => Promise<T>) {
    if (key && inFlight.has(key)) return Promise.resolve(null);
    if (key) inFlight.add(key);
    return serial(task).catch(() => {
      publish(true);
      return undefined;
    }).finally(() => { if (key) inFlight.delete(key); });
  }

  function mutate<T>(key: string, plan: Planner<T>) {
    return run(key, async () => {
      const prefs = await host.prefsGet();
      const state = readGame(prefs);
      if (!state || !prefs['room.goal'] || state.bookmark.fenced) throw interrupted();
      const tx = plan(prefs, state);
      if (!tx) {
        publishPrefs(prefs);
        return null;
      }
      await commit(prefs, tx.patch);
      publish(false);
      return tx.result;
    });
  }

  function collection<T>(kind: HistoryAction, action: () => Promise<T>): Promise<T> {
    return serial(async () => {
      if (kind === 'transfer') {
        // 네이티브 이전의 승인 시점과 적용 사이에는 설정을 쓰지 않는다.
        try {
          const response = await action();
          if (!response) throw interrupted();
          retired = true;
          return response;
        } catch (error) {
          if (!(error instanceof HostApiError)) {
            // 이전은 설정과 컬렉션을 함께 교체한다. 결과가 모호하면 새 프로필에서 다시 읽는다.
            retired = true;
            reload();
          }
          throw error;
        }
      }
      const { after, empty } = await checkpoint().catch(() => {
        publish(true);
        throw interrupted();
      });
      if (kind === 'snapshot') return action();
      const fence = kind === 'replace' || empty;
      let guarded = after;
      if (fence) {
        const bookmark = readGame(after)!.bookmark;
        guarded = await commit(after, { 'room.goal': packBookmark({ ...bookmark, fenced: true }) }).catch(() => {
          publish(true);
          throw interrupted();
        });
      }

      let response: T;
      try {
        response = await action();
      } catch (error) {
        if (fence) {
          if (error instanceof HostApiError && error.status >= 400 && error.status < 500) {
            await commit(guarded, { 'room.goal': after['room.goal'] }).catch(() => publish(true));
          } else publish(true);
        }
        throw error;
      }
      // 호스트가 이미 처리한 교체 자체를 재시도하지 않는다. 실패한 확인만 다음에 이어간다.
      if (fence && response && (response as { ok?: boolean }).ok === false) {
        const current = await host.prefsGet().catch(() => null);
        if (current) await commit(current, { 'room.goal': after['room.goal'] }).catch(() => publish(true));
        else publish(true);
      } else await checkpoint(undefined, true).catch(() => publish(true));
      return response;
    });
  }

  return {
    answered() {
      answers++;
      publish(failed);
    },
    settle(open?: OpenRequest) {
      return run(open && 'egg-' + open.number, async () => (await checkpoint(open)).result);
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
    acknowledge(work: number, earned: number) {
      return mutate('receipt', (_, { wallet, bookmark }) => {
        if (!Number.isSafeInteger(work) || !Number.isSafeInteger(earned)
          || work < bookmark.shownWork || work > wallet.work
          || earned < bookmark.shownEarned || earned > wallet.earned) return null;
        const goal = packBookmark({ ...bookmark, shownWork: work, shownEarned: earned });
        return { patch: { 'room.goal': goal }, result: true };
      });
    },
    mutate, collection,
  };
}
