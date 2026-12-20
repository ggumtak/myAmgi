import { computeYearStreak, sumReviewsEntry, type ReviewsEntry } from '../components/stats/statsLogic';
import type { HostPrefs } from '../host';
import { totals, type ProgressRow } from './plan';
import type { KanjiStats } from './kanji';
import type { Attempt } from './questions/types';
import { eligible, result, threeInRow } from './companion';
import type { Records } from './companionStorage';
import type { Course } from './scope';
import { bookLog, bookMinutes, LEVELS, validDate, type Level } from './settings';

export const MILESTONE_PREF = 'jlpt.milestones.v1';
export interface Milestone {
  id: string;
  title: string;
}

type Activity = Pick<Attempt, 'day' | 'mode' | 'finished'>;
export interface CompletedLevel { level: Level; course: Course; count: number }
export type ReviewCounts = Record<string, ReviewsEntry> | null | undefined;

// All three sources use Anki study dates. Only count a day once, including across devices.
export function longestStudyStreak(
  today: string, reviews: ReviewCounts, attempts: readonly (Activity | { day: string })[], prefs: HostPrefs
) {
  const days = new Map<number, number>();
  const end = Date.parse(today) / 86_400_000;
  let oldest = 0;
  function include(offset: number) {
    if (!Number.isInteger(offset) || offset > 0 || offset < -end) return;
    days.set(offset, 1);
    oldest = Math.min(offset, oldest);
  }
  for (const [offset, entry] of Object.entries(reviews ?? {})) {
    if (sumReviewsEntry(entry) > 0) include(Number(offset));
  }
  const offsetFor = (day: string) => Date.parse(day) / 86_400_000 - end;
  for (const attempt of attempts) include(offsetFor(attempt.day));
  for (const day of Object.keys(bookLog(prefs))) {
    if (validDate(day) && bookMinutes(prefs, day)) include(offsetFor(day));
  }
  // Apply the same streak rules as Home, extending its window to include past achievements.
  return computeYearStreak(days, 1 - oldest, oldest).longestStreak;
}

export function practiceAwards({ books, sessions, mocks }: Records): Milestone[] {
  const awards: Milestone[] = [];
  if (sessions.some(s => s.skill === 'reading')) awards.push({ id: 'reading', title: '첫 독해 기록' });
  if (sessions.some(s => s.skill === 'listening')) awards.push({ id: 'listening', title: '첫 청해 기록' });
  if (books.some(b => b.current > b.total)) awards.push({ id: 'book', title: '교재 한 권 완주' });
  const runs = mocks.filter(m => m.timed && !m.retake);
  if (runs.length) awards.push({ id: 'mock', title: '시간 재고 푼 첫 모의고사' });
  if (runs.some(m => result(m).passed)) awards.push({ id: 'mock.pass', title: '모의고사 합격선 달성' });
  if (runs.some(m => result(m).safety)) awards.push({ id: 'mock.safety', title: '모의고사 안정권 목표 달성' });
  if (LEVELS.some(level => threeInRow(eligible(runs, level)))) {
    awards.push({ id: 'mock.three', title: '모의고사 3회 연속 목표 달성' });
  }
  return awards;
}

export function earnedMilestones(
  rows: ProgressRow[], goal: Level, longest: number, attempts: readonly Activity[], other: CompletedLevel[] = [],
  kanji?: KanjiStats
) {
  const earned: Milestone[] = [];
  const completed = [...other];
  for (const level of LEVELS) {
    // Both N5 rows belong to one level. A child deck left unseen prevents completion.
    const group = rows.filter(row => row.label.split(' ')[0] === level);
    for (const course of ['words', 'grammar'] as const) {
      const { started, remaining } = totals(group, course);
      if (started > 0 && remaining === 0) completed.push({ level, course, count: started });
    }
  }
  for (const { level, course, count } of completed) {
    const name = course === 'words' ? '단어' : '기본 문법';
    earned.push({ id: course + level, title: `${level} ${name} ${count.toLocaleString('ko-KR')}개 완주` });
  }

  const { started, remaining } = totals(rows, 'words');
  for (const percent of [25, 50, 75, 100]) {
    if (started && started * 100 >= (started + remaining) * percent) {
      earned.push({ id: `goal${goal}.${percent}`, title: `${goal}까지 어휘 ${percent}% 시작` });
    }
  }
  for (const count of [7, 30, 100]) {
    if (longest >= count) earned.push({ id: 'streak' + count, title: `JLPT ${count}일 연속 학습` });
  }
  if (kanji) {
    for (let count = 100; count <= kanji.allStarted; count += 100) {
      earned.push({ id: 'kanji.' + count, title: `서로 다른 한자 ${count.toLocaleString('ko-KR')}자 시작` });
    }
    const scopes = [{ level: goal, started: kanji.started, total: kanji.total }];
    if (!kanji.remaining && kanji.next) scopes.push(kanji.next);
    for (const { level, started, total } of scopes) {
      for (const percent of [50, 75, 100]) {
        if (total && started * 100 >= total * percent) {
          earned.push({ id: `kanji.${level}.${percent}`, title: `${level}까지 목표 한자 ${percent}% 시작` });
        }
      }
    }
    if (kanji.basic && kanji.basicStarted === kanji.basic) {
      earned.push({ id: 'kanji.basic', title: `기초 한자 ${kanji.basic}자 완주` });
    }
  }

  let best = -1;
  for (const { mode, finished } of attempts) {
    if (mode === 'exam' && finished !== undefined) best = Math.max(best, finished);
  }
  if (best >= 0) earned.push({ id: 'exam', title: '실전 1세트 완주' });
  for (const percent of [70, 80]) {
    if (best >= percent) earned.push({ id: 'exam' + percent, title: `실전 정답률 ${percent}% 이상` });
  }
  return earned.reverse();
}

// Only a complete snapshot can establish which achievements predate this visit.
export function completeHistory(plan: import('./usePlan').Plan) {
  return !plan.historyPending && !plan.questionsPending && !plan.kanjiPending && !plan.failedCourses && !plan.kanjiError
    && !!plan.questions && !plan.questions.partial && !!plan.practice && !!plan.mock && !plan.retryPractice && !plan.retryMock
    && Object.values(plan.reviews.rows).every(row => !row?.retry && !row?.pending);
}

export function milestoneUpdate(stored: unknown, earned: Milestone[]) {
  // An empty array means the first visit happened before the first achievement.
  const first = !Array.isArray(stored);
  const previous: Milestone[] = first ? [] : stored.filter(item =>
    typeof item?.id === 'string' && typeof item?.title === 'string');
  const seen = new Set(previous.map(item => item.id));
  const fresh = earned.filter(item => !seen.has(item.id));
  return { first, fresh, history: [...fresh, ...previous] };
}
