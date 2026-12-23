import type { Question } from './parser';
import { pools, type Block } from './selection';
import { questionTypes, type Attempt, type Mode } from './types';

export function shuffle<T>(values: readonly T[]) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function lastAnswers(attempts: readonly Attempt[]) {
  const latest = new Map<number, Attempt>();
  for (const a of attempts) {
    if ((latest.get(a.noteId)?.at ?? 0) <= a.at) latest.set(a.noteId, a);
  }
  return latest;
}

export function grade(q: Question, choice: string | null, mode: Mode, day: string, ms: number, at: number): Attempt {
  if (choice !== null && !q.choices.some(c => c.id === choice)) throw new Error('보기를 다시 선택해 주세요.');
  return {
    noteId: q.noteId, type: q.type, level: q.level, choice, correct: choice === q.correctId,
    unknown: choice === null, ms: Math.max(0, Math.round(ms)), day, mode, at,
  };
}

export function summarize(attempts: readonly Attempt[]) {
  const count = attempts.length;
  const correct = attempts.filter(a => a.correct).length;
  const ms = attempts.reduce((n, a) => n + a.ms, 0);
  return { count, correct, ms, percent: count ? Math.floor(100 * correct / count) : null };
}

export function byType(attempts: readonly Attempt[]) {
  return questionTypes.map(type => ({ type, ...summarize(attempts.filter(a => a.type === type)) }));
}

export function questionSlot(attempts: readonly Attempt[], day: string, pool?: { ids: number[]; blocks: Block[]; excluded: Set<number> }) {
  const stats = summarize(attempts.filter(a => a.day === day));
  let available = true;
  if (pool) {
    const blocks = pool.blocks;
    const { fresh, missed } = pools(blocks.filter(b => !b.ids.some(id => pool.excluded.has(id))), attempts, 'daily', day);
    available = fresh.length + missed.length > 0;
  }
  return { ...stats, done: stats.ms >= 15 * 60_000, available };
}

export function clock(ms: number) {
  return Math.floor(ms / 60_000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');
}

// Back inside a visible set: ask before dropping unanswered items, else leave as before.
// A save in flight never traps Back: the write finishes on its own.
export function backAction(s: { active: boolean; total: number; saved: number; exam: boolean }) {
  if (!s.active) return 'pass' as const;
  return s.saved < s.total && (s.saved > 0 || s.exam) ? 'ask' as const : 'pass' as const;
}

export function leaveMessage(saved: number, remaining: number) {
  return saved > 0
    ? `지금까지 제출한 ${saved}문제의 답은 이미 저장됐어요. 지금 나가면 남은 ${remaining}문제는 이어서 풀 수 없어요.`
    : '아직 제출한 답이 없어요. 지금 나가면 이 시험 세트가 끝나요.';
}
