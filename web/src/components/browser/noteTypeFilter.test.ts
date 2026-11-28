import { describe, expect, it } from 'vitest';

import { buildFilterNode, parseQueryToFilters } from './FilterBarAndSheet';

describe('note type filter chip', () => {
  it('takes a single exact note: term as the chip value', () => {
    const f = parseQueryToFilters('note:Basic 日');
    expect(f.notetype).toBe('Basic');
    expect(f.freeText).toBe('日');
    expect(buildFilterNode({ ...f, freeText: '' })).toEqual({ note: 'Basic' });
  });

  it('keeps quoted names with spaces', () => {
    expect(parseQueryToFilters('"note:Basic (and reversed card)"').notetype).toBe(
      'Basic (and reversed card)'
    );
  });

  it('leaves wildcard and repeated note: terms as free text', () => {
    expect(parseQueryToFilters('note:Bas*').notetype).toBeUndefined();
    const twice = parseQueryToFilters('note:A note:B');
    expect(twice.notetype).toBeUndefined();
    expect(twice.freeText).toBe('note:A note:B');
  });
});
