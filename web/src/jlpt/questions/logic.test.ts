import { describe, expect, it } from 'vitest';
import { checklist } from '../plan';
import { DEFAULT_DAILY, DEFAULT_GOAL } from '../settings';
import { grade, questionSlot, summarize } from './logic';
import { parseQuestion } from './parser';

const day = '2026-12-19';
const question = parseQuestion(10, {
  JLPT: 'N3', QuestionType: 'usage', PromptJP: 'X1',
  ChoicesHTML: '<ol><li data-choice-id="b">B</li><li data-choice-id="a">A</li></ol>',
  ChoicesRubyHTML: '<ol><li data-choice-id="a">A</li><li class="is-correct" data-choice-id="b">B</li></ol>',
})!;
const right = grade(question, 'b', 'practice', day, 305.6, 101);
const wrong = grade(question, null, 'exam', day, 900, 102);

describe('vocabulary sets', () => {
  it('grades by stable id regardless of order and records explicit unknown separately', () => {
    expect(right).toMatchObject({ choice: 'b', correct: true, unknown: false, ms: 306 });
    expect(wrong).toMatchObject({ choice: null, correct: false, unknown: true });
    expect(grade(question, 'a', 'practice', day, 0, 100)).toMatchObject({ correct: false, unknown: false });
    expect(() => grade(question, 'fake', 'exam', day, 0, 100)).toThrow();
    expect(summarize([right, wrong, right])).toEqual({ percent: 66, correct: 2, count: 3, ms: 1512 });
  });

  it('counts just today’s timed work, keeps reviews first, and leaves collections without questions unchanged', () => {
    const slot = questionSlot([{ ...right, ms: 899100 }, wrong, { ...right, day: '2026-12-18' }], day);
    const partial = questionSlot([right], day);
    expect(slot).toMatchObject({ done: true, count: 2, correct: 1, percent: 50 });
    const plan = (due: number, task?: typeof slot) => checklist({
      reviews: { words: { due, target: due ? { deckId: 1, label: 'N5', mixed: false } : undefined } },
      words: { introduced: 0 }, grammar: { introduced: 0 },
    }, day, DEFAULT_GOAL, DEFAULT_DAILY, 0, { rows: [], days: 0 }, task);
    expect(plan(1, partial)).toMatchObject({ next: '오늘 복습', total: 3, done: 0 });
    expect(plan(0, partial)).toMatchObject({ next: '덱 문제', total: 3, done: 1 });
    expect(plan(0, slot)).toMatchObject({ next: '독해·청해', total: 3, done: 2 });
    const exhausted = questionSlot([right], day, { ids: [10, 11], blocks: [{ ids: [10], level: "N3", type: "usage" }], excluded: new Set([11]) });
    const held = { ids: [10], blocks: [{ ids: [10], level: 'N3' as const, type: 'usage' as const, reserved: true }], excluded: new Set<number>() };
    expect(questionSlot([wrong], day, held).available).toBe(false);
    expect(questionSlot([wrong], '2026-12-22', held).available).toBe(true);
    expect(plan(0, exhausted)).toMatchObject({ next: '독해·청해', total: 2, slot: { count: 1, available: false } });
    expect(plan(0)).toMatchObject({ next: '독해·청해', total: 2, done: 1 });
  });
});
