import { expect, it } from 'vitest';
import { skillMinutes, type Session } from './companion';
import { linkedSkill, nextStep } from './nextStep';
import { checklist } from './plan';
import { questionSlot } from './questions/logic';
import { DEFAULT_DAILY, DEFAULT_GOAL } from './settings';

const day = '2026-12-19';
const target = { deckId: 12, label: 'N4', newCount: 10, uncapped: 100 };
const make = (reading: number, listening: number, slot?: ReturnType<typeof questionSlot>, words = false) => ({
  ...checklist({ reviews: {}, words: { introduced: 0, ...(words && { target }) }, grammar: { introduced: 0 } }, day, DEFAULT_GOAL, DEFAULT_DAILY,
    reading + listening, { days: 7, rows: words ? [{ course: 'words', label: 'N4', remaining: 90, started: 0, introduced: 0,
      counts: { unseen: 90, learning: 0, review: 0, mature: 0, suspended: 0 } }] : [] }, slot, false, true, false, { reading, listening }),
  questionsPending: false,
});

it('leads from questions to the skill still short of its own minutes, then stops', () => {
  const slot = questionSlot([], day);
  expect(nextStep(make(0, 0, slot))).toMatchObject({ label: '덱 문제', path: '#/jlpt/questions?set=daily' });
  const finished = { ...slot, done: true };
  expect(nextStep(make(0, 0, finished))).toMatchObject({ label: '독해', skill: 'reading' });
  expect(nextStep(make(11, 12, finished))?.skill).toBe('reading');
  expect(nextStep(make(40, 0, finished))?.skill).toBe('listening');
  expect(nextStep(make(12, 12, finished))).toBeUndefined();
  expect(nextStep({ ...make(0, 0, slot), questionsPending: true })).toBeUndefined();
  // Still known when a card limit keeps new words open.
  const limited = make(0, 0, slot, true);
  expect(limited.next).toBe('새 단어');
  expect(nextStep(limited)?.label).toBe('덱 문제');
});

it('counts reading and listening as done only when each reached its minutes', () => {
  const done = (reading: number, listening: number) => make(reading, listening).done;
  expect(done(24, 0)).toBe(done(0, 0));
  expect(done(12, 12)).toBe(done(0, 0) + 1);
});

it('adds up the minutes of the day per skill', () => {
  const s = (skill: Session['skill'], minutes: number, on = day): Session => ({ id: 'a', at: 1, day: on, skill, minutes, reasons: [] });
  expect(skillMinutes([s('reading', 5), s('reading', 8), s('listening', 3), s('listening', 60, '2026-12-18')], day))
    .toEqual({ reading: 13, listening: 3 });
});

it('starts a clock only for a link that names a skill', () => {
  expect(linkedSkill('#/jlpt?practice=listening')).toBe('listening');
  for (const hash of ['#/jlpt', '#/jlpt?start=1', '#/jlpt?practice=words', '#/jlpt/questions?practice=reading']) expect(linkedSkill(hash)).toBeUndefined();
});
