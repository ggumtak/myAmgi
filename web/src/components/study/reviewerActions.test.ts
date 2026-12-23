import { expect, it, vi } from 'vitest';
import { buildKeyIndex, eventToToken, resetToDefaults } from '../../keybindings';
import { aimedAtGrade, reviewerActions } from './reviewerActions';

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

it('omits bury and suspend undo actions only in daily study', async () => {
  const undo = vi.fn(async () => {});
  expect(reviewerActions(true, false, { current: false }, vi.fn()).hideUndo(undo)).toBeUndefined();
  const regular = reviewerActions(false, true, { current: false }, vi.fn());
  await regular.hideUndo(undo)!.onClick();
  expect(undo).toHaveBeenCalledOnce();
  expect(regular.beginHistory(false)).toBe(true);
  const flag = vi.fn(async () => {});
  await regular.edit(flag);
  expect(flag).toHaveBeenCalledOnce();
  regular.end();
});

it('drops a press that lands on the grade buttons as they appear, never a later one or a key', () => {
  expect([-40, 0, 60, 299].map(ms => aimedAtGrade(1000 + ms, 1000))).toEqual([false, false, false, false]);
  expect([300, 400, 5000].map(ms => aimedAtGrade(1000 + ms, 1000))).toEqual([true, true, true]);
  expect(aimedAtGrade(null, 1000)).toBe(true);
});
