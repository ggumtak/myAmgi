import { graphs, type GraphsResponse } from '../../anki';
import { host, type HostPrefs } from '../../host';
import { studyDayKey } from '../decks/deckListLogic';
import { sumReviewsEntry } from '../stats/statsLogic';
import { incomeForCards } from './friendIncome';
import {
  cardForEgg, drawEgg, earnedEggs, hatchEggs, MAX_HATCHED, readDraws, recoverLegacy, validDay, type HatchResult,
} from './hatching';

export const MAX_WALLET = 9_000_000_000_000_000;

interface Wallet {
  coins: number;
  earned: number;
  work: number;
  at: number; // High-water mark of all-time Anki ratings, not a timestamp.
}

type OpenRequest = { number: number; all: boolean };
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
    [w.coins, w.earned, w.work, w.at].every(n => natural(n) && n <= MAX_WALLET);
}

/** A missing game is new. A partial or malformed one must never be paid from zero. */
export function readGame(prefs: HostPrefs) {
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) return null;
  const start = prefs['room.start'];
  const day = prefs['room.day'];
  const wallet = prefs['room.wallet'];
  const hatched = prefs['friends.hatched'];
  if ([start, day, wallet, hatched].every(v => v === undefined)) return undefined;
  if (!validDay(start) || !validDay(day) || day < start || !validWallet(wallet) ||
      !natural(hatched) || hatched > earnedEggs(wallet.work) || earnedEggs(wallet.work) > MAX_HATCHED) return null;
  return { start, day, wallet, hatched };
}

type Game = NonNullable<ReturnType<typeof readGame>>;

/** The saved draws already include the entire opened prefix, even for the six-friend version. */
export function workingDraws(prefs: HostPrefs, { start, wallet, hatched }: Game) {
  const draws = readDraws(prefs);
  const seed = Number(start.replaceAll('-', ''));
  const earned = earnedEggs(wallet.work);
  for (let k = hatched + 1; k <= earned; k++) drawEgg(seed, k, draws);
  return draws;
}

function newIncome(prefs: HostPrefs, state: Game, work: number, limit: number) {
  const draws = workingDraws(prefs, state);
  const seed = Number(state.start.replaceAll('-', ''));
  let paid = state.wallet.work;
  let income = 0n;
  const cap = BigInt(limit);
  const earned = earnedEggs(work);
  for (let k = earnedEggs(paid) + 1; k <= earned; k++) {
    const at = cardForEgg(k);
    income += incomeForCards(draws, paid + 1, at);
    if (income >= cap) return limit;
    paid = at;
    // The card that earned this egg still belongs to the old team.
    if (paid < work) drawEgg(seed, k, draws);
  }
  income += incomeForCards(draws, paid + 1, work);
  return income >= cap ? limit : Number(income);
}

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
  // Button totals don't split out relearning or filtered reviews. Daily counts only cap the increase.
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
      'room.wallet': { coins: 0, earned: 0, work: 0, at: actual },
    });
    if (Object.keys(patch['friends.draws'] ?? {}).length > 200) return null;
    return { patch, result, debt: 0, incomeThrough: () => 0 };
  }

  const { wallet, hatched } = state;
  const change = actual - wallet.at;
  const work = wallet.work + Math.min(recent, Math.max(0, change));
  const at = change < -200 ? actual : Math.max(wallet.at, actual);
  const earned = earnedEggs(work);
  if (earned > MAX_HATCHED) return null;
  // Only phase 1 could save positive work with no earnings. Back pay isn't session income.
  const backPay = wallet.earned === 0 ? wallet.work * 10 : 0;
  let income = 0;
  if (at !== wallet.at || backPay) {
    const capacity = MAX_WALLET - Math.max(wallet.coins, wallet.earned);
    if (work > wallet.work && capacity > backPay) {
      income = newIncome(prefs, state, work, capacity - backPay);
    }
    const credit = Math.min(capacity, backPay) + income;
    const updated = { coins: wallet.coins + credit, earned: wallet.earned + credit, work, at };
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
  // Local ratings precede any extra ratings found at sync. Only a mixed checkpoint
  // needs a second calculation, at the boundary between two sessions or sources.
  const incomeThrough = (cards: number) => {
    if (!income || cards <= 0) return 0;
    const end = wallet.work + cards;
    return end >= work ? income : newIncome(prefs, state, end, income);
  };
  return { patch, result, debt: at - actual, incomeThrough };
}

/** One queue per loaded profile. Read the committed prefs again after any preceding write. */
export function createStudyGame(save: (patch: HostPrefs) => Promise<boolean>, notify: (status: GameStatus) => void) {
  let tail = Promise.resolve();
  const answers: ({ beans: number } | undefined)[] = [];
  let debt = 0;
  let unavailable = false;
  function publish() {
    notify({ pending: Math.max(0, answers.length - debt), unavailable });
  }

  async function process(open?: OpenRequest) {
    try {
      const before = answers.length;
      let g = await graphs('', 0);
      // If an answer raced the read, check once more. Never poll while the learner is rating cards.
      if (answers.length !== before) g = await graphs('', 0);
      const checked = answers.length;
      const now = new Date();
      const prefs = await host.prefsGet();
      const transaction = settleGame(prefs, g, now, open);
      if (transaction && (!Object.keys(transaction.patch).length || await save(transaction.patch))) {
        // A retry can cover several decks. Leave answers received during the write in the queue.
        let credited = 0;
        for (let i = debt; i < checked; i++) {
          const session = answers[i];
          if (i + 1 < checked && session === answers[i + 1]) continue;
          const total = transaction.incomeThrough(i + 1 - debt);
          if (session) session.beans += total - credited;
          credited = total;
        }
        answers.splice(0, checked);
        debt = transaction.debt;
        unavailable = false;
        publish();
        return transaction.result;
      }
    } catch {
      // Retry at the next checkpoint. A failed read is never a zero-count collection.
    }
    unavailable = true;
    publish();
    return undefined;
  }

  return {
    answered(current?: { beans: number }) {
      answers.push(current);
      publish();
    },
    settle(open?: OpenRequest) {
      const job = tail.then(() => process(open));
      tail = job.then(() => undefined);
      return job;
    },
  };
}
