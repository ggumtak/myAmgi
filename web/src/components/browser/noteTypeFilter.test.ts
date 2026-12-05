import { describe, expect, it } from 'vitest';

import {
  appendTagToken,
  buildNoteSearchTerm,
  exceededLongPressSlop,
  formatShortDeckLabel,
} from './browserLogic';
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

  it('builds exact note: terms from sidebar names that round-trip to the chip', () => {
    const names = [
      'Basic',
      'Basic (and reversed card)',
      '일본어 단어장',
      'JLPT_N3*Custom',
      'Quote "Test" \\ Slash',
    ];
    for (const name of names) {
      const term = buildNoteSearchTerm(name);
      expect(term.startsWith('mid:')).toBe(false);
      const parsed = parseQueryToFilters(term);
      expect(parsed.notetype).toBe(name);
      expect(parsed.freeText).toBe('');
    }
  });
});

describe('browserLogic helpers', () => {
  it('applies a 10px movement slop threshold for mobile long-press', () => {
    expect(exceededLongPressSlop(100, 100, 100, 100)).toBe(false);
    expect(exceededLongPressSlop(100, 100, 110, 100)).toBe(false);
    expect(exceededLongPressSlop(100, 100, 107, 107)).toBe(false); // 7^2 + 7^2 = 98 <= 100
    expect(exceededLongPressSlop(100, 100, 111, 100)).toBe(true);
    expect(exceededLongPressSlop(100, 100, 108, 108)).toBe(true); // 8^2 + 8^2 = 128 > 100
  });

  it('appends batch tag chips without duplicating existing tags', () => {
    expect(appendTagToken('', 'jlpt')).toBe('jlpt');
    expect(appendTagToken('jlpt', 'vocab')).toBe('jlpt vocab');
    expect(appendTagToken('jlpt vocab', 'jlpt')).toBe('jlpt vocab');
    expect(appendTagToken('  jlpt   vocab  ', '  vocab ')).toBe('jlpt vocab');
    expect(appendTagToken('jlpt', '   ')).toBe('jlpt');
  });

  it('formats concise mobile deck labels keeping leaf and parent', () => {
    expect(formatShortDeckLabel('')).toBe('');
    expect(formatShortDeckLabel('영어')).toBe('영어');
    expect(formatShortDeckLabel('일본어::JLPT')).toBe('일본어 › JLPT');
    expect(formatShortDeckLabel('언어::일본어::JLPT::N2')).toBe('JLPT › N2');
  });
});
