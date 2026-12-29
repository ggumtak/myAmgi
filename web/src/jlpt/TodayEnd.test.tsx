import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { nextSteps } from './nextSteps';
import { TodayEndView } from './TodayEnd';

vi.mock('../context/AppContext', () => ({ useApp: () => ({}) }));

const nothing = { leave: vi.fn(), restart: vi.fn(), extend: vi.fn(), options: vi.fn(), open: vi.fn() };
const limit = (deckId: number, course: 'kanji' | 'words' | 'grammar', label: string) => ({ deckId, course, label, newCount: 5, uncapped: 5, spare: 0 });
const both = nextSteps({ open: ['덱 문제', '독해·청해'], skills: { reading: 12, listening: 0 } });
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)/g)].map(m => m[1]);

it('names the deck on each button, says the limit once, and keeps the way out last', () => {
  const html = renderToStaticMarkup(<TodayEndView {...nothing} rollover={false} blocked={new Set()}
    limits={[limit(1, 'kanji', '상용'), limit(2, 'words', 'N4'), limit(2, 'words', 'N3'), limit(3, 'words', 'N2'), limit(4, 'grammar', 'N2')]} next={both} summary={<b>요약</b>} />);
  expect(buttons(html)).toEqual(['덱 문제 시작하기', '청해 시작하기', '한자 상용 새 카드 늘리기',
    '단어 N4·N3 새 카드 늘리기', '단어 N2 새 카드 늘리기', '문법 N2 새 카드 늘리기', '오늘의 JLPT로']);
  expect(html.match(/한도/g)).toHaveLength(1);
  expect(html).toContain('요약');
});

it('offers no daily task on the day that has ended', () => {
  const view = (rollover: boolean, next = both) => buttons(renderToStaticMarkup(
    <TodayEndView {...nothing} rollover={rollover} blocked={new Set()} limits={[]} next={next} />));
  expect(view(false, [])).toEqual(['오늘의 JLPT로']);
  expect(view(true)).toEqual(['새 오늘 공부 시작', '오늘의 JLPT로']);
});

it('says the portion is done, offers more without the full number, and brings new cards back at the end', () => {
  const view = (rest: number, limited = 0, limits = [] as ReturnType<typeof limit>[]) => renderToStaticMarkup(<TodayEndView {...nothing} rollover={false} blocked={new Set()} limits={limits} next={[]}
    portion={{ size: 100, goal: 100, done: 0, rest, limited, held: rest ? [1] : [] }} more={vi.fn()} />);
  expect(buttons(view(492))).toEqual(['복습 100장 더 하기', '오늘만 쌓인 복습 모두 하기', '오늘의 JLPT로']);
  expect(view(492)).not.toContain('492');
  // The kanji deck has a limit of its own. The day still ends with the portion.
  expect(view(492, 0, [limit(1, 'kanji', '상용')])).toContain('오늘 분량의 복습을 마쳤어요');
  expect(view(492, 0, [limit(1, 'kanji', '상용')])).not.toContain('한도');
  expect(buttons(view(12))).toEqual(['복습 12장 더 하기', '오늘의 JLPT로']);
  expect(view(0)).toContain('쌓인 복습을 모두');
  expect(view(0, 5)).not.toContain('쌓인 복습을 모두');
  expect(buttons(view(0))).toEqual(['오늘 공부 이어하기', '오늘의 JLPT로']);
});
