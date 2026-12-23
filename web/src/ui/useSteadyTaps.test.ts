import { expect, it } from 'vitest';
import { SETTLE_MS, shifted, steadyTap } from './useSteadyTaps';

it('drops a tap aimed before the screen moved and keeps the rest', () => {
  const button = {}, row = {};
  const press = { at: 1000, on: button };
  expect(steadyTap(press, button, 1000 - SETTLE_MS)).toBe(true);
  expect(steadyTap(press, button, 900)).toBe(false);
  // The home moved between finger down and up: only the same control still counts.
  expect(steadyTap(press, button, 1050)).toBe(true);
  expect(steadyTap(press, row, 1050)).toBe(false);
});

it('counts only blocks that changed place', () => {
  const card = {}, list = {}, footer = {};
  const before = new Map([[card, 400], [list, 700], [footer, 1200]]);
  expect(shifted(before, new Map([[card, 400], [list, 700]]))).toBe(false);
  expect(shifted(new Map([[card, 400]]), before)).toBe(false);
  expect(shifted(before, new Map([[list, 380], [footer, 880]]))).toBe(true);
});
