import type { Course, Group } from './scope';
import { copy } from '../copy/remaining';
import type { KanjiDay } from './kanji';
import { skillTarget, type Skill } from './companion';
import type { questionSlot } from './questions/logic';
import type { DailySettings, Goal } from './settings';
import { ALL_CARDS } from './constants';

const DAY = 86_400_000;
export const WINDOW = 14;
export const MIN_DAYS = 7;
const daysBetween = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY;
const offsetDate = (date: string, days: number) =>
  new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);

export function timeline(today: string, examDate: string, weeks: number) {
  const days = daysBetween(today, examDate);
  const deadline = offsetDate(examDate, -7 * weeks);
  return {
    deadline,
    studyDays: Math.max(0, daysBetween(today, deadline)),
    dDay: days === 0 ? 'D-Day' : days > 0 ? 'D-' + days : 'D+' + -days,
    pause: days < 0 ? '시험일이 지났어요' : days === 0 ? '오늘은 시험일이에요'
      : today >= deadline ? '복습 기간이에요' : '',
  };
}

export interface DeckTarget {
  /** Every due review in front of the new cards: also of the subdecks, and of cards outside JLPT. */
  before?: { ids: number[]; due: number };
  leaf?: boolean;
  deckId: number;
  label: string;
  newCount: number;
  uncapped: number;
}
export interface CourseDay {
  introduced: number;
  target?: DeckTarget;
  available?: number;
  targets?: (DeckTarget & { available: number })[];
}
export const reviewLabels = {
  words: '어휘', basic: '기초 한자', book: '상용 한자', grammar: '기본 문법',
  audio: '음성', reverse: '한국어→일본어', questions: '어휘 문제', other: '기타',
};
export type ReviewKind = keyof typeof reviewLabels;
export const coreKinds: ReviewKind[] = ['words', 'basic', 'book'];
export const reviewOrder: ReviewKind[] = [...coreKinds, 'grammar'];
export const optionalKinds: ReviewKind[] = ['audio', 'reverse', 'questions', 'other'];
export interface ReviewStep {
  // Local work only. The legacy launch label may include a mixed subtree.
  greens?: number;
  reds?: [number, number][];
  label: string;
  due: number;
  deckId?: number;
  later?: number;
  tomorrow?: number;
  finished?: number;
  // Due reviews answered today, also those that need another step.
  rated?: number;
  limited?: number;
  blocked?: number;
  mixed?: boolean;
  level?: string;
}
export interface ReviewRow {
  due: number;
  steps?: ReviewStep[];
  target?: {
    deckId: number; label: string; mixed: boolean; level?: string; due?: number;
  };
  later?: number;
  finished?: number;
  reviewed?: boolean;
  readyAt?: number;
  pending?: boolean;
  failed?: boolean;
  retry?: () => void;
}
export interface Today {
  reviews: Partial<Record<ReviewKind, ReviewRow>>;
  kanji?: KanjiDay;
  words: CourseDay;
  grammar: CourseDay;
}

type Timeline = ReturnType<typeof timeline>;

function quota(day: CourseDay, baseline: number, unseen: number, time: Timeline) {
  const { introduced, target } = day;
  // Reconstruct the morning's workload so introducing a card doesn't move today's goal.
  const morning = unseen + introduced;
  const limit = time.studyDays
    ? Math.min(morning, Math.max(baseline, Math.ceil(morning / time.studyDays)))
    : 0;
  const remaining = Math.max(0, limit - introduced);
  const active = limit > 0 && (target !== undefined || remaining === 0);
  const done = active && !remaining;
  return {
    active, done, remaining, introduced, limit, baseline, available: day.available, targets: day.targets,
    target: active && !done ? target : undefined,
    reason: time.pause || (!active ? '새로 볼 카드가 없어요' : ''),
  };
}

export const sittingSize = (weekly: number) => Math.ceil(weekly * 2 / 7);

function kanjiPlan(day: KanjiDay, weekly: number) {
  const { counts, carried, oldest } = day.history;
  const block = sittingSize(weekly);
  const studied = day.introduced + carried;
  const week = counts.reduce((sum, count) => sum + count, 0);
  // A seven-day slice of an every-other-day rhythm alternates between three
  // and four sittings. On the day after study, allow the three-sitting side.
  const expected = Math.min(3, Math.ceil(oldest / 2));
  const onPace = week >= weekly || (counts[1] > 0 && week >= expected * block);
  // A scope or a deck can end mid-sitting. Only the end of both sources
  // can shorten the available work, never the exam date or a daily limit.
  const stock = day.stats.basic - day.stats.basicStarted + day.stats.bookRemaining;
  const done = studied >= block || onPace || (studied > 0 && !stock);
  const { target } = day;
  const active = !!target || done;
  const left = Math.min(stock, Math.max(0, block - studied));
  const nudge = !!target && stock >= block && oldest >= 3 && !counts.slice(0, 3).some(Boolean);
  return {
    ...day, block, studied, week, weekly, onPace, done, active, nudge,
    remaining: target && !done ? left : 0,
  };
}

// Planning estimates, not observed times. Never feed these back into the quota or Anki.
export const effort = { reviewSeconds: 15, kanjiMinutes: 2, wordMinutes: 2, grammarMinutes: 10 };

export function stoppingPoint(due: number, finished: number, minutes: number, kanji: number, words: number, grammar = 0, questions = 0, grammarDue = 0) {
  const available = minutes - grammar * effort.grammarMinutes - questions - grammarDue * effort.reviewSeconds / 60 - kanji * effort.kanjiMinutes - words * effort.wordMinutes;
  const limit = Math.max(0, Math.floor(available * 60 / effort.reviewSeconds));
  if (!due || due + finished <= limit) return;
  return { limit, finished, days: limit ? Math.ceil(due / limit) : null };
}

// Mixed-deck launch estimates include descendants. Only the local
// cards belong to this row, even as learning steps cross their due times.
export function stepCount(step: ReviewStep) {
  return step.reds ? (step.greens ?? 0) + step.reds.length : step.due + (step.later ?? 0);
}

function unfinished(row?: ReviewRow) {
  return row?.steps?.reduce((n, step) => n + stepCount(step), 0) ?? ((row?.due ?? 0) + (row?.later ?? 0));
}

export function reviewPlan(rows: Today['reviews']) {
  const core = coreKinds.map(kind => rows[kind]);
  const due = core.reduce((n, row) => n + (row?.due ?? 0), 0);
  const finished = core.reduce((n, row) => n + (row?.finished ?? 0), 0);
  const deferred = core.some(row => row?.steps?.some(s => s.blocked || s.later || s.tomorrow));
  const incomplete = core.some(row => row?.pending || row?.retry);
  const grammar = rows.grammar?.due ?? 0;
  const optional = optionalKinds.reduce((n, kind) => n + unfinished(rows[kind]), 0);
  const remaining = core.reduce((n, row) => n + unfinished(row), 0);
  const total = remaining + unfinished(rows.grammar);
  const current = reviewOrder.find(kind => rows[kind]?.target || rows[kind]?.pending);
  const target = current && rows[current]?.target;
  const label = current && target && reviewTitle(target);
  return { rows, due, remaining, total, finished, deferred, incomplete, grammar, optional, current, target, label };
}

/** The decks a sitting takes its new cards from. */
function newDecks(kanji?: ReturnType<typeof kanjiPlan>) {
  let left = kanji?.remaining ?? 0;
  return (kanji?.targets ?? (kanji?.target ? [kanji.target] : [])).flatMap(target => {
    const given = Math.min(left, target.newCount, 'available' in target ? Number(target.available) : target.uncapped);
    left -= given;
    return given ? target.before?.ids ?? [target.deckId] : [];
  });
}

/**
 * Today's share of a review backlog. `rest` is what stays due beyond it, `limited` what a deck's daily limit holds back.
 * `held` are the decks with a part of `rest`. The engine serves their reviews before their new cards.
 */
export interface Portion { size: number; goal: number; done: number; rest: number; limited: number; held: number[] }

/**
 * Splits the due reviews when more than `size` were due today, counting those already answered.
 * Each deck gets its share of the whole day, so a new read after some answers keeps the same shares.
 * Reviews of the decks in `first` come first, so that the new cards behind them can be reached.
 * Only the counts change: no card is moved, buried or rescheduled.
 */
export function dailyPortion(rows: Today['reviews'], size: number, more = 0, first: readonly number[] = []): { rows: Today['reviews']; portion: Portion } | undefined {
  const steps = reviewOrder.flatMap(kind => rows[kind]?.steps ?? []);
  const shares = steps.map(step => ({ greens: step.greens ?? step.due, rated: step.rated ?? 0, given: 0,
    first: first.includes(step.deckId!) }));
  const due = shares.reduce((n, s) => n + s.greens, 0);
  const done = shares.reduce((n, s) => n + s.rated, 0);
  if (!size || !due || due + done <= size) return;
  const goal = size + more;
  const left = Math.min(due, Math.max(0, goal - done));
  const filled = (s: typeof shares[number]) => (s.rated + s.given + 0.5) / (s.rated + s.greens);
  if (left === due) for (const s of shares) s.given = s.greens;
  else for (let i = 0; i < left; i++) {
    let next: typeof shares[number] | undefined;
    for (const s of shares) if (s.given < s.greens && (!next || (s.first === next.first ? filled(s) < filled(next) : s.first))) next = s;
    next!.given++;
  }
  const split: Today['reviews'] = { ...rows };
  let index = 0;
  for (const kind of reviewOrder) {
    const row = rows[kind];
    if (!row?.steps) continue;
    let held = 0;
    const parts = row.steps.map(step => {
      const { greens, given } = shares[index++];
      held += greens - given;
      const part = { ...step, greens: given };
      return { ...part, due: given || step.reds?.length ? Math.max(0, step.due - greens + given) : 0 };
    });
    const first = parts.find(s => s.due);
    split[kind] = { ...row, steps: parts, due: Math.max(0, row.due - held),
      target: first && { ...first, deckId: first.deckId!, mixed: !!first.mixed } };
  }
  return { rows: split, portion: { size, goal, done, rest: due - left,
    limited: steps.reduce((n, s) => n + (s.limited ?? 0), 0),
    held: [...new Set(steps.flatMap((s, i) => shares[i].given < shares[i].greens && s.deckId ? [s.deckId] : []))] } };
}

export function reviewTitle(target: NonNullable<ReviewRow['target']>) {
  return target.label + (target.mixed ? ' · 다른 복습 포함' : '');
}

/** Minutes left today for the reviews, the questions and the new cards in `amounts`. */
export function studyTime({ reviews, kanji, pace, time, slot }: ReturnType<typeof checklist>,
  amounts: Record<'kanji' | 'words' | 'grammar', number>, minutes: number) {
  const { words, grammar } = amounts;
  const { studyDays } = time;
  const reviewMinutes = reviews.total * effort.reviewSeconds / 60;
  const questions = slot?.available ? Math.max(0, 15 - slot.ms / 60_000) : 0;
  const daily = reviewMinutes + words * effort.wordMinutes + grammar * effort.grammarMinutes + questions;
  if (kanji || slot?.available) {
    const needed = Math.ceil(daily + amounts.kanji * effort.kanjiMinutes);
    return { needed, warning: needed > minutes ? { needed, gap: null } : null };
  }
  if (!studyDays || (!words && !grammar) || daily <= minutes * 1.2) return { warning: null };
  const available = Math.max(0, minutes - reviewMinutes) * studyDays;
  const w = pace.words.remaining;
  const g = pace.grammar.remaining;
  const cost = w * effort.wordMinutes + g * effort.grammarMinutes;
  // Project the remaining mix of both courses, with the same review load each day.
  const gap = cost ? Math.ceil((w + g) * Math.max(0, cost - available) / cost) : 0;
  return { warning: { needed: Math.ceil(daily), gap } };
}

/** Practice left once the cards are done, in the order to do it. */
export function openPractice(slot: ReturnType<typeof questionSlot> | undefined, skills: Record<Skill, number> | undefined,
  minutes: number, hasPractice: boolean, prioritize: boolean) {
  const open: ('덱 문제' | '독해·청해')[] = [];
  if (slot?.available && !slot.done) open.push('덱 문제');
  if (hasPractice && !practiced(skills, minutes)) open.push('독해·청해');
  return prioritize && hasPractice && !minutes ? open.reverse() : open;
}

// Listening is not done because reading is. Without records per skill any minutes count.
const practiced = (skills: Record<Skill, number> | undefined, minutes: number) =>
  skills ? Object.values(skills).every(n => n >= skillTarget) : minutes > 0;

export function checklist(day: Today, date: string, goal: Goal, daily: DailySettings, minutes: number,
  progress: { rows: ProgressRow[]; days: number; elapsed?: number }, slot?: ReturnType<typeof questionSlot>,
  prioritizePractice = false, hasPractice = true, kanjiPending = false, skills?: Record<Skill, number>) {
  const time = timeline(date, goal.examDate, daily.weeks);
  const pace = forecast(progress.rows, date, time.studyDays, progress.days, progress.elapsed);
  const words = quota(day.words, daily.words, pace.words.remaining, time);
  const grammar = quota(day.grammar, daily.grammar, pace.grammar.remaining, time);
  const kanji = day.kanji && kanjiPlan(day.kanji, daily.kanjiWeekly);
  const all = reviewPlan(day.reviews);
  const kanjiDecks = newDecks(kanji);
  // Where a preset puts reviews behind NEW, resting the new cards would hold those reviews back too.
  const split = reviewOrder.some(kind => day.reviews[kind]?.steps?.some(s => s.blocked)) ? undefined
    : dailyPortion(day.reviews, daily.reviewCap, daily.more?.day === date ? daily.more.cards : 0, kanjiDecks);
  const portion = split?.portion;
  // A deck whose reviews today's portion does not cover entirely cannot reach its new kanji.
  for (const { deckId, before } of portion ? kanji?.targets ?? [] : []) {
    if (!before || portion!.held.includes(deckId)) continue;
    const given = reviewOrder.flatMap(kind => split!.rows[kind]?.steps ?? [])
      .reduce((n, step) => before.ids.includes(step.deckId!) ? n + (step.greens ?? step.due) : n, 0);
    if (before.due > given) portion!.held.push(deckId);
  }
  const reviews = split ? reviewPlan(split.rows) : all;
  const sitting = kanji ? Math.min(kanji.block, kanji.studied + kanji.remaining) : 0;
  const stop = reviews.incomplete || kanjiPending ? undefined
    : portion ? { limit: portion.size, finished: all.finished, days: null } : stoppingPoint(all.remaining, all.finished,
    daily.minutes, sitting, words.active ? words.limit : 0, grammar.active ? grammar.limit : 0,
    slot?.available || slot?.done ? 15 : 0, all.total - all.remaining);
  const total = Number(hasPractice) + Number(!reviews.incomplete) + Number(words.active) + Number(grammar.active) + Number(!!kanji?.active)
    + Number(!!(slot?.available || slot?.done));
  const done = [!reviews.incomplete && !reviews.due, kanji?.done, words.done, grammar.done, slot?.done, practiced(skills, minutes)].filter(Boolean).length;
  const open = openPractice(slot, skills, minutes, hasPractice, prioritizePractice);
  const next = reviews.current ? (reviews.target ? '오늘 복습' : null)
    : kanji?.remaining && (!portion || (kanji.targets ?? []).some(t => t.newCount && !portion.held.includes(t.deckId))) ? '새 한자'
      : portion ? open[0] ?? null : words.target ? '새 단어' : grammar.target ? '기본 문법' : open[0] ?? null;
  return { time, reviews, backlog: day.reviews, portion, lifted: !!portion && portion.goal >= ALL_CARDS, stop, kanji, words, grammar, total, done, next, open, skills, pace, slot };
}

export const breakdown = {
  unseen: '처음 보는 카드', learning: '학습 중', review: '복습 중', mature: '장기 기억', suspended: '일시중단한 카드',
};
export type State = keyof typeof breakdown;
export type NoteSets = Record<Exclude<State, 'review'> | 'introduced', Set<number>>;
export interface ProgressRow extends Pick<Group, 'label' | 'course'> {
  started: number;
  remaining: number;
  introduced: number;
  counts: Record<State, number>;
}

export function countRows(groups: (Group & { ids: number[] })[], sets: NoteSets): ProgressRow[] {
  const seen = new Set<number>();
  return groups.map(({ label, course, ids }) => {
    const counts = { unseen: 0, learning: 0, review: 0, mature: 0, suspended: 0 };
    let started = 0;
    let remaining = 0;
    let introduced = 0;
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (!sets.unseen.has(id)) started++;
      else if (!sets.suspended.has(id)) remaining++;
      if (sets.introduced.has(id)) introduced++;
      if (sets.suspended.has(id)) counts.suspended++;
      else if (sets.unseen.has(id)) counts.unseen++;
      else if (sets.learning.has(id)) counts.learning++;
      else if (sets.mature.has(id)) counts.mature++;
      else counts.review++;
    }
    return { label, course, started, remaining, introduced, counts };
  });
}

export function totals(rows: ProgressRow[], course: Course) {
  const selected = rows.filter(row => row.course === course);
  const sum = (field: 'started' | 'remaining' | 'introduced') =>
    selected.reduce((n, row) => n + row[field], 0);
  return { started: sum('started'), remaining: sum('remaining'), introduced: sum('introduced') };
}

export const paceStatus = {
  warming: copy['jlpt.pace.warming'], unknown: copy['jlpt.pace.unknown'], onTrack: copy['jlpt.pace.onTrack'],
  behind: copy['jlpt.pace.behind'], caution: copy['jlpt.pace.caution'],
} as const;

export function forecast(rows: ProgressRow[], today: string, studyDays: number, recordedDays: number, elapsed?: number) {
  const window = Math.min(WINDOW, Math.max(1, (elapsed ?? WINDOW) + 1));
  const warming = elapsed !== undefined && elapsed < MIN_DAYS;
  const measured = elapsed === undefined ? recordedDays >= MIN_DAYS : !warming;
  const pace = (course: Course) => {
    const { started, remaining, introduced } = totals(rows, course);
    const required = studyDays ? remaining / studyDays : null;
    const actual = introduced / window;
    const days = !remaining ? 0 : introduced ? Math.ceil(remaining * window / introduced) : Infinity;
    const ratio = remaining ? introduced * studyDays / (remaining * window) : 1;
    const gap = Math.max(0, remaining - Math.floor(introduced * studyDays / window));
    return { started, remaining, required, actual, days, ratio, gap };
  };
  const words = pace('words');
  const grammar = pace('grammar');
  // A surplus of words cannot compensate for unfinished grammar, or vice versa.
  const days = Math.max(words.days, grammar.days);
  const ratio = Math.min(words.ratio, grammar.ratio);
  const complete = rows.some(r => r.started > 0) && days === 0;
  const empty = !complete && !days;
  const status = warming ? paceStatus.warming : !Number.isFinite(days) ? paceStatus.unknown
    : complete ? paceStatus.onTrack : empty ? paceStatus.unknown : !studyDays ? paceStatus.behind
    : !measured ? paceStatus.unknown : ratio >= 1 ? paceStatus.onTrack : ratio >= 0.8 ? paceStatus.caution : paceStatus.behind;
  const estimate = complete ? '완료' : empty || !measured ? '측정 중'
    : !Number.isFinite(days) ? '새 학습 기록 부족' : offsetDate(today, days);
  return { status, estimate, words, grammar, measured, window, gap: words.gap + grammar.gap } as const;
}
