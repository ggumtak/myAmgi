import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { usePlan } from './usePlan';

const app = vi.hoisted(() => ({ prefs: {}, prefsHydrated: false as boolean | undefined, retryPrefs: vi.fn() }));
vi.mock('../context/AppContext', () => ({ useApp: () => app }));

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
