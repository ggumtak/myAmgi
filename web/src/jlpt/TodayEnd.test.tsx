import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import { readRecords } from './companionStorage';
import { dailyQuestions } from './dailyExtras';
import { nextSteps } from './nextSteps';
import { TodayEndView } from './TodayEnd';

vi.mock('../context/AppContext', () => ({ useApp: () => ({}) }));
vi.mock('./dailyExtras', () => ({ dailyQuestions: vi.fn() }));
vi.mock('./companionStorage', async load => ({ ...await load<object>(), readRecords: vi.fn() }));

const nothing = { leave: vi.fn(), restart: vi.fn(), extend: vi.fn(), options: vi.fn(), open: vi.fn() };
const limit = (deckId: number, course: 'kanji' | 'words' | 'grammar', label: string) => ({ deckId, course, label, newCount: 5, uncapped: 5, spare: 0 });
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)/g)].map(m => m[1]);

it('names the deck on each button, says the limit once, and keeps the way out last', () => {
  const html = renderToStaticMarkup(<TodayEndView {...nothing} rollover={false} blocked={new Set()}
    limits={[limit(1, 'kanji', '상용'), limit(2, 'words', 'N4'), limit(2, 'words', 'N3'), limit(3, 'words', 'N2'), limit(4, 'grammar', 'N2')]} next={{ questions: true, practice: true }} summary={<b>요약</b>} />);
  expect(buttons(html)).toEqual(['독해·청해 하러 가기', '덱 문제 15분 하러 가기', '한자 상용 새 카드 늘리기',
    '단어 N4·N3 새 카드 늘리기', '단어 N2 새 카드 늘리기', '문법 N2 새 카드 늘리기', '오늘의 JLPT로']);
  expect(html.match(/한도/g)).toHaveLength(1);
  expect(html).toContain('요약');
});

it('offers no daily task that is done, unknown or on the day that has ended', () => {
  const view = (rollover: boolean, next?: { questions: boolean; practice: boolean }) => buttons(renderToStaticMarkup(
    <TodayEndView {...nothing} rollover={rollover} blocked={new Set()} limits={[]} next={next} />));
  expect(view(false)).toEqual(['오늘의 JLPT로']);
  expect(view(false, { questions: false, practice: false })).toEqual(['오늘의 JLPT로']);
  expect(view(true, { questions: true, practice: true })).toEqual(['새 오늘 공부 시작', '오늘의 JLPT로']);
});

const day = '2026-12-24';
let answered: { ms: number; day: string }[] = [];
vi.mock('./questions/storage', async load => ({ ...await load<object>(), allAttempts: () => answered }));
const read = (day: string) => ({ domain: 'practice' as const, stamp: '1', restored: false, parts: new Map([['w', {
  books: [], mocks: [], sessions: [{ id: 's', at: 1, bookId: 'b', skill: 'reading' as const, day, minutes: 30, reasons: [] }] }]]) });

beforeEach(() => {
  answered = [];
  vi.mocked(dailyQuestions).mockResolvedValue({ available: true, log: { collection: 'c', shards: {} } });
  vi.mocked(readRecords).mockResolvedValue(read('2026-12-23'));
});

it('counts a daily task as open until 15 minutes of questions and any reading time that day', async () => {
  const signal = new AbortController().signal;
  const open = () => nextSteps('N2', day, {}, signal);
  expect(await open()).toEqual({ questions: true, practice: true });
  answered = [{ ms: 15 * 60_000, day: '2026-12-23' }, { ms: 60_000, day }];
  expect((await open()).questions).toBe(true);
  answered.push({ ms: 14 * 60_000, day });
  expect((await open()).questions).toBe(false);
  vi.mocked(readRecords).mockResolvedValue(read(day));
  expect((await open()).practice).toBe(false);
  vi.mocked(dailyQuestions).mockResolvedValue(null);
  vi.mocked(readRecords).mockRejectedValue(new Error('offline'));
  expect(await open()).toEqual({ questions: false, practice: false });
});
