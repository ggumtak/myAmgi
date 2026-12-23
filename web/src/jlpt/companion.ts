import { studyDayKey } from '../components/decks/deckListLogic';
import { LEVELS, validDate, type Goal, type Level } from './settings';

export const skills = { reading: '독해', listening: '청해' };
export type Skill = keyof typeof skills;
/** Minutes a day for each skill. */
export const skillTarget = 12;
export const units = ['과', '쪽', '회'];
export const reasons = ['시간 부족', '어휘', '문법', '내용 이해', '속도·발음'];
export interface Book {
  id: string; at: number; skill: Skill; title: string; unit: number;
  current: number; total: number; deadline: string; link: string; archived?: boolean;
}
export interface Timer {
  start: number; skill: Skill; book?: string; unit?: number; end?: number;
}
export interface Session {
  id: string; at: number; day: string; skill: Skill; minutes: number;
  book?: string; correct?: number; total?: number; reasons: number[];
}
export interface Section { correct: number; total: number; score?: number }
export interface Mock {
  id: string; at: number; day: string; level: Level; timed: boolean; retake: boolean; readingOnTime?: boolean; sections: Section[];
}

const dayMs = 86400000;
export function activeBooks(books: Book[], skill: Skill) {
  return books.filter(b => !b.archived && b.skill === skill && b.current <= b.total).reverse().slice(0, 2);
}

// Rows arrive sorted by `at` ascending, so reverse puts the newest edit first.
export function archivedBooks(books: Book[], skill: Skill) {
  return books.filter(b => b.archived && b.skill === skill && b.current <= b.total).reverse();
}

// Last edit wins by `at`. Never write a stamp at or below the one being replaced.
export const nextAt = (book: { at: number }, now = Date.now()) => Math.max(now, book.at + 1);

export function restoredBook(book: Book, now = Date.now()): Book {
  const rest = { ...book };
  delete rest.archived;
  return { ...rest, at: nextAt(book, now) };
}

export function finishedBooks(books: Book[], skill: Skill) {
  return books.filter(b => b.skill === skill && b.current > b.total).reverse();
}

// A deletion stays as a row in the v1 shape. Other devices keep their own copy, so a dropped
// row would come back on sync, and the native transfer check refuses unknown fields. Screens
// from before this marker already leave these rows out of today's minutes and readiness.
// Stamped with the time, so it also beats corrections this device has not seen yet.
export const firstDay = '2000-01-01';
const removedDay = '1970-01-01';
export const removedSession = (s: Session): Session => ({ ...s, at: nextAt(s), day: removedDay });
export const removedMock = (m: Mock): Mock => ({ ...m, at: nextAt(m), day: removedDay, timed: false, retake: true });
export const removedBook = (b: Book): Book => ({ ...b, at: nextAt(b), archived: true, deadline: removedDay });
export const live = {
  book: (b: Book) => !b.archived || b.deadline !== removedDay,
  dated: (row: Session | Mock) => row.day !== removedDay,
};

export const newestFirst = (a: Session | Mock, b: Session | Mock) => b.day.localeCompare(a.day) || b.at - a.at;

export function bookPace(book: Book, day: string) {
  const days = Math.max(1, (Date.parse(book.deadline) - Date.parse(day)) / dayMs);
  return Math.max(0, Math.ceil((book.total + 1 - book.current) / days));
}

export function elapsed(timer: Timer, now: number) {
  const seconds = Math.max(0, Math.floor(((timer.end ?? now) - timer.start) / 1000));
  return { seconds, minutes: Math.min(90, Math.max(1, Math.ceil(seconds / 60))), capped: seconds > 5400 };
}

/** One timer is one session, also when it is saved again after a lost reply. */
export const timerSession = (timer: Timer) => timer.start.toString(16).padStart(24, '0');

export function skillMinutes(sessions: Session[], day: string): Record<Skill, number> {
  const sum = (skill: Skill) => sessions.reduce((n, s) => s.day === day && s.skill === skill ? n + s.minutes : n, 0);
  return { reading: sum('reading'), listening: sum('listening') };
}

// The study day a timer stopped on. The form may be filled in after the next day started.
export function timerDay(timer: Timer, plan: { day: string; rollover: number }) {
  const day = studyDayKey(new Date(timer.end ?? Date.now()), plan.rollover);
  return day < plan.day ? day : plan.day;
}

export function safeLink(value: string) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}

export const passMarks: Record<Level, number> = { N5: 80, N4: 90, N3: 95, N2: 90, N1: 100 };
export function sections(level: Level) {
  return level === 'N5' || level === 'N4' ? ['언어지식·독해', '청해'] : ['언어지식', '독해', '청해'];
}
export const scale = (level: Level, index: number) => index === 0 && sections(level).length === 2 ? 2 : 1;
export const inRange = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
export const validPair = (correct?: number, total?: number) =>
  total !== undefined && correct !== undefined && inRange(total, 1, 999) && inRange(correct, 0, total);

export function validMock(m: Mock) {
  return LEVELS.includes(m.level) && validDate(m.day) && typeof m.timed === 'boolean' && typeof m.retake === 'boolean'
    && (m.readingOnTime === undefined || typeof m.readingOnTime === 'boolean')
    && Array.isArray(m.sections) && m.sections.length === sections(m.level).length
    && m.sections.every((s, i) => s && validPair(s.correct, s.total)
      && (s.score === undefined || inRange(s.score, 0, 60 * scale(m.level, i))));
}

// Raw checkpoints use the unweighted mean of section percentages. Never infer scaled scores.
export function result(m: Mock) {
  const rates = m.sections.map(s => s.correct * 100 / s.total);
  const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
  const complete = m.sections.every(s => s.score !== undefined);
  const scores = m.sections.map((s, i) => s.score === undefined ? undefined : s.score / scale(m.level, i));
  const total = complete ? m.sections.reduce((sum, s) => sum + s.score!, 0) : undefined;
  const passed = total !== undefined && total >= passMarks[m.level] && scores.every(s => s! >= 19);
  const safety = total !== undefined && total >= 130 && scores.every(s => s! >= 40);
  const ratios = rates.map((rate, i) => scores[i] === undefined ? rate / 65 : scores[i]! / 40);
  const weakest = ratios.indexOf(Math.min(...ratios));
  return { rates, mean, total, passed, safety, weakest, weak: ratios[weakest] < 1,
    qualifies: mean < 75 || rates.some(n => n < 70) ? false : m.readingOnTime };
}

export function threeInRow(mocks: Mock[]) {
  let run = 0;
  return mocks.some(m => (run = result(m).qualifies ? run + 1 : 0) >= 3);
}

export function eligible(mocks: Mock[], level: Level) {
  return mocks.filter(m => m.timed && !m.retake && m.level === level)
    .sort((a, b) => a.day.localeCompare(b.day) || a.at - b.at || a.id.localeCompare(b.id));
}

export function readiness(mocks: Mock[], goal: Goal, day: string, deadline: string) {
  const { level, examDate } = goal;
  const exam = new Date(examDate);
  const current = mocks.filter(m => m.day <= day);
  const runs = eligible(current, level);
  const latest = runs.at(-1);
  const last = latest && result(latest);
  const previous = runs.at(-2);
  const easier = LEVELS[LEVELS.indexOf(level) - 1];
  const targets: [number, Level, number][] = [[3, level, 60], [2, level, 70], [1, level, 75]];
  if (easier) targets.unshift([5, easier, 75]);
  const checks = targets.map(([months, target, percent]) => {
    const date = new Date(exam);
    date.setUTCMonth(exam.getUTCMonth() - months + 1, 0);
    const due = date.toISOString().slice(0, 10);
    const byDate = eligible(current, target).filter(m => m.day <= due && m.day > shift(examDate, -365));
    const triple = months === 1;
    const met = triple ? threeInRow(byDate) : byDate.some(m => result(m).mean >= percent);
    const unknown = triple && !met && byDate.some(m => result(m).qualifies === undefined);
    return { due, target, percent, triple, met, unknown, missed: !unknown && !met && day > due };
  });
  const review = day >= deadline && day < examDate;
  const monday = shift(day, -((new Date(day).getUTCDay() + 6) % 7));
  const weekly = runs.some(m => m.day >= monday);
  const missed = checks.some((c, i) => c.missed && !checks.slice(i + 1).some(later => later.met));
  const languageOnly = last && last.rates.length === 3 && last.weakest === 0;
  const strict = threeInRow(runs.slice(-3));
  return { latest, last, previous, checks, review, weekly, strict,
    promote: review || (!!last?.weak && !languageOnly) || missed };
}

function shift(date: string, days: number) {
  return new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10);
}
