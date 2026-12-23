import { afterEach, expect, it, vi } from 'vitest';
import { leaveToPlan, markFromPlan, replaceEntry, startStep } from './startOnce';

afterEach(() => vi.unstubAllGlobals());

it('starts by itself only while nothing was touched, failed or finished', () => {
  const now = { ready: true, failed: false, work: true, open: false, late: false };
  expect(startStep(now)).toBe('start');
  expect(startStep({ ...now, ready: false })).toBe('wait');
  expect(startStep({ ...now, late: true })).toBe('wait');
  expect(startStep({ ...now, work: false })).toBe('cancel');
  expect(startStep({ ...now, open: true })).toBe('cancel');
  expect(startStep({ ...now, ready: false, open: true })).toBe('cancel');
  expect(startStep({ ...now, ready: false, failed: true })).toBe('cancel');
});

it('ends a session on the JLPT page behind it, or in its own place without one', () => {
  const trace: string[] = [];
  const history = { state: null as unknown, replaceState(state: unknown) { this.state = state; }, back: () => { trace.push('back'); } };
  vi.stubGlobal('window', { history, location: { replace(hash: string) { trace.push(hash); history.state = null; } } });
  leaveToPlan();
  markFromPlan();
  replaceEntry('#/jlpt?start=1');
  leaveToPlan();
  history.state = null;
  replaceEntry('#/study/1');
  leaveToPlan();
  expect(trace).toEqual(['#/jlpt', '#/jlpt?start=1', 'back', '#/study/1', '#/jlpt']);
});
