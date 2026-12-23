import { expect, it } from 'vitest';
import { JLPT_DECK, JLPT_SUMMARY, jlptDeckPatch, jlptMemory } from './jlptLead';

const at = (time: string) => new Date('2026-12-24T' + time);
const stored = (day: string, end?: string) => ({ [JLPT_SUMMARY]: { id: `17/${day}/1/N2/2027-07-04/5/-1/session/x`, summary: { end } } });

it('remembers whether JLPT work was left on this study day', () => {
  expect(jlptMemory({}, at('12:00'))).toBe('none');
  expect(jlptMemory({ [JLPT_SUMMARY]: null }, at('12:00'))).toBe('none');
  expect(jlptMemory(stored('2026-12-24'), at('12:00'))).toBe('work');
  expect(jlptMemory(stored('2026-12-24', 'done'), at('12:00'))).toBe('finished');
  expect(jlptMemory({ ...stored('2026-12-24', 'done'), 'jlpt.showHome': false }, at('12:00'))).toBe('none');
  // A new study day has new work, and it starts at the collection's own hour.
  expect(jlptMemory(stored('2026-12-23', 'done'), at('12:00'))).toBe('work');
  expect(jlptMemory(stored('2026-12-23', 'done'), at('03:00'))).toBe('finished');
  expect(jlptMemory({ ...stored('2026-12-23', 'done'), 'home.cache.v1': { data: { rolloverHour: 2 } } }, at('03:00'))).toBe('work');
});

it('forgets the deck of a JLPT session once the owner opens it directly', () => {
  expect(jlptDeckPatch({}, 7, true)).toEqual({ [JLPT_DECK]: 7 });
  expect(jlptDeckPatch({ [JLPT_DECK]: 7 }, 7, true)).toEqual({});
  expect(jlptDeckPatch({ [JLPT_DECK]: 7 }, 8, false)).toEqual({});
  expect(jlptDeckPatch({ [JLPT_DECK]: 7 }, 7, false)).toEqual({ [JLPT_DECK]: null });
});
