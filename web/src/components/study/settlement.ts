import type { GraphsResponse } from '../../anki';
import type { HostPrefs } from '../../host';
import { studyDayKey } from '../decks/deckListLogic';
import { sumReviewsEntry } from '../stats/statsLogic';
import { earnedEggs, hatchEggs, MAX_HATCHED, MAX_DRAWS, recoverLegacy, validDay, type HatchResult } from './hatching';

import { studyIncome } from './friendIncome';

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
export function readGame(prefs: HostPrefs) {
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

export type GameRecord = NonNullable<ReturnType<typeof readGame>>;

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
  let recent = 0;
  // 날짜별 합계는 이전 버전의 첫 복원에만 쓴다.
  for (const [key, row] of Object.entries(days)) {
    const offset = Number(key);
    if (!Number.isSafeInteger(offset) || String(offset) !== key) return null;
    if (offset < first || offset > 0) continue;
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        ![row.learn, row.relearn, row.young, row.mature, row.filtered].every(n => n === undefined || ratingCount(n))) {
      return null;
    }
    recent += sumReviewsEntry(row);
  }
  if (!Number.isSafeInteger(recent)) return null;
  return { day, actual, recent };
}

/** Build one patch for settlement and any openings. No changes are applied here. */
export function settleGame(prefs: HostPrefs, g: Snapshot | null, now: Date, open?: OpenRequest) {
  const state = readGame(prefs);
  if (!g || state === null) return null;
  const snapshot = ratings(g, state?.day, now);
  if (!snapshot) return null;
  const { day, actual, recent } = snapshot;
  const patch: HostPrefs = {};
  let result: HatchResult | null = null;
  if (!state) {
    // Match the old home counter just for today's legacy collection, never for new work.
    const today = g.today?.answerCount ?? 0;
    if (!ratingCount(today)) return null;
    Object.assign(patch, recoverLegacy(prefs, day, Math.max(recent, today)), {
      'room.start': day, 'room.day': day, 'friends.hatched': 0,
      'room.goal': packBookmark({ fenced: false, origin: 0, shownWork: 0, shownEarned: 0 }),
      'room.wallet': { coins: 0, earned: 0, work: 0, at: actual },
    });
    if (Object.keys(patch['friends.draws'] ?? {}).length > 200) return null;
    return { patch, result, debt: 0 };
  }

  const { wallet, hatched, bookmark, legacy } = state;
  const at = bookmark.fenced ? actual : Math.max(wallet.at, actual);
  const work = wallet.work + (bookmark.fenced ? 0 : at - wallet.at);
  const earned = earnedEggs(work);
  if (earned > MAX_HATCHED) return null;
  if (prefs['room.goal'] === undefined || bookmark.fenced) {
    patch['room.goal'] = packBookmark({ ...bookmark, fenced: false });
  }
  if (at !== wallet.at || legacy) {
    const beans = BigInt(legacy) + studyIncome(prefs, state, work);
    const updated = {
      coins: Number(BigInt(wallet.coins) + beans), earned: Number(BigInt(wallet.earned) + beans),
      work, at,
    };
    if (!validWallet(updated)) return null;
    patch['room.wallet'] = updated;
  }
  if (day > state.day) patch['room.day'] = day;

  if (open && open.number === hatched + 1 && earned > hatched) {
    const batch = hatchEggs(prefs, state.start, day < state.day ? state.day : day,
      open.number, open.all ? earned : open.number);
    if (Object.keys(batch.patch['friends.draws']).length > 200) return null;
    Object.assign(patch, batch.patch);
    result = batch.result;
  }
  return { patch, result, debt: at - actual };
}
