import { expect, it } from 'vitest';
import { SETTLE_MS, shifted, steadyTap } from './useSteadyTaps';

it('drops a tap aimed before its control moved there and keeps the rest', () => {
  const button = {}, row = {};
  const press = { at: 1000, on: button };
  expect(steadyTap(press, button, -Infinity)).toBe(true);
  expect(steadyTap(press, button, 1000 - SETTLE_MS)).toBe(true);
  expect(steadyTap(press, button, 900)).toBe(false);
  // The same control followed the finger, or another one slid under it.
  expect(steadyTap(press, button, 1050)).toBe(true);
  expect(steadyTap(press, row, -Infinity)).toBe(false);
  expect(steadyTap({ at: 1000, on: null }, row, -Infinity)).toBe(false);
  expect(steadyTap(press, null, 1050)).toBe(true);
});

it('names only controls that changed place or appeared', () => {
  const search = {}, card = {}, row = {}, footer = {};
  const before = new Map([[search, 100], [row, 380], [footer, 880]]);
  expect(shifted(before, new Map([[search, 100], [row, 380], [footer, 500]]))).toEqual([footer]);
  expect(shifted(before, new Map([[search, 100], [row, 380]]))).toEqual([]);
  expect(shifted(before, new Map([[search, 100], [card, 380], [row, 700]]))).toEqual([card, row]);
});
