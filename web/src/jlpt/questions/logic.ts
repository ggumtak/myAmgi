import type { Level } from '../settings';
import type { Question } from './parser';
import { questionTypes, type Attempt, type Mode } from './types';

export function shuffle<T>(values: readonly T[]) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function lastAnswers(attempts: readonly Attempt[]) {
  const latest = new Map<number, Attempt>();
  for (const a of attempts) {
    if ((latest.get(a.noteId)?.at ?? 0) <= a.at) latest.set(a.noteId, a);
  }
  return latest;
}

export function candidates(ids: number[], attempts: readonly Attempt[]) {
  const latest = lastAnswers(attempts);
  const unseen: number[] = [];
  const wrong: number[] = [];
  for (const id of new Set(ids)) {
    const last = latest.get(id);
    if (!last) unseen.push(id);
    else if (!last.correct) wrong.push(id);
  }
  return [...shuffle(unseen), ...shuffle(wrong)];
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

export const minSample = 5;
export function recentAccuracy(attempts: readonly Attempt[], level: Level, today: string) {
  const start = new Date(Date.parse(today) - 13 * 86400000).toISOString().slice(0, 10);
  return byType(attempts.filter(a => a.level === level && a.day >= start && a.day <= today));
}

export function questionSlot(attempts: readonly Attempt[], day: string, pool?: { ids: number[]; excluded: Set<number> }) {
  const stats = summarize(attempts.filter(a => a.day === day));
  const latest = lastAnswers(attempts);
  const available = !pool || pool.ids.some(id => !pool.excluded.has(id) && !latest.get(id)?.correct);
  return { ...stats, done: stats.ms >= 15 * 60_000, available };
}

export function clock(ms: number) {
  return Math.floor(ms / 60_000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0');
}
