import { graphs } from '../anki/stats';
import { calcTrueRetentionMetric, type TrueRetention } from '../components/stats/statsLogic';
import { sections } from './companion';
import { focusTypes } from './questions/selection';
import { practicePlan, type Attempt } from './questions/types';
import { courseQuery, kanjiTypes, levelsThrough } from './scope';
import type { Level } from './settings';
import type { Plan } from './usePlan';

export function retention(tr: TrueRetention | null | undefined) {
  const { total, passed } = calcTrueRetentionMetric(tr);
  return total < 50 ? undefined : passed * 100 / total;
}

export async function readRetention(level: Level, signal?: AbortSignal) {
  const scope = [courseQuery(level, 'words'), ...Object.values(kanjiTypes).map(n => '"note:' + n + '"')];
  const data = await graphs(scope.map(s => '(' + s + ')').join(' or '), 30, signal);
  return { rate: retention(data.trueRetention?.month) };
}

export function unseen(attempts: Attempt[], levels: Level[]) {
  const first = new Map<number, Attempt>();
  for (const a of attempts) {
    if (levels.includes(a.level) && (first.get(a.noteId)?.at ?? Infinity) > a.at) first.set(a.noteId, a);
  }
  const groups = new Map<string, Attempt[]>();
  for (const a of first.values()) {
    if (!groups.has(a.type)) groups.set(a.type, []);
    groups.get(a.type)!.push(a);
  }
  const sample = [...groups.values()].filter(g => g.length >= practicePlan.min).flat();
  return sample.length ? Math.floor(sample.filter(a => a.correct).length * 100 / sample.length) : undefined;
}

type Inputs = Pick<Plan, 'attempts' | 'day' | 'goal' | 'stop' | 'readiness'> & {
  pace: Pick<Plan['pace'], 'status'>;
};
export function weekly(plan: Inputs, rate?: number) {
  const { readiness: r, stop, day, goal } = plan;
  if ((stop && (stop.days === null || stop.days > 2)) || (rate !== undefined && rate < 80)) return 'core';
  const due = r?.checks.find(c => !c.met && c.due >= day && Date.parse(c.due) - Date.parse(day) <= 30 * 86400000);
  if (due || (r?.review && !r.weekly)) return 'mock';
  if (r?.last && (r.last.weak || Math.min(...r.last.rates) < 75)) return 'section';
  if (focusTypes(plan.attempts, levelsThrough(goal.level)).length) return 'questions';
  if (plan.pace.status === '지연' && rate !== undefined && rate >= 80) return 'pace';
  return 'steady';
}

export function weakest(plan: Inputs) {
  const last = plan.readiness?.last;
  if (!last) return;
  return sections(plan.goal.level)[last.weak ? last.weakest : last.rates.indexOf(Math.min(...last.rates))];
}
