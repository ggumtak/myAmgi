import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { DeckTreeNode } from '../anki/decks';
import HomeCard from './HomeCard';
import { checklist, type ProgressRow } from './plan';
import { levelsThrough } from './scope';
import { DEFAULT_DAILY, DEFAULT_GOAL, type Level } from './settings';
import { usePlan } from './usePlan';

vi.mock('../context/AppContext', () => ({ useApp: () => ({ navigate: vi.fn() }) }));
vi.mock('./usePlan', () => ({ usePlan: vi.fn() }));

const day = '2026-12-19';
const today = { reviews: { due: 3 }, words: { introduced: 0 }, grammar: { introduced: 0 } };
const render = () => renderToStaticMarkup(<HomeCard day={day} tree={{} as DeckTreeNode} />);
function targetPlan(level: Level, examDate = DEFAULT_GOAL.examDate) {
  const goal = { level, examDate };
  const rows: ProgressRow[] = levelsThrough(level).map(label => ({
    label, course: 'words', started: 50, introduced: 20, remaining: 300,
    counts: { unseen: 300, learning: 10, review: 30, mature: 10, suspended: 0 },
  }));
  const progress = { rows, days: 10 };
  return {
    today, day, daily: DEFAULT_DAILY, goal, minutes: 0, progress, attempts: [], questions: null,
    kanjiPending: false, kanjiError: undefined,
    ...checklist(today, day, goal, DEFAULT_DAILY, 0, progress),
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
    for (const text of ['JLPT N3', 'D-197', '2027-07-04', '오늘 할 일 0 / 2', '다음 · 밀린 복습', '오늘 남은 양']) {
      expect(html).toContain(text);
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
