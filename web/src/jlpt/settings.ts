import { getConfigJson, setConfigJson } from '../anki/config';
import type { HostPrefs } from '../host';
import type { Portion } from './plan';
import { clockWriter, MAX_CLOCKS, readClock } from './homePrefs';
import { copy } from '../copy/remaining';
import { ALL_CARDS, HOME_PREF, LEVELS, type Level } from './constants';

export { HOME_PREF, LEVELS, type Level };
export interface Goal {
  level: Level;
  examDate: string;
  savedAt?: number;
}
export interface DailySettings {
  kanjiWeekly: number;
  words: number;
  grammar: number;
  minutes: number;
  weeks: number;
  showHome: boolean;
  /** Reviews a day while more than this many are due. Zero gives them all at once. */
  reviewCap: number;
  /** Reviews added to the portion of one study day. */
  more?: { day: string; cards: number };
}

const GOAL_KEY = 'myamgi.jlpt.v1';
const MORE_PREF = 'jlpt.reviewMore';
const BOOK_PREF = 'jlpt.bookMinutes.v1';
export const DEFAULT_GOAL: Goal = { level: 'N3', examDate: '2027-07-04' };
export const DEFAULT_DAILY: DailySettings = {
  kanjiWeekly: 105, words: 16, grammar: 2, minutes: 210, weeks: 4, showHome: true, reviewCap: 100,
};

export function validDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
    && new Date(date).toISOString().slice(0, 10) === date;
}

export async function readGoal(signal?: AbortSignal): Promise<Goal> {
  const stored = await getConfigJson(GOAL_KEY, signal);
  if (!stored || typeof stored !== 'object') return DEFAULT_GOAL;
  const level = 'level' in stored && LEVELS.find(l => l === stored.level);
  const date = 'examDate' in stored && stored.examDate;
  return {
    level: level || DEFAULT_GOAL.level,
    ...('savedAt' in stored && typeof stored.savedAt === 'number' && Number.isSafeInteger(stored.savedAt)
      && stored.savedAt > 0 && stored.savedAt <= Date.now() + 86400000 ? { savedAt: stored.savedAt } : {}),
    examDate: typeof date === 'string' && validDate(date) ? date : DEFAULT_GOAL.examDate,
  };
}

// Legacy goals have no savedAt. Their measurement start is the first observation of the
// (collection, level, date) triple: the host copy first because it survives a port change,
// then this origin's legacy key, then now. Callers persist a non-host result once.
type Observation = { at: number; hosted: boolean; writer?: ReturnType<typeof clockWriter> };
const firstSeen = new Map<string, Observation>();
export function goalClock(stamp: string, goal: Goal, prefs?: HostPrefs, now = Date.now()): Observation {
  if (goal.savedAt) return { at: goal.savedAt, hosted: true };
  const key = ['jlpt.goalClock', stamp, goal.level, goal.examDate].join('/');
  const hosted = prefs && readClock(prefs, stamp, goal, now);
  const cached = firstSeen.get(key);
  firstSeen.delete(key);
  let entry: Observation;
  if (hosted) entry = { at: hosted, hosted: true };
  else if (cached && cached.at <= now && cached.writer) entry = cached;
  else {
    let at = cached && cached.at <= now ? cached.at : now;
    if (!cached || cached.at > now) {
      try {
        const saved = Number(localStorage.getItem(key));
        if (Number.isSafeInteger(saved) && saved > 0 && saved <= now) at = saved;
        else localStorage.setItem(key, String(at));
      } catch { /* Memory fallback when WebView storage is unavailable. */ }
    }
    entry = { at, hosted: false, writer: clockWriter(stamp, goal, at) };
  }
  firstSeen.set(key, entry);
  if (firstSeen.size > MAX_CLOCKS) firstSeen.delete(firstSeen.keys().next().value!);
  return entry;
}

// AnkiWeb synchronizes collection configuration as a whole: the more recently modified collection wins,
// so a goal saved on one device can be replaced by the other device's collection.
export async function saveGoal(previous: Goal, next: Goal): Promise<boolean> {
  const { level, examDate } = next;
  if (level === previous.level && examDate === previous.examDate) return false;
  if (!LEVELS.includes(level) || !validDate(examDate)) throw new Error('목표 등급과 시험일을 확인해 주세요.');
  await setConfigJson(GOAL_KEY, { level, examDate, savedAt: Date.now() });
  return true;
}

const sameGoal = (a: Goal, b: Goal) => a.level === b.level && a.examDate === b.examDate;

/** The most recent unedited baseline and the values shown in the open sheet. */
export type GoalDraft = { opened: Goal; level: Level; examDate: string };
export const openGoalDraft = (goal: Goal): GoalDraft => ({ opened: goal, level: goal.level, examDate: goal.examDate });

/** A goal synced in while the sheet is open replaces untouched fields; the user's own edits stay. */
export function syncGoalDraft(draft: GoalDraft, goal: Goal): GoalDraft {
  if (sameGoal(draft.opened, goal)) return draft;
  return {
    opened: goal,
    level: draft.level === draft.opened.level ? goal.level : draft.level,
    examDate: draft.examDate === draft.opened.examDate ? goal.examDate : draft.examDate,
  };
}

// Only a level or date the user changed in this sheet is written. Saving other settings never
// writes back the goal the sheet opened with over one that synced in meanwhile.
export async function saveSettings(goal: Goal, next: Goal, patch: HostPrefs,
  bump: () => void, write: (patch: HostPrefs) => Promise<boolean>, opened: Goal = goal) {
  if (!sameGoal(next, opened)) {
    // A sync or a previous successful goal write can precede the next plan render.
    // Recheck only on an explicit edit and preserve the other field as stored.
    const latest = await readGoal();
    const edited = syncGoalDraft({ ...next, opened }, latest);
    if (await saveGoal(latest, edited)) bump();
  }
  return !Object.keys(patch).length || await write(patch);
}

export const dailyFields = [
  { key: 'reviewCap', label: copy['jlpt.portion.setting'], min: 0, max: 9999 },
  { key: 'kanjiWeekly', label: '새 한자 7일 목표 (자)', min: 1, max: 9999 },
  { key: 'words', label: '하루 최소 새 단어 (개)', min: 0, max: 9999 },
  { key: 'grammar', label: '하루 최소 기본 문법 (개)', min: 0, max: 9999 },
  { key: 'minutes', label: '하루 공부 시간 (분)', min: 1, max: 1440 },
  { key: 'weeks', label: '시험 전 복습 기간 (주)', min: 0, max: 52 },
] as const;

export function readDaily(prefs: HostPrefs): DailySettings {
  const daily = { ...DEFAULT_DAILY, showHome: prefs[HOME_PREF] !== false };
  for (const { key, min, max } of dailyFields) {
    const value = prefs['jlpt.' + key];
    if (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max) {
      daily[key] = value;
    }
  }
  const more = prefs[MORE_PREF] as DailySettings['more'] | null | undefined;
  if (more && typeof more === 'object' && typeof more.day === 'string' && validDate(more.day)
    && Number.isSafeInteger(more.cards) && more.cards > 0) daily.more = { day: more.day, cards: more.cards };
  return daily;
}

export function dailyPatch(before: DailySettings, after: Partial<DailySettings>): HostPrefs {
  const patch: HostPrefs = {};
  for (const { key } of dailyFields) {
    if (after[key] !== undefined && before[key] !== after[key]) patch['jlpt.' + key] = after[key];
  }
  if (after.showHome !== undefined && before.showHome !== after.showHome) patch[HOME_PREF] = after.showHome;
  return patch;
}

/** Gives every due review for the rest of this study day, or takes that back. */
export function liftPatch(day: string, on = true): HostPrefs {
  return { [MORE_PREF]: on ? { day, cards: ALL_CARDS } : null };
}

/** Adds another portion today. Writing it twice from the same screen adds it once. */
export function morePatch(day: string, { goal, done }: Portion): HostPrefs {
  return { [MORE_PREF]: { day, cards: Math.max(goal, done) } };
}

// Keep dated book checks separate from question attempts.
export function bookLog(prefs: HostPrefs): Record<string, unknown> {
  const log = prefs[BOOK_PREF];
  return log && typeof log === 'object' && !Array.isArray(log) ? log as Record<string, unknown> : {};
}

export function bookMinutes(prefs: HostPrefs, day: string): number {
  const minutes = bookLog(prefs)[day];
  return typeof minutes === 'number' && Number.isInteger(minutes) && minutes > 0 && minutes <= 1440
    ? minutes : 0;
}

export function bookPatch(prefs: HostPrefs, day: string, minutes: number): HostPrefs {
  const log = { ...bookLog(prefs) };
  if (!minutes) delete log[day];
  else log[day] = minutes;
  return { [BOOK_PREF]: log };
}
