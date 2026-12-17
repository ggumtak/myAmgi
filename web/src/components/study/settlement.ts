import type { GraphsResponse } from '../../anki';
import type { HostPrefs } from '../../host';
import { studyDayKey } from '../decks/deckListLogic';
import { sumReviewsEntry } from '../stats/statsLogic';
import { earnedEggs, hatchEggs, MAX_HATCHED, MAX_DRAWS, recoverLegacy, validDay, type HatchResult } from './hatching';

import { FRIENDS } from './friends';
import { clock, drawRange, encode, newMill, openedCounts, requireValid, token, validateMill } from '../../game/ledger';
import { advance, deposit, elapsedSince, max, strengthen, type Mill, type Stamp } from '../../game/work';

interface Wallet {
  coins: number;
  earned: number;
  work: number;
  at: number; // High-water mark of all-time Anki ratings, not a timestamp.
}

export type OpenRequest = { number: number; all: boolean };
type Snapshot = Pick<GraphsResponse, 'buttons' | 'reviews' | 'today' | 'rolloverHour'>;
export type GameStatus = { pending: number; unavailable: boolean };

function natural(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function ratingCount(value: unknown): value is number {
  return natural(value) && value <= 0xffffffff; // Anki's button and daily counters are uint32.
}

function validWallet(value: unknown): value is Wallet {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const w = value as HostPrefs;
  return Object.keys(w).length === 4 &&
    [w.coins, w.earned, w.work, w.at].every(n => natural(n) && n <= 9_000_000_000_000_000);
}

export interface Bookmark {
  fenced: boolean;
  origin: number;
  shownWork: number;
  shownEarned: number;
}

export function packBookmark({ fenced, origin, shownWork, shownEarned }: Bookmark) {
  const field = (n: number, length: number) => n.toString(36).padStart(length, '0');
  return (fenced ? 'b' : 'a') + field(origin, 6) + field(shownWork, 6) + field(shownEarned, 11);
}

function unpackBookmark(value: unknown, wallet: Wallet): Bookmark | null {
  if (typeof value !== 'string' || !/^[ab][0-9a-z]{23}$/.test(value)) return null;
  const origin = parseInt(value.slice(1, 7), 36);
  const shownWork = parseInt(value.slice(7, 13), 36);
  const shownEarned = parseInt(value.slice(13), 36);
  if (origin > shownWork || shownWork > wallet.work || shownEarned > wallet.earned) return null;
  return { fenced: value[0] === 'b', origin, shownWork, shownEarned };
}

function validRecords(prefs: HostPrefs) {
  const name = (n: unknown) => typeof n === 'string' && /^[가-힣]{1,10}$/.test(n);
  function map(key: string, valid: (v: unknown) => boolean) {
    const o = prefs[key];
    return o === undefined || !!o && typeof o === 'object' && !Array.isArray(o)
      && Object.keys(o).length <= 200 && Object.entries(o).every(([k, v]) => name(k) && valid(v));
  }
  const home = prefs['friends.home'] as HostPrefs | undefined;
  const today = prefs['friends.today'] as HostPrefs | undefined;
  return map('friends.draws', v => natural(v) && v >= 1 && v <= MAX_DRAWS)
    && map('friends.album', v => Array.isArray(v) && v.length > 0 && v.length <= 3
      && new Set(v).size === v.length && v.every(validDay))
    && map('friends.outfits', v => typeof v === 'string' && /^[a-z0-9-]{1,24}$/.test(v))
    && (home === undefined || !!home && name(home.friend) && typeof home.crowned === 'boolean')
    && (today === undefined || !!today && validDay(today.day) && Array.isArray(today.names)
      && today.names.every(name) && new Set(today.names).size === today.names.length);
}

/** A missing game is new. Never restart progress when the saved state is incomplete or malformed. */
function readLegacy(prefs: HostPrefs) {
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) return null;
  const start = prefs['room.start'];
  const day = prefs['room.day'];
  const wallet = prefs['room.wallet'];
  const hatched = prefs['friends.hatched'];
  if (!validRecords(prefs)) return null;
  const raw = prefs['room.goal'];
  if ([start, day, wallet, hatched, raw].every(v => v === undefined)) return undefined;
  if (!validDay(start) || !validDay(day) || day < start || !validWallet(wallet) ||
      !natural(hatched) || hatched > earnedEggs(wallet.work) || earnedEggs(wallet.work) > MAX_HATCHED) return null;
  const legacy = raw === undefined && wallet.work && !wallet.earned ? wallet.work * 10 : 0;
  const bookmark = raw === undefined
    ? { fenced: false, origin: wallet.work, shownWork: wallet.work, shownEarned: wallet.earned + legacy }
    : unpackBookmark(raw, wallet);
  if (!bookmark) return null;
  return { start, day, wallet, hatched, bookmark, legacy };
}

export function readGame(prefs: HostPrefs) {
  try {
    if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs) || !validRecords(prefs)) return null;
    const start = prefs['room.start'], day = prefs['room.day'];
    let old: Mill | undefined;
    if (prefs['room.ledger'] === undefined) {
      const state = readLegacy(prefs);
      if (!state) {
        if (['room.owned', 'room.theme', 'room.layout', 'room.friends'].some(key => key in prefs)) return null;
        return state;
      }
      const { wallet, legacy, bookmark } = state;
      old = newMill(['', '', '0', '0'], { ...wallet, coins: wallet.coins + legacy,
        earned: wallet.earned + legacy, origin: bookmark.origin });
      old.fence = bookmark.fenced ? 'legacy' : null;
    } else requireValid(prefs['room.goal'] === 'v2' && !('room.wallet' in prefs));
    requireValid(validDay(start) && validDay(day) && day >= start);
    const { mill, hatched } = validateMill(prefs, start, old);
    return { start, day, mill, hatched, wallet: { work: Number(mill.work), at: Number(mill.at) },
      bookmark: { origin: Number(mill.origin), fenced: !!mill.fence } };
  } catch { return null; }
}

export type GameRecord = NonNullable<ReturnType<typeof readGame>>;
export type Evidence = {
  stamp: Stamp;
  activity: { count: number; recent: number; latest: number } | null;
  interrupted?: boolean;
};

function ratings(g: Snapshot, since: string | undefined, now: Date) {
  const buttons = g.buttons?.allTime;
  const days = g.reviews?.count;
  if (!buttons || !days || typeof days !== 'object' || Array.isArray(days) ||
      !natural(g.rolloverHour) || g.rolloverHour > 23) return null;
  let actual = 0;
  for (const row of [buttons.learning, buttons.young, buttons.mature]) {
    if (!Array.isArray(row) || row.length !== 4) return null;
    for (const n of row) {
      if (!ratingCount(n)) return null;
      actual += n;
    }
  }
  const day = studyDayKey(now, g.rolloverHour);
  if (!validDay(day)) return null;
  const first = since ? (Date.parse(since) - Date.parse(day)) / 86_400_000 : 0;
  let recent = 0, latest = 0, latestDay = -Infinity;
  // 날짜별 합계는 이전 버전의 첫 복원에만 쓴다.
  for (const [key, row] of Object.entries(days)) {
    const offset = Number(key);
    if (!Number.isSafeInteger(offset) || String(offset) !== key) return null;
    if (offset > 0) continue;
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        ![row.learn, row.relearn, row.young, row.mature, row.filtered].every(n => n === undefined || ratingCount(n))) {
      return null;
    }
    const n = sumReviewsEntry(row);
    if (offset >= first) recent += n;
    if (n && offset > latestDay) { latestDay = offset; latest = n; }
  }
  if (!Number.isSafeInteger(recent)) return null;
  return { day, actual, recent, latest };
}

/** Merge a patch exactly as Prefs.set does. */
export function merged(before: HostPrefs, patch: HostPrefs) {
  const out = { ...before, ...patch };
  for (const key in patch) if (patch[key] === null) delete out[key];
  return out;
}

export function ledgerPatch(mill: Mill): HostPrefs {
  mill.rev++;
  mill.tx = token();
  return { 'room.ledger': encode(mill) };
}

function openEggs(prefs: HostPrefs, start: string, day: string, s: Mill, open: OpenRequest, patch: HostPrefs) {
  const { draws, hatched } = openedCounts(prefs, s);
  const count = earnedEggs(Number(s.work));
  if (open.number !== hatched + 1 || count <= hatched) return null;
  const last = open.all ? count : open.number;
  const batch = hatchEggs(prefs, start, day, open.number, last, draws);
  s.over = [];
  for (const [i, f] of FRIENDS.entries()) {
    if (draws[f] > MAX_DRAWS) {
      s.over.push([i, BigInt(draws[f])]);
      draws[f] = MAX_DRAWS;
    }
  }
  if (last > MAX_HATCHED) s.over.push([30, BigInt(last)]);
  Object.assign(patch, batch.patch, { 'friends.hatched': Math.min(MAX_HATCHED, last) });
  return batch.result;
}

function addWork(s: Mill, start: string, count: bigint) {
  const before = earnedEggs(Number(s.work));
  requireValid(s.work + count <= BigInt(Number.MAX_SAFE_INTEGER));
  s.work += count;
  const after = earnedEggs(Number(s.work));
  if (after > before) {
    const current = Object.fromEntries(FRIENDS.map((f, i) => [f, Number(s.all[i])]));
    s.all = drawRange(start, current, before, after, s.order);
    while (s.levels.length < s.order.length) s.levels.push(0n);
    strengthen(s);
  }
  deposit(s, count);
}

/** Native evidence is supplied by the profile queue. A missing clock never silently uses wall time. */
export function settleGame(prefs: HostPrefs, g: Snapshot | null, evidence: Evidence, open?: OpenRequest) {
  try {
    const state = readGame(prefs);
    requireValid(state !== null && g);
    const stamp = clock(evidence.stamp);
    const snapshot = ratings(g, state?.day, new Date(Number(stamp[3])));
    requireValid(snapshot);
    const { day, actual, recent, latest } = snapshot;
    const { activity } = evidence;
    const history = prefs['room.history'] as HostPrefs | undefined;
    const patch: HostPrefs = {};
    const start = state?.start ?? day;
    const today = state && state.day > day ? state.day : day;
    if (!state) {
      const answers = g.today?.answerCount ?? 0;
      requireValid(ratingCount(answers));
      Object.assign(patch, recoverLegacy(prefs, day, Math.max(recent, answers)),
        { 'room.start': start, 'room.day': day, 'friends.hatched': 0 });
    }
    const s = state?.mill ?? validateMill(merged(prefs, patch), start, newMill(stamp)).mill;
    const first = !s.rev;
    let delta = 0n;
    const observed = BigInt(actual);
    if (history) {
      requireValid(typeof history.base === 'string' && typeof history.credit === 'string' &&
        [history.base, history.credit].every(value => /^(0|[1-9]\d{0,15})$/.test(value) && natural(Number(value))));
      s.at = BigInt(history.base);
      delta = BigInt(history.credit);
    } else if (!state || s.fence === 'legacy') s.at = observed;
    delta += max(0n, observed - s.at);
    s.at = max(s.at, observed);
    s.fence = null;
    if (first) {
      s.stamp = stamp;
      // An overlap with previously uncredited ratings is supplied only once. Already paid cards
      // get working time, never another draw or a wallet deposit. Replacements never replay it.
      const migrating = state || prefs['friends.day'] || prefs['friends.album'];
      const window = activity?.count === actual && activity.recent > 0 ? activity.recent : latest;
      requireValid(natural(window));
      if (migrating && !history && !state?.bookmark.fenced) {
        s.welcome = max(0n, BigInt(Math.min(actual, window)) - delta);
      }
      patch['room.goal'] = 'v2';
      if ('room.wallet' in prefs) patch['room.wallet'] = null;
    }
    const elapsed = elapsedSince(s.stamp, stamp);
    // Only a matching interrupted local session may be backdated. Imported and ambiguous work starts here.
    const since = !first && !history && delta && evidence.interrupted && activity?.count === actual &&
      activity.latest > Number(s.stamp[3]) && activity.latest <= Number(stamp[3])
      ? Math.min(elapsed.ms, Number(stamp[3]) - activity.latest) : 0;
    advance(s, elapsed.ms - since);
    s.stamp = elapsed.stamp;
    if (delta) addWork(s, start, delta);
    if (first) deposit(s, s.welcome);
    advance(s, since);
    if (today !== state?.day) patch['room.day'] = today;
    let result: HatchResult | null = null;
    if (open) result = openEggs(merged(prefs, patch), start, today, s, open, patch);
    Object.assign(patch, ledgerPatch(s));
    const after = merged(prefs, patch);
    requireValid(readGame(after));
    return { patch, result, debt: Number(s.at - observed) };
  } catch { return null; }
}
