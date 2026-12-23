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

it('hands a wish to the JLPT page behind the session instead of opening a second one', () => {
  const trace: string[] = [];
  let arrive = () => {};
  const history = { state: null as unknown, replaceState(state: unknown, _: string, hash?: string) { this.state = state; if (hash) trace.push(hash); },
    back() { trace.push('back'); this.state = null; arrive(); } };
  vi.stubGlobal('window', { history, location: { replace(hash: string) { trace.push('replace ' + hash); } },
    addEventListener: (_: string, listener: () => void) => { arrive = listener; } });
  markFromPlan();
  leaveToPlan('#/jlpt?practice=reading');
  leaveToPlan('#/jlpt?practice=reading');
  expect(trace).toEqual(['back', '#/jlpt?practice=reading', 'replace #/jlpt?practice=reading']);
});
