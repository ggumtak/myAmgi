import { describe, expect, it } from 'vitest';

// A per-card join on the templates table froze the whole app for over a
// minute on a real collection: shared-deck template config blobs are
// megabytes, and every lookup read them while the engine lock was held.
// Template names must come from the small materialized copy (`tpl`) or a
// single name-indexed subquery.
const sources = {
  ...import.meta.glob('./**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }),
  ...import.meta.glob('../anki/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }),
} as Record<string, string>;

describe('JLPT SQL shape', () => {
  it('never joins the templates table per row', () => {
    const files = Object.entries(sources).filter(([name]) => !/\.test\./.test(name));
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter(([, text]) => /join\s+templates\b/i.test(text)).map(([name]) => name)).toEqual([]);
  });
});
