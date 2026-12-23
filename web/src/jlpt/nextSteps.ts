import type { HostPrefs } from '../host';
import { readiness, skillMinutes, skills, skillTarget, type Skill } from './companion';
import { activeTimer, records, readRecords } from './companionStorage';
import { dailyQuestions } from './dailyExtras';
import { openPractice, timeline } from './plan';
import { loadQuestions } from './questions/catalog';
import { questionSlot } from './questions/logic';
import { allAttempts } from './questions/storage';
import { bookMinutes, readDaily, readGoal, type Level } from './settings';
import type { Plan } from './usePlan';

export interface NextStep { label: string; path: string; skill?: Skill }

/**
 * What to do after the cards, in order. Today offers the first one and the end of a session all of them.
 * The path starts the step from any screen.
 */
export function nextSteps(plan: Pick<Plan, 'open' | 'skills'>): NextStep[] {
  return plan.open.map(step => {
    if (step === '덱 문제') return { label: step, path: '#/jlpt/questions?set=daily' };
    const skill: Skill = (plan.skills?.reading ?? 0) < skillTarget ? 'reading' : 'listening';
    return { label: skills[skill], skill, path: '#/jlpt?practice=' + skill };
  });
}

/** The skill a link such as `#/jlpt?practice=reading` asks to start. */
export function linkedSkill(hash: string): Skill | undefined {
  const skill = /^#\/jlpt\?practice=(\w+)$/.exec(hash)?.[1];
  return skill === 'reading' || skill === 'listening' ? skill : undefined;
}

// The same steps without a plan, read only at the end of a session. A failed read leaves its
// step out, and 오늘의 JLPT로 leads to all of them.
export async function readNextSteps(level: Level, day: string, prefs: HostPrefs, signal: AbortSignal) {
  const [questions, practice, mock, goal] = await Promise.allSettled([dailyQuestions(level, signal),
    readRecords('practice', signal), readRecords('mock', signal), readGoal(signal)]);
  const preview = questions.status === 'fulfilled' ? questions.value : null;
  const attempts = preview?.available ? allAttempts(preview.log, prefs) : [];
  let slot = preview?.available ? questionSlot(attempts, day) : undefined;
  // Answered questions can use up the set, which only the full index knows.
  if (slot && !slot.done && attempts.length) {
    const pool = await loadQuestions(level, signal).catch(() => null);
    if (pool) slot = questionSlot(attempts, day, pool);
  }
  const store = practice.status === 'fulfilled' ? practice.value : undefined;
  const sessions = store && records(store, prefs).sessions;
  const spent = sessions && skillMinutes(sessions, day);
  const minutes = bookMinutes(prefs, day) + (spent ? spent.reading + spent.listening : 0);
  const promote = goal.status === 'fulfilled' && mock.status === 'fulfilled' && readiness(records(mock.value, prefs).mocks,
    goal.value, day, timeline(day, goal.value.examDate, readDaily(prefs).weeks).deadline).promote;
  const steps = nextSteps({ skills: spent, open: openPractice(slot, spent, minutes, !!store || minutes > 0, promote && !!store) });
  // Today shows a running clock in place of the button that starts one.
  return store && activeTimer(store.stamp, prefs) ? steps.filter(step => !step.skill) : steps;
}
