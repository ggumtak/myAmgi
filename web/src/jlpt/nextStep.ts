import { skills, skillTarget, type Skill } from './companion';
import type { Plan } from './usePlan';

export interface NextStep { label: string; path: string; skill?: Skill }

/**
 * What to do after the cards: deck questions, reading or listening, in the order of `plan.next`.
 * Undefined when nothing is left or it is not known yet. The path starts the step from any screen.
 */
export function nextStep(plan: Pick<Plan, 'nextPractice' | 'skills' | 'questionsPending'>): NextStep | undefined {
  if (plan.questionsPending || !plan.nextPractice) return;
  if (plan.nextPractice === '덱 문제') return { label: plan.nextPractice, path: '#/jlpt/questions?set=daily' };
  const skill: Skill = (plan.skills?.reading ?? 0) < skillTarget ? 'reading' : 'listening';
  return { label: skills[skill], skill, path: '#/jlpt?practice=' + skill };
}

/** The skill a link such as `#/jlpt?practice=reading` asks to start. */
export function linkedSkill(hash: string): Skill | undefined {
  const skill = /^#\/jlpt\?practice=(\w+)$/.exec(hash)?.[1];
  return skill === 'reading' || skill === 'listening' ? skill : undefined;
}
