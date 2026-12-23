import { expect, it } from 'vitest';
import { SETTLE_MS, shifted, steadyTap } from './useSteadyTaps';

it('counts a tap only on the settled control it began on', () => {
  const button = {}, row = {};
  const press = { at: 1000, on: button, moved: -Infinity };
  expect(steadyTap(press, button)).toBe(true);
  expect(steadyTap({ ...press, moved: 1000 - SETTLE_MS }, button)).toBe(true);
  expect(steadyTap({ ...press, moved: 900 }, button)).toBe(false);
  expect(steadyTap(press, row)).toBe(false);
  expect(steadyTap({ ...press, on: null }, row)).toBe(false);
  expect(steadyTap({ ...press, moved: 900 }, null)).toBe(true);
});

it('names only controls that changed place or appeared', () => {
  const search = {}, card = {}, row = {}, footer = {};
  const before = new Map([[search, 100], [row, 380], [footer, 880]]);
  expect(shifted(before, new Map([[search, 101], [row, 380], [footer, 500]]))).toEqual([footer]);
  expect(shifted(before, new Map([[search, 100], [row, 380]]))).toEqual([]);
  expect(shifted(before, new Map([[search, 100], [card, 380], [row, 700]]))).toEqual([card, row]);
});
