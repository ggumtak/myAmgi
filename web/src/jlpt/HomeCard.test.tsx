import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { DeckTreeNode } from '../anki/decks';
import HomeCard from './HomeCard';
import { PaceSummary } from './PaceSummary';
import { Today } from './Today';
import { Progress } from './Progress';
import { QuestionRunner } from './questions/QuestionRunner';
import { questionSlot } from './questions/logic';
import type { KanjiDay } from './kanji';
import { ToastProvider } from '../ui/Toast';
import { checklist, type ProgressRow } from './plan';
import { levelsThrough } from './scope';
import { DEFAULT_DAILY, DEFAULT_GOAL, type Level } from './settings';
import { usePlan } from './usePlan';

vi.mock('../context/AppContext', () => ({ useApp: () => ({ navigate: vi.fn() }) }));
vi.mock('./usePlan', () => ({ usePlan: vi.fn() }));

const day = '2026-12-19';
const today = { reviews: { due: 3 }, words: { introduced: 0 }, grammar: { introduced: 0 } };
const render = () => renderToStaticMarkup(<HomeCard day={day} tree={{} as DeckTreeNode} />);
function targetPlan(level: Level, examDate = DEFAULT_GOAL.examDate, kanji?: KanjiDay, slot?: ReturnType<typeof questionSlot>) {
  const goal = { level, examDate };
  const rows: ProgressRow[] = levelsThrough(level).map(label => ({
    label, course: 'words', started: 50, introduced: 20, remaining: 300,
    counts: { unseen: 300, learning: 10, review: 30, mature: 10, suspended: 0 },
  }));
  const progress = { rows, days: 10 };
  const daily = kanji ? { ...DEFAULT_DAILY, minutes: 30 } : DEFAULT_DAILY;
  return {
    today, day, daily, goal, minutes: 0, progress, attempts: [], questions: undefined,
    practice: undefined, mock: undefined, readiness: undefined, retryPractice: undefined, retryMock: undefined,
    kanjiPending: false, kanjiError: undefined, retryKanji: vi.fn(), questionsPending: false, retryQuestions: vi.fn(),
    ...checklist({ ...today, kanji }, day, goal, daily, 0, progress, slot),
  };
}
const plan = targetPlan('N3');

describe('JLPT home entry', () => {
  it('is absent while loading, without material, or when explicitly hidden', () => {
    const hidden = { ...plan, daily: { ...plan.daily, showHome: false } };
    for (const value of [undefined, null, hidden]) {
      vi.mocked(usePlan).mockReturnValue({ plan: value, error: undefined, retry: vi.fn() });
      expect(render()).toBe('');
    }
  });

  it('shows a single entry with the date, countdown, progress and next activity', () => {
    vi.mocked(usePlan).mockReturnValue({ plan, error: undefined, retry: vi.fn() });
    const html = render();
    expect(html.match(/오늘의 JLPT 시작하기/g)).toHaveLength(1);
    for (const text of ['JLPT N3', 'D-197', '2027-07-04', '오늘 할 일 0 / 2', '다음 · 오늘 복습', '오늘 남은 양']) {
      expect(html).toContain(text);
    }
  });

  it('keeps the plan and checklist usable when kanji and questions are unavailable', () => {
    const failed = { ...plan, kanjiError: 'Kanji unavailable' };
    vi.mocked(usePlan).mockReturnValue({ plan: failed, error: undefined, retry: vi.fn() });
    const home = render();
    expect(home).toContain('오늘 할 일 0 / 2');
    expect(home).toContain('오늘의 JLPT 시작하기');
    const today = renderToStaticMarkup(<Today plan={failed} />);
    const progress = renderToStaticMarkup(<Progress plan={failed} />);
    expect(today.indexOf('Kanji unavailable')).toBeGreaterThan(today.indexOf('오늘 복습'));
    expect(today).toContain('독해·청해');
    expect(progress).toContain('N3까지의 진도');
    const runner = renderToStaticMarkup(<ToastProvider><QuestionRunner plan={failed} hour={4}
      leave={vi.fn()} retry={vi.fn()} celebration={null} /></ToastProvider>);
    for (const markup of [home, today, progress, runner]) {
      expect(markup).toContain('다시 시도');
      expect(markup).not.toContain('문제가 발생했습니다');
    }
  });

  it('joins the kanji budget fragments with and without remaining question time', () => {
    const kanji = {
      stats: { total: 60, started: 0, remaining: 60, missing: 0, recent: 0, bookRemaining: 0,
        basic: 60, basicStarted: 0, allStarted: 0, next: undefined },
      history: { counts: [0, 0, 0, 0, 0, 0, 0], oldest: 0, carried: 0 },
      introduced: 0, related: [], upcoming: 0, reviews: { due: 0 }, query: 'test',
      target: { deckId: 1, label: 'test', newCount: 30, uncapped: 60 },
    };
    for (const slot of [undefined, questionSlot([], day)]) {
      const withKanji = targetPlan('N3', DEFAULT_GOAL.examDate, kanji, slot);
      const html = renderToStaticMarkup(<PaceSummary plan={withKanji}>{null}</PaceSummary>);
      expect(html).toContain(slot ? '잡은 시간에 남은 덱 문제 시간을 더했어요.' : '잡은 시간이에요.');
    }
  });

  it('extends the title, started bar, quota and status with the chosen level and deadline', () => {
    for (const [level, start, total, quota] of [['N3', 150, 1050, 30], ['N2', 200, 1400, 40], ['N1', 250, 1750, 50]] as const) {
      const next = targetPlan(level, '2027-02-15');
      vi.mocked(usePlan).mockReturnValue({ plan: next, error: undefined, retry: vi.fn() });
      const html = render();
      expect(html).toContain('JLPT ' + level);
      expect(html).toContain(`aria-valuenow="${start}" aria-valuemax="${total}"`);
      expect(html).toContain('지연');
      expect(next.words.limit).toBe(quota);
    }
    const later = targetPlan('N1', '2028-02-15');
    expect(later.words.limit).toBe(16);
    expect(later.pace.status).toBe('순조로움');
  });
});
