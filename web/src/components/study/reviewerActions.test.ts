import { expect, it, vi } from 'vitest';
import { buildKeyIndex, eventToToken, resetToDefaults } from '../../keybindings';
import { BOUNCE_MS, ownPress, reviewerActions } from './reviewerActions';

it('keeps the entry load alive on U, Ctrl+Z and redo shortcuts', () => {
  const index = buildKeyIndex(resetToDefaults());
  const busy = { current: false };
  const start = vi.fn();
  const actions = reviewerActions(true, true, busy, start);
  for (const ev of [{ key: 'u' }, { key: 'z', ctrl: true }, { key: 'y', ctrl: true }]) {
    expect(index.get(eventToToken(ev)!)).toBe(ev.key === 'y' ? 'redo' : 'undo');
    expect(actions.beginHistory(false)).toBe(false);
    expect(actions.beginHistory(true)).toBe(false);
  }
  expect(start).not.toHaveBeenCalled();
  const ready = reviewerActions(true, false, busy, start);
  expect(ready.beginHistory(false)).toBe(false);
  expect(ready.beginHistory(true)).toBe(true);
  ready.end();
});

it('locks out flag and mark until grade status is captured and excludes grades during edits', async () => {
  const actions = reviewerActions(true, false, { current: false }, vi.fn());
  const flag = vi.fn(async () => {});
  const mark = vi.fn(async () => {});
  expect(actions.begin()).toBe(true);
  await Promise.all([actions.edit(flag), actions.edit(mark)]);
  expect(flag).not.toHaveBeenCalled();
  expect(mark).not.toHaveBeenCalled();
  actions.end();
  const editing = actions.edit(mark);
  expect(actions.begin()).toBe(false);
  expect(actions.beginHistory(true)).toBe(false);
  await editing;
  expect(mark).toHaveBeenCalledOnce();
  await expect(actions.edit(async () => { throw Error('write'); })).rejects.toThrow('write');
  expect(actions.begin()).toBe(true);
  actions.end();
});

it('leaves history and edits to Anki in regular study', async () => {
  const regular = reviewerActions(false, true, { current: false }, vi.fn());
  expect(regular.beginHistory(false)).toBe(true);
  const flag = vi.fn(async () => {});
  await regular.edit(flag);
  expect(flag).toHaveBeenCalledOnce();
  regular.end();
});

it('counts every press of its own on the grades, and never the touch that opened the answer', () => {
  const show = {} as Element, grades = {} as Element;
  const press = (on: Element | null, gap: number, sinceAuto = Infinity) => ownPress({ on, gap, sinceAuto }, grades);
  expect([BOUNCE_MS, 40, 300, Infinity].every(gap => press(grades, gap))).toBe(true);
  // One touch the screen reported twice.
  expect([0, 8, BOUNCE_MS - 1].some(gap => press(grades, gap))).toBe(false);
  // The finger was already down on 정답 보기, or beside the grades.
  expect(press(show, 5000)).toBe(false);
  expect(press(null, 5000)).toBe(false);
  // The answer opened by itself just before the finger came down.
  expect([0, 299].some(ms => press(grades, 5000, ms))).toBe(false);
  expect(press(grades, 5000, 300)).toBe(true);
  expect(ownPress(null, grades)).toBe(true);
});
