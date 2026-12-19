import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { grammarFixture } from '../../__tests__/grammarFixture';
import { completeBlock } from './catalog';
import { grade } from './logic';
import { basicContent, parseGrammar } from './parser';
import { accuracy, focusTypes, grammarIndex, ordered, reserve, type Block } from './selection';
import { questionTypes, type Attempt, type QuestionType } from './types';

const day = '2026-12-19';
const attempt = (noteId: number, correct = false, at = noteId, type: QuestionType = 'usage'): Attempt => ({
  noteId, at, day: '2026-12-16', level: 'N3', ms: 1, correct, choice: 'choice-1', unknown: false, mode: 'practice', type,
});
const block = (n: number, type: QuestionType = 'usage'): Block => ({ ids: [n], type, level: 'N3' });

describe('grammar questions', () => {
  it('pairs choice explanations, discards active markup and rejects ambiguous keys', () => {
    const fields = grammarFixture('form');
    const parse = (back: string) => parseGrammar(1, 'N3', 'grammar_form', { ...fields, BackHTML: back });
    const q = parse(fields.BackHTML)!;
    expect(q.correctId).toBe('choice-1');
    expect(html(q.choices[2].explanation)).toContain('3');
    expect(html(q.prompt)).not.toContain('TEST');
    expect(html(basicContent('<section><mark onclick="BAD">OK</mark><script>BAD</script></section>'))).not.toContain('BAD');
    expect(parse(fields.BackHTML.replace('is-correct', ''))).toBeNull();
    expect(parse(fields.BackHTML.replace('_jc7', '_jc7 is-correct'))).toBeNull();
    expect(parse(fields.BackHTML.replace('choice-0', 'choice-1'))).toBeNull();
  });
  it('uses only the starred slot for the grade, ignoring the instruction star', () => {
    const fields = grammarFixture('arrangement');
    const q = parseGrammar(2, 'N3', 'sentence_arrangement', fields)!;
    expect(q.star).toBe(2);
    expect(q.order).toHaveLength(4);
    expect(grade(q, 'segment-3', 'practice', day, 2, 1).correct).toBe(true);
    expect(grade(q, 'segment-0', 'practice', day, 2, 1).correct).toBe(false);
    for (const patch of [
      { FrontHTML: fields.FrontHTML.replace('_je"></span>', '_je">★</span>') },
      { BackHTML: fields.BackHTML.replace('segment-0', 'segment-1') },
    ]) expect(parseGrammar(2, 'N3', 'sentence_arrangement', { ...fields, ...patch })).toBeNull();
  });
  it.each([4, 5])('requires every blank once for a passage of %i', size => {
    const rows = Array.from({ length: size }, (_, i) => ({
      id: i + 1, fields: grammarFixture('passage', i + 1, size), tags: '',
    }));
    const { blocks } = grammarIndex(rows);
    expect(blocks).toHaveLength(1);
    const b = blocks[0];
    const items = rows.map(r => parseGrammar(r.id, 'N3', b.type, r.fields, b.passage));
    expect(completeBlock(b, items.reverse()).map(q => q.blank)).toEqual(b.ids);
    expect(completeBlock(b, [items[1], ...items.slice(1)])).toEqual([]);
    expect(completeBlock({ ...b, ids: b.ids.slice(1) }, items.slice(1))).toEqual([]);
    expect(completeBlock(b, [null, ...items.slice(1)])).toEqual([]);
    expect(parseGrammar(2, 'N3', b.type, { ...rows[0].fields,
      FrontHTML: rows[0].fields.FrontHTML.replace('is-active', '') }, b.passage)).toBeNull();
  });
  it('uses tags or flags, rejects conflicts and resolves one basic suffix', () => {
    const fields = { ...grammarFixture('form'), IsGrammarForm: '' };
    const { blocks, basics } = grammarIndex([
      { id: 1, fields, tags: ' grammar::grammar_form ' },
      { id: 2, fields: { ...fields, IsBasic: '1', UnitID: 'basic-gr-n3-test1' }, tags: '' },
      { id: 3, fields: { ...fields, IsBasic: '1' }, tags: 'grammar::grammar_form' },
    ]);
    expect(blocks).toHaveLength(1);
    expect(basics.get(1)).toBe(2);
  });
});

describe('practice pools', () => {
  it('counts only the first answer per note and day and last 20 per type', () => {
    const rows = Array.from({ length: 21 }, (_, i) => attempt(i + 1, i >= 6));
    const stats = accuracy([attempt(2, true, 22), ...rows], ['N3']);
    expect(stats).toHaveLength(9);
    expect(stats.find(r => r.type === 'usage')).toMatchObject({ count: 20, weak: false, percent: 75 });
    expect(focusTypes(rows.slice(0, 4), ['N3'])).toEqual([]);
    expect(focusTypes(rows.slice(0, 5), ['N3'])).toEqual(['usage']);
    expect(focusTypes([...rows, attempt(22), attempt(23), attempt(24), attempt(25), attempt(26), attempt(27)], ['N3'])).toContain('usage');
  });
  it('uses five focus items, three others and two delayed misses, then retires corrected items', () => {
    const blocks = Array.from({ length: 24 }, (_, i) => block(i + 1, i < 14 ? 'usage' : 'grammar_form'));
    const attempts = [1, 2, 3, 4, 5].map(i => attempt(i));
    const chosen = ordered(blocks, attempts, 'daily', day).slice(0, 10);
    expect(chosen.slice(0, 5).every(b => b.type === 'usage')).toBe(true);
    expect(chosen.slice(5, 8).every(b => b.type === 'grammar_form')).toBe(true);
    expect(chosen.slice(8).map(b => b.ids[0])).toEqual([1, 2]);
    expect(ordered(blocks, attempts, 'daily', '2026-12-18').every(b => b.ids[0] > 5)).toBe(true);
    expect(ordered(blocks, [attempt(1, true, 10), ...attempts], 'retry', day).map(b => b.ids[0])).toEqual([2, 3, 4, 5]);
  });
  it('spreads cold starts and falls back from missing types and levels', () => {
    const blocks = questionTypes.map((t, i) => block(i + 1, t));
    expect(new Set(ordered(blocks, [], 'daily', day).map(b => b.type)).size).toBe(9);
    expect(ordered([block(1), { ...block(2), level: 'N5' }], [], 'daily', day)[0].ids).toEqual([2]);
    expect(ordered([block(1)], [], 'daily', day)).toHaveLength(1);
  });
  it('keeps a partially attempted passage intact and limits the explicit retry to ten questions', () => {
    const passage = { ...block(1, 'passage_blank'), ids: [1, 2, 3, 4, 5], passage: 'p' };
    const blocks = [passage, ...Array.from({ length: 9 }, (_, i) => block(i + 6))];
    const misses = blocks.map(b => attempt(b.ids[0], false, b.ids[0], b.type));
    expect(ordered(blocks, misses, 'retry', day).flatMap(b => b.ids)).toHaveLength(10);
    expect(ordered(blocks, misses, 'daily', '2026-12-18')).toEqual([]);
    expect(ordered(blocks, misses, 'daily', day)).toEqual([passage]);
    expect(ordered([{ ...passage, ids: [1, 2, 3] }], [], 'exam', day)).toEqual([]);
  });
  it('reserves one fifth consistently and unlocks it after the open pool runs out', () => {
    const make = () => Array.from({ length: 20 }, (_, i) => block(i + 1));
    const pool = reserve(make());
    const held = pool.filter(b => b.reserved);
    expect(held).toHaveLength(4);
    const miss = attempt(held[0].ids[0]);
    expect(ordered(pool, [miss], 'retry', day)).toEqual([held[0]]);
    expect(ordered(pool, [], 'custom', day)).toHaveLength(16);
    expect(ordered(pool, [], 'exam', day)).toHaveLength(20);
    expect(reserve(make().reverse()).reverse()).toEqual(pool);
    expect(ordered(pool, [], 'daily', day)).toHaveLength(16);
    const covered = pool.filter(b => !b.reserved).map(b => attempt(b.ids[0], true));
    expect(ordered(pool, covered, 'daily', day)).toHaveLength(4);
  });
});
