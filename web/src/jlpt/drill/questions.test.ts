import { expect, it, vi } from 'vitest';
import { buildRound, formOrder, question, studiedVerb, type DrillRow, type StudiedVerb } from './questions';
import { forms } from './verbs';

const cells = (four: string[]) => ['ます', 'ない', 'て', 'た'].map((label, i) => `<span>${label}형</span><span lang="ja">${four[i]}</span>`).join('');
function verb(id: number, Word: string, Reading: string, Meaning: string, PartOfSpeech: string, ...four: string[]) {
  return studiedVerb(String(id), { Word, Reading, Meaning, PartOfSpeech, ConjugationDetails: cells(four) });
}
const drink = verb(1, '飲む', 'のむ', '마시다', '5단동사 · 타동사', '飲みます', '飲まない', '飲んで', '飲んだ')!;
const many = Array.from({ length: 30 }, (_, i): StudiedVerb => ({ ...drink, id: String(i + 1) }));
const row = (at: number, form: number, correct: boolean, id = '1'): DrillRow => ({ at, day: '2026-12-24', form, id, correct });

it('leaves out what cannot be asked', () => {
  expect(drink.forms).toEqual([...forms]);
  // Rain is not asked to fall.
  const rain = verb(2, '降る', 'ふる', '(비나 눈 등이) 내리다', '5단동사 · 자동사', '降ります', '降らない', '降って', '降った')!;
  expect(rain.forms).toEqual(['masu', 'masen', 'mashita', 'nai', 'ta', 'te', 'nakatta', 'ba'].sort((a, b) => rain.forms.indexOf(a as never) - rain.forms.indexOf(b as never)));
  const sit = verb(3, '座る', 'すわる', '앉다', '5단동사 · 자동사', '座ります', '座らない', '座って', '座った')!;
  expect(sit.forms).toContain('tai');
  expect(sit.forms).not.toContain('teIru');
  expect(verb(4, '見られる', 'みられる', '볼 수 있다', '1단동사 · 표현', '見られます', '見られない', '見られて', '見られた')).toBeUndefined();
  expect(verb(5, '勉強', 'べんきょう', '공부', '명사 · サ변동사', '', '', '', '')).toBeUndefined();
});

it('has one right choice among four different ones', () => {
  for (const form of drink.forms) {
    const q = question(drink, form);
    expect(new Set(q.choices).size).toBe(4);
    expect(q.choices.filter(c => c === q.right)).toHaveLength(1);
  }
  expect(question(drink, 'ta')).toMatchObject({ right: '飲んだ', rightReading: 'のんだ', cue: '마셨어', polite: false });
});

it('starts with the basic forms, then brings back what was missed', () => {
  expect(formOrder([]).slice(0, 3).map(f => f.form)).toEqual(['masu', 'masen', 'mashita']);
  const log = [row(1, 0, true), row(2, 3, false, '7'), row(3, 4, false), row(4, 4, true)];
  const order = formOrder(log);
  expect(order[0]).toEqual({ form: 'tai', missed: '7' });
  expect(order[1]).toEqual({ form: 'masen' });
  // Answered right last time, but half wrong, so before the one that never failed.
  expect(order.slice(-2).map(f => f.form)).toEqual(['nai', 'masu']);
});

it('never asks a verb twice in a round and fills it when few forms fit', () => {
  const round = buildRound(many, []);
  expect(round).toHaveLength(10);
  expect(new Set(round.map(q => q.id)).size).toBe(10);
  expect(new Set(round.map(q => q.form)).size).toBe(10);
  expect(buildRound(many, [], 4)).toHaveLength(4);
  const only = many.map(v => ({ ...v, forms: ['masu' as const] }));
  expect(buildRound(only, [])).toHaveLength(3);
  vi.spyOn(Math, 'random').mockReturnValue(0);
  expect(buildRound(many, [row(1, 3, false, '7')]).find(q => q.form === 3)?.id).toBe('7');
  vi.restoreAllMocks();
});
