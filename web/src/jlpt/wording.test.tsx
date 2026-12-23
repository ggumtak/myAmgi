import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { paceLabel } from './PaceSummary';
import { forecast } from './plan';
import { ReadinessWait } from './Readiness';
import { QuestionAccuracy } from './questions/QuestionAccuracy';
import type { Attempt } from './questions/types';
import type { Plan } from './usePlan';

vi.mock('../context/AppContext', () => ({ useApp: () => ({ prefs: {}, navigate: vi.fn() }) }));

const day = '2026-12-20';

it('says how many days are left until the pace shows', () => {
  expect(paceLabel(forecast([], day, 30, 0, 0))).toBe('속도 계산 중 · 7일 후');
  expect(paceLabel(forecast([], day, 30, 6, 6))).toBe('속도 계산 중 · 1일 후');
  expect(forecast([], day, 30, 7, 7).status).not.toBe('측정 중');
  expect(paceLabel(forecast([], day, 30, 7, 7))).toBe('속도 알 수 없음');
});

it('keeps the same rows on the statistics card while it loads and when it failed', () => {
  const rows = (html: string) => html.match(/class="jlpt-line"/g)?.length;
  const loading = renderToStaticMarkup(<ReadinessWait level="N2" />);
  const failed = renderToStaticMarkup(<ReadinessWait level="N2" retry={vi.fn()} />);
  expect(rows(loading)).toBe(4);
  expect(rows(failed)).toBe(4);
  expect(loading).toMatch(/disabled="">준비 현황 불러오는 중</);
  expect(failed).toContain('다시 시도');
});

it('lists a question type once it has enough answers and gathers the rest in one place', () => {
  const attempts = Array.from({ length: 5 }, (_, i) => ({ noteId: i + 1, day, at: i + 1, level: 'N2', type: 'usage', correct: i > 0, ms: 1, mode: 'practice' })) as unknown as Attempt[];
  const show = (rows: Attempt[]) => renderToStaticMarkup(<QuestionAccuracy plan={{ attempts: rows, goal: { level: 'N2' } } as unknown as Plan} />);
  expect(show([]).match(/class="jlpt-line"/g)).toBeNull();
  expect(show([])).toContain('아직 풀이가 적은 유형 9개');
  const some = show(attempts);
  expect(some.match(/class="jlpt-line"/g)).toHaveLength(1);
  expect(some).toContain('80%');
  expect(some).toContain('아직 풀이가 적은 유형 8개');
});
