import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { planDuringRefresh, usePlan } from './usePlan';

const app = vi.hoisted(() => ({ prefs: {}, prefsHydrated: false as boolean | undefined, retryPrefs: vi.fn() }));
vi.mock('../context/AppContext', () => ({ useApp: () => app }));

it('keeps an active plan only across a compatible refresh and never hides an error behind an empty result', () => {
  const prior = { key: '1/0/2026-12-20', id: '1700/2026-12-20/123/N2/2027-07-04/45/6', data: {} };
  const key = '1/1/2026-12-20';
  const failed = { key, error: 'unavailable' };
  expect(planDuringRefresh(key, undefined, prior)).toBe(prior);
  expect(planDuringRefresh(key, failed, prior)).toBe(prior);
  expect(planDuringRefresh(key, failed, { ...prior, data: null })).toBe(failed);
  expect(planDuringRefresh('2/1/2026-12-20', failed, prior)).toBe(failed);
  expect(planDuringRefresh('1/1/2026-12-21', undefined, prior)).toBeUndefined();
  for (const id of [prior.id.replace('1700', '1800'), prior.id.replace('N2', 'N1'),
    prior.id.replace('123', '124'), prior.id.replace('07-04', '12-05')]) {
    const next = { ...failed, id };
    expect(planDuringRefresh(key, next, prior)).toBe(next);
  }
  const same = { ...failed, id: prior.id.replace('/45/6', '/46/7') };
  expect(planDuringRefresh('2/1/2026-12-20', same, prior)).toBe(prior);
  const empty = { key, data: null };
  expect(planDuringRefresh(key, empty, prior)).toBe(empty);
});

function readPlan() {
  let value!: ReturnType<typeof usePlan>;
  function View() {
    value = usePlan('2026-12-20');
    return null;
  }
  renderToStaticMarkup(<View />);
  return value;
}

it('offers a settings read on failed hydration instead of planning with a possibly lower default', () => {
  app.prefsHydrated = undefined;
  expect(readPlan().error).toBeUndefined();
  app.prefsHydrated = false;
  const result = readPlan();
  expect(result.plan).toBeUndefined();
  expect(result.error).toBeTruthy();
  result.retry();
  expect(app.retryPrefs).toHaveBeenCalledOnce();
});
