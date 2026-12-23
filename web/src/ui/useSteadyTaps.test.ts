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

it('names only blocks that changed place or appeared', () => {
  const search = {}, card = {}, list = {}, footer = {};
  const before = new Map([[search, 100], [list, 380], [footer, 880]]);
  // Shorter search results move the footer, not the search field above them.
  expect(shifted(before, new Map([[search, 100], [list, 380], [footer, 500]]))).toEqual([footer]);
  expect(shifted(before, new Map([[search, 100], [list, 380]]))).toEqual([]);
  expect(shifted(before, new Map([[search, 100], [card, 380], [list, 700], [footer, 1200]]))).toEqual([card, list, footer]);
});
