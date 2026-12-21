import { describe, expect, it } from 'vitest';
import { checklist } from '../plan';
import { DEFAULT_DAILY, DEFAULT_GOAL } from '../settings';
import { backAction, grade, leaveMessage, questionSlot, summarize } from './logic';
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

describe('leaving a set', () => {
  const base = { active: true, total: 5, saved: 0, exam: false };
  it('asks before leaving an unfinished set only after a submission or in exam mode', () => {
    expect(backAction(base)).toBe('pass');
    expect(backAction({ ...base, saved: 1 })).toBe('ask');
    expect(backAction({ ...base, saved: 4 })).toBe('ask');
    expect(backAction({ ...base, saved: 5 })).toBe('pass');
    expect(backAction({ ...base, exam: true })).toBe('ask');
    expect(backAction({ ...base, exam: true, saved: 5 })).toBe('pass');
    expect(backAction({ ...base, saved: 1, active: false })).toBe('pass');
    expect(backAction({ ...base, exam: true, active: false })).toBe('pass');
  });

  it('states the saved and remaining counts, or that nothing was submitted', () => {
    expect(leaveMessage(3, 7)).toBe('지금까지 제출한 3문제의 답은 이미 저장됐어요. 지금 나가면 남은 7문제는 이어서 풀 수 없어요.');
    expect(leaveMessage(0, 10)).toBe('아직 제출한 답이 없어요. 지금 나가면 이 실전 세트가 끝나요.');
  });
});
