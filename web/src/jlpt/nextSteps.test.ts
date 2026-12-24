import { beforeEach, expect, it, vi } from 'vitest';
import { skillMinutes, type Session } from './companion';
import { readRecords } from './companionStorage';
import { dailyQuestions } from './dailyExtras';
import { drillStep, nextSteps, readNextSteps } from './nextSteps';
import { loadDrill } from './drill/drillData';
import { checklist } from './plan';
import { loadQuestions } from './questions/catalog';
import { questionSlot } from './questions/logic';
import { DEFAULT_DAILY, DEFAULT_GOAL, readGoal } from './settings';

let answered: { ms: number; day: string }[] = [];
vi.mock(import('./drill/drillData'), async original => ({ ...await original(), loadDrill: vi.fn() }));
vi.mock('./dailyExtras', () => ({ dailyQuestions: vi.fn() }));
vi.mock('./companionStorage', async load => ({ ...await load<object>(), readRecords: vi.fn() }));
vi.mock('./settings', async load => ({ ...await load<object>(), readGoal: vi.fn() }));
vi.mock('./questions/catalog', () => ({ loadQuestions: vi.fn() }));
vi.mock('./questions/storage', () => ({ allAttempts: () => answered }));

const day = '2026-12-19';
const target = { deckId: 12, label: 'N4', newCount: 10, uncapped: 100 };
const make = (reading: number, listening: number, slot?: ReturnType<typeof questionSlot>, words = false, prioritize = false) =>
  checklist({ reviews: {}, words: { introduced: 0, ...(words && { target }) }, grammar: { introduced: 0 } }, day, DEFAULT_GOAL, DEFAULT_DAILY,
    reading + listening, { days: 7, rows: words ? [{ course: 'words', label: 'N4', remaining: 90, started: 0, introduced: 0,
      counts: { unseen: 90, learning: 0, review: 0, mature: 0, suspended: 0 } }] : [] }, slot, prioritize, true, false, { reading, listening });
const first = (plan: ReturnType<typeof make>) => nextSteps(plan)[0];

it('leads from questions to the skill still short of its own minutes, then stops', () => {
  const slot = questionSlot([], day);
  expect(first(make(0, 0, slot))).toMatchObject({ label: '덱 문제', path: '#/jlpt/questions?set=daily' });
  const finished = { ...slot, done: true };
  expect(first(make(0, 0, finished))).toMatchObject({ label: '독해', skill: 'reading' });
  expect(first(make(11, 12, finished))?.skill).toBe('reading');
  expect(first(make(40, 0, finished))?.skill).toBe('listening');
  expect(first(make(12, 12, finished))).toBeUndefined();
  // Behind schedule, reading comes first until some of it is done. The questions stay open.
  expect(nextSteps(make(0, 0, slot, false, true)).map(s => s.label)).toEqual(['독해', '덱 문제']);
  expect(nextSteps(make(3, 0, slot, false, true)).map(s => s.label)).toEqual(['덱 문제', '독해']);
  // Still known when a card limit keeps new words open.
  const limited = make(0, 0, slot, true);
  expect(limited.next).toBe('새 단어');
  expect(first(limited)?.label).toBe('덱 문제');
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

const read = (domain: 'practice' | 'mock', on = '', minutes = { reading: 0, listening: 0 }) => ({ domain, stamp: '1', restored: false, parts: new Map([['w', {
  books: [], mocks: [], sessions: (['reading', 'listening'] as const).map(skill =>
    ({ id: skill, at: 1, day: on, skill, minutes: minutes[skill], reasons: [] })) }]]) });
const pool = (ids: number[]) => ({ ids, excluded: new Set(),
  blocks: ids.map(id => ({ key: String(id), ids: [id], type: 'reading', level: 'N4' })) }) as never;

beforeEach(() => {
  answered = [];
  vi.mocked(loadDrill).mockReset().mockRejectedValue(Error('no such deck'));
  vi.mocked(dailyQuestions).mockResolvedValue({ available: true, log: { collection: 'c', shards: {} } });
  vi.mocked(loadQuestions).mockReset().mockResolvedValue(pool([1]));
  vi.mocked(readGoal).mockResolvedValue(DEFAULT_GOAL);
  vi.mocked(readRecords).mockImplementation(async domain => read(domain));
});

it('puts the short verb practice first until its ten answers are in', async () => {
  const labels = async () => (await readNextSteps('N2', day, {}, new AbortController().signal)).map(s => s.label);
  const source = (answers: number, verbs = 12) => ({ verbs: Array(verbs).fill({}), log: { stamp: '1',
    parts: new Map([['w', Array.from({ length: answers }, (_, i) => [i + 1, Number(day.replaceAll('-', '')), 0, '1', 1])]]) } }) as never;
  vi.mocked(loadDrill).mockResolvedValue(source(9));
  expect(await labels()).toEqual([drillStep.label, '덱 문제', '독해']);
  vi.mocked(loadDrill).mockResolvedValue(source(10));
  expect(await labels()).toEqual(['덱 문제', '독해']);
  // Too few verbs to ask.
  vi.mocked(loadDrill).mockResolvedValue(source(0, 9));
  expect(await labels()).toEqual(['덱 문제', '독해']);
});

it('finds the same steps at the end of a session as on Today', async () => {
  const signal = new AbortController().signal;
  const open = async (prefs = {}, on = day) => (await readNextSteps('N2', on, prefs, signal)).map(s => s.path);
  const [questions, reading] = ['#/jlpt/questions?set=daily', '#/jlpt?practice=reading'];
  const spend = (minutes: { reading: number; listening: number }) =>
    vi.mocked(readRecords).mockImplementation(async domain => read(domain, day, minutes));
  expect(await open()).toEqual([questions, reading]);
  expect(loadQuestions).not.toHaveBeenCalled();
  // Reading alone does not finish the pair.
  for (const minutes of [{ reading: 12, listening: 0 }, { reading: 3, listening: 30 }, { reading: 12, listening: 12 }]) {
    spend(minutes);
    expect(await open()).toEqual(nextSteps(make(minutes.reading, minutes.listening, questionSlot([], day))).map(s => s.path));
  }
  expect(await open()).toEqual([questions]);
  answered = [{ ms: 15 * 60_000, day: '2026-12-18' }, { ms: 60_000, day }];
  expect(await open()).toEqual([questions]);
  // Nothing left to answer today, though the time is not up.
  vi.mocked(loadQuestions).mockResolvedValue(pool([]));
  expect(await open()).toEqual([]);
  answered.push({ ms: 14 * 60_000, day });
  vi.mocked(loadQuestions).mockClear();
  expect(await open()).toEqual([]);
  expect(loadQuestions).not.toHaveBeenCalled();
  // The last weeks before the exam put reading first, as Today does.
  answered = [];
  spend({ reading: 0, listening: 0 });
  expect(await open({}, '2027-06-20')).toEqual([reading, questions]);
  // A clock already runs, so nothing offers to start another.
  expect(await open({ 'jlpt.timer.v1': { stamp: '1', skill: 'listening', start: Date.now() } })).toEqual([questions]);
  vi.mocked(readRecords).mockRejectedValue(new Error('offline'));
  vi.mocked(dailyQuestions).mockRejectedValue(new Error('offline'));
  expect(await open()).toEqual([]);
});
