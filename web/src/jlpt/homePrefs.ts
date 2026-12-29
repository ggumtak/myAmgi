import type { DeckTreeNode } from '../anki/decks';
import { scheduledTotal } from '../components/decks/deckListLogic';
import type { HostPrefs } from '../host';
import { findDeck } from './deckTarget';
import { DEFAULT_DAILY, LEVELS, readDaily, validDate, type DailySettings, type Goal, type Level } from './settings';
import { checklist, paceStatus, reviewOrder, stepCount, timeline } from './plan';
import { offer, studyPlan } from './studyPlan';
import type { KanjiDay } from './kanji';
import type { ReadState } from './optionalRead';
import type { Plan } from './usePlan';
import { JLPT_SUMMARY } from '../home/jlptLead';

// Host-backed copies of display state that used to live only in origin-bound localStorage.
// A changed loopback port is a new origin, so these survive it. Both are validated on read.
export const CLOCK_PREF = 'jlpt.goalClock.v1';
export const SUMMARY_PREF = JLPT_SUMMARY;
export const MAX_CLOCKS = 32;
const MAX_LABEL = 64;

type ClockEntry = { stamp: string; level: Level; examDate: string; at: number };

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every(k => k in value);
const validStamp = (stamp: unknown): stamp is string => typeof stamp === 'string' && /^(0|[1-9]\d{0,18})$/.test(stamp);
const validAt = (at: unknown, now: number): at is number =>
  typeof at === 'number' && Number.isSafeInteger(at) && at > 0 && at <= now;
const sameTriple = (a: ClockEntry, stamp: string, goal: Goal) =>
  a.stamp === stamp && a.level === goal.level && a.examDate === goal.examDate;

function* clockEntries(prefs: HostPrefs, now: number): Generator<ClockEntry> {
  const stored = prefs[CLOCK_PREF];
  if (!isObject(stored) || !Array.isArray(stored.entries)) return;
  for (const entry of stored.entries) {
    if (!isObject(entry) || !exactKeys(entry, ['stamp', 'level', 'examDate', 'at'])) continue;
    const { stamp, level, examDate, at } = entry;
    if (!validStamp(stamp) || !LEVELS.includes(level as Level) || typeof examDate !== 'string'
      || !validDate(examDate) || !validAt(at, now)) continue;
    yield { stamp, level: level as Level, examDate, at };
  }
}

export function readClock(prefs: HostPrefs, stamp: string, goal: Goal, now: number): number | undefined {
  for (const entry of clockEntries(prefs, now)) {
    if (sameTriple(entry, stamp, goal)) return entry.at;
  }
}

/** Empty when the triple already has a clock: an existing observation is never reset. */
export function clockPatch(prefs: HostPrefs, stamp: string, goal: Goal, at: number): HostPrefs {
  const now = Date.now();
  if (!validStamp(stamp) || !LEVELS.includes(goal.level) || !validDate(goal.examDate) || !validAt(at, now)) return {};
  const next: ClockEntry[] = [];
  for (const entry of clockEntries(prefs, now)) {
    if (sameTriple(entry, stamp, goal)) return {};
    if (next.some(e => sameTriple(e, entry.stamp, entry))) continue;
    next.push(entry);
    if (next.length === MAX_CLOCKS) {
      const oldest = next.reduce((a, b) => a.at < b.at ? a : b);
      next.splice(next.indexOf(oldest), 1);
    }
  }
  next.push({ stamp, level: goal.level, examDate: goal.examDate, at });
  return { [CLOCK_PREF]: { entries: next } };
}

// One shared result per first observation, including failures. A new screen
// subscribes to the existing write and only the retry button submits it again.
export function clockWriter(stamp: string, goal: Goal, at: number) {
  const listeners = new Set<() => void>();
  let result: Promise<boolean> | undefined;
  let failed = false;
  function publish(value: boolean) {
    if (failed === value) return;
    failed = value;
    listeners.forEach(listener => listener());
  }
  return {
    failed: () => failed,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    save(patch: (make: (prefs: HostPrefs) => HostPrefs) => Promise<boolean>, retry = false) {
      if (result && !(retry && failed)) return result;
      result = patch(prefs => clockPatch(prefs, stamp, goal, at)).catch(() => false).then(ok => {
        publish(!ok);
        return ok;
      });
      publish(false);
      return result;
    },
  };
}

/**
 * Due cards the session leaves for another day. Home takes them off the number it opens with, while the
 * deck list keeps Anki's counts. That number caps each top-level deck, so its limits hold here too.
 */
function restingCards({ portion, kanji, words, grammar, reviews, backlog }: Pick<Plan, 'portion' | 'kanji' | 'words' | 'grammar' | 'reviews' | 'backlog'>,
  work: ReturnType<typeof studyPlan>, tree?: DeckTreeNode) {
  if (!portion) return;
  if (!tree) return portion.rest;
  const decks = new Set([kanji, words, grammar].flatMap(day => day?.targets ?? (day?.target ? [day.target] : [])).map(t => t.deckId));
  const steps = reviewOrder.flatMap(kind => (reviews.rows[kind]?.steps ?? []).map((step, i) => {
    const all = backlog[kind]?.steps?.[i] ?? step;
    return { id: step.deckId, given: stepCount(step), held: (all.greens ?? all.due) - (step.greens ?? step.due) };
  }));
  return tree.children.reduce((sum, node) => {
    const top = node as DeckTreeNode;
    const inside = (id?: number) => id !== undefined && !!findDeck(top, id);
    const slots = work.stages.reduce((n, s) => s.course !== 'review' && inside(s.deckId) ? n + s.slots : n, 0);
    let held = 0, given = slots;
    for (const step of steps) if (inside(step.id)) { held += step.held; given += step.given; }
    const fresh = Math.min(top.newCount ?? 0, [...decks].reduce((n, id) => n + (findDeck(top, id)?.newCount ?? 0), 0));
    return sum + Math.max(0, Math.min(held + Math.max(0, fresh - slots), scheduledTotal({ children: [top] }) - given));
  }, 0);
}

/** Counts the new cards a session gives, like Today, not the ones a deck limit holds back. */
export function summary(plan: Plan, work = studyPlan(plan)) {
  const { goal, pace, time, reviews } = plan;
  return {
    level: goal.level, date: goal.examDate, countdown: time.dDay, status: pace.status,
    due: reviews.total, words: offer(plan, work, 'words').given, grammar: offer(plan, work, 'grammar').given,
    started: pace.words.started, count: pace.words.started + pace.words.remaining,
    next: reviews.label || '',
    ...(plan.portion && { portion: restingCards(plan, work), rest: plan.portion.rest }),
  };
}
/** `kanji` and `end` need their own read after the first paint. Both are absent until it is done. */
export type Summary = ReturnType<typeof summary> & {
  /** Left today, "optional" once today's sitting is done, "none" without kanji decks. */
  kanji?: number | 'optional' | 'none';
  /** Nothing is left to start. For "limit", `next` names the deck. */
  end?: 'done' | 'order' | 'limit';
};
const ends = ['done', 'order', 'limit'];

/** Adds the new kanji and the end of the day. Until they are read (undefined), `last` from the same day stands in. */
export function withKanji(plan: Plan, day: KanjiDay | null | undefined, last?: Summary, tree?: DeckTreeNode): Summary {
  const none = { introduced: 0 };
  // The kanji decide which decks share a portion, never how many reviews it holds.
  const again = day ? checklist({ reviews: plan.portion ? plan.backlog : {}, kanji: day, words: none, grammar: none }, plan.day, plan.goal,
    plan.daily, 0, plan.progress) : undefined;
  const kanji = again?.kanji;
  const counted = { ...plan, kanji, ...(again?.portion && { portion: again.portion, reviews: again.reviews }) };
  const work = studyPlan(counted);
  const { stages, blocked, limits } = work;
  const known = day === undefined ? last?.kanji : !kanji ? 'none' : kanji.done && kanji.target ? 'optional' : offer(counted, work, 'kanji').given;
  const end = stages.length ? undefined : day === undefined ? last?.end : blocked.size ? 'order' : limits.length ? 'limit' : 'done';
  const portion = day === undefined ? last?.portion ?? restingCards(counted, work, tree) : restingCards(counted, work, tree);
  return { ...summary(counted, work), ...(plan.portion && { portion }), ...(known !== undefined && { kanji: known }), ...(end && { end }),
    ...(end === 'limit' && { next: (day === undefined ? last!.next : limits[0].label).slice(0, MAX_LABEL) }) };
}
const summaryKeys: (keyof Summary)[] = ['level', 'date', 'countdown', 'status', 'due', 'words', 'grammar', 'started', 'count', 'next'];

export function validSummary(value: unknown, id: string): value is Summary {
  if (!isObject(value)) return false;
  const { kanji, end, portion, rest, ...amounts } = value;
  if (!exactKeys(amounts, summaryKeys)) return false;
  if ('kanji' in value && kanji !== 'optional' && kanji !== 'none' && !(Number.isSafeInteger(kanji) && Number(kanji) >= 0)) return false;
  if ([portion, rest].some(n => n !== undefined && !(Number.isSafeInteger(n) && Number(n) >= 0))) return false;
  if ('end' in value && !ends.includes(end as string)) return false;
  const s = value as Summary;
  const [, day, , level, date] = id.split('/');
  return LEVELS.includes(s.level) && typeof s.date === 'string' && validDate(s.date)
    && s.level === level && s.date === date && validDate(day) && timeline(day, date, 0).dDay === s.countdown
    && Object.values(paceStatus).includes(s.status)
    && [s.countdown, s.status, s.next].every(x => typeof x === 'string' && x.length <= MAX_LABEL)
    && [s.due, s.words, s.grammar, s.started, s.count].every(x => Number.isSafeInteger(x) && x >= 0)
    && s.started <= s.count;
}

export function readSummary(prefs: HostPrefs, id: string): Summary | undefined {
  const stored = prefs[SUMMARY_PREF];
  if (!isObject(stored) || !exactKeys(stored, ['id', 'summary']) || stored.id !== id) return;
  return validSummary(stored.summary, id) ? stored.summary : undefined;
}

export function summaryPatch(id: string, value: Summary): HostPrefs {
  return { [SUMMARY_PREF]: { id, summary: value } };
}

/** Whatever summary was stored last, only to size the card before its plan is known. Holds no old amounts. */
export function lastSummary(prefs: HostPrefs): Summary | undefined {
  const stored = prefs[SUMMARY_PREF];
  const last = isObject(stored) && typeof stored.id === 'string' ? readSummary(prefs, stored.id) : undefined;
  return last && { ...last, due: 0, words: 0, grammar: 0, started: 0 };
}

/** The last count stands in only while the read is on its way. After a failure the amount is unknown. */
export function kanjiCount(read: ReadState<{ day: KanjiDay | null }> | undefined, last?: Summary): { day?: KanjiDay | null; last?: Summary } {
  return !read || read.failed ? {} : read.pending ? { last } : { day: read.value?.day };
}

/** The stored summary of the same day, goal and quotas. Only the collection may have changed since. */
export function sameDaySummary(prefs: HostPrefs, id: string): Summary | undefined {
  const stored = prefs[SUMMARY_PREF];
  if (!isObject(stored) || typeof stored.id !== 'string') return;
  const [was, now] = [stored.id, id].map(value => value.split('/session/'));
  return heldBase(was[0]) === heldBase(now[0]) && was[1] === now[1] ? readSummary(prefs, stored.id) : undefined;
}

/** Daily quotas change the remaining amounts, so they belong to the cache identity. */
export function dailyKey(daily: DailySettings) {
  return [daily.kanjiWeekly, daily.words, daily.grammar, daily.minutes, daily.weeks, daily.reviewCap,
    ...(daily.more ? [daily.more.day, daily.more.cards] : [])].join('/');
}

export function summaryId(planId: string | undefined, daily: DailySettings) {
  return planId && planId + '/session/' + dailyKey(daily);
}

/** Patch for a complete fresh summary against the newest prefs; empty when already stored. */
export function summaryWrite(latest: HostPrefs, id: string, value: Summary): HostPrefs {
  // A queued settings edit may have finished since this summary was computed.
  const daily = readDaily(latest);
  if (!daily.showHome || !id.endsWith('/' + dailyKey(daily)) || !validSummary(value, id)) return {};
  const stored = readSummary(latest, id);
  return stored && [...summaryKeys, 'kanji' as const, 'end' as const, 'portion' as const, 'rest' as const].every(k => stored[k] === value[k]) ? {} : summaryPatch(id, value);
}

/** The last summary this Home card showed, kept so a reload after study does not unmount it. */
export type HeldSummary = { base: string; day: string; quotas: string; item: Summary };
// Collection, study day, goal clock, level and date. The collection mod/usn part is left out
// because it changes after every study session.
export const heldBase = (id: string) => id.split('/').slice(0, 5).join('/');

/**
 * What the Home card shows. A partial plan (failed course read, failed or pending core review read)
 * is never summarised, so it cannot paint zeros. It falls back to the exact cached summary as stale,
 * then, only while a reload is in flight, to the previous summary on the same day and goal.
 * A failure without any usable summary is a retry only.
 */
export function homeView({ plan, error, id, day, cached, held, daily = DEFAULT_DAILY, retry }: {
  plan?: Plan | null; error?: string; id?: string; day: string; cached?: Summary; held?: HeldSummary; daily?: DailySettings; retry: () => void;
}): { item?: Summary; fresh?: Summary; stale: boolean; busy: boolean; retry?: () => void } {
  const failedReview = plan ? (['words', 'basic', 'book', 'grammar'] as const).map(kind => plan.reviews.rows[kind]).find(row => row?.retry) : undefined;
  const fresh = plan && !plan.reviews.incomplete && !plan.reviews.rows.grammar?.pending && !failedReview && !plan.failedCourses ? summary(plan) : undefined;
  const failure = fresh ? undefined
    : error ? retry : plan?.failedCourses ? plan.retryCourses ?? retry : failedReview ? failedReview.retry ?? retry : undefined;
  if (fresh) return { item: fresh, fresh, stale: false, busy: false };
  if (cached) return { item: cached, stale: true, busy: !failure, retry: failure };
  const pending = !failure && plan !== null;
  const same = held && held.day === day && dailyKey(daily) === held.quotas && (!id || heldBase(id) === held.base);
  if (pending && same) return { item: held.item, stale: true, busy: true };
  return { stale: false, busy: pending, retry: failure };
}
