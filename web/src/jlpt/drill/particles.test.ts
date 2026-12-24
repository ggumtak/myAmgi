import { expect, it } from 'vitest';
import { particleReason } from '../../copy/drill';
import { blanks, particleName, particleOf, reasons, sentences, type Sentence } from './particles';
import { buildRound, firstUse, particleQuestions, pickParticles, type DrillRow, type ParticleQuestion } from './questions';

/** [字|じ] is a piece with a reading, {に} a particle that is read alone. */
function example(text: string, meaning = '뜻') {
  const pieces = [...text.matchAll(/\[([^|\]]+)\|([^\]]+)\]|\{(.)\}|([^[{]+)/g)];
  const plain = pieces.map(([, base, ruby, alone, rest]) => base ? `<ruby><rb>${base}</rb><rt>${ruby}</rt></ruby>` : alone ?? rest).join('');
  const pitch = pieces.map(([, base, ruby, alone, rest]) =>
    `<span class="_jbh" j0="[&quot;${ruby ?? alone ?? 'x'}&quot;]" j1="x">${base ? `<ruby>${base}<rt>${ruby}</rt></ruby>` : alone ?? rest}</span>`).join('');
  return `<section class="audio-scope"><div class="_j4g">${plain}</div><div class="_jba">${pitch}</div><div class="_j4h">${meaning}</div><audio src="s.mp3"></audio></section>`;
}
const asked = (text: string) => blanks(sentences(example(text))[0]).map(b => b.right + ' ' + b.why + ' ' + b.wrong.join(''));

it('reads the sentence, the readings and where a particle stands alone', () => {
  const [s] = sentences(example('[電車|でんしゃ]{に}[乗|の]る。', '전철을 타다. &#x27;응&#x27;')) as [Sentence];
  expect(s).toMatchObject({ meaning: '전철을 타다. \'응\'', audio: 's.mp3' });
  expect([...s.alone]).toEqual([2]);
  expect(sentences('<div class="audio-scope"><div class="_j4g">x</div></div>')).toEqual([]);
});

it('asks only where one particle fits', () => {
  expect(asked('[電車|でんしゃ]{に}[乗|の]る。')).toEqual(['に 乗る をでが']);
  // Another verb, another meaning, or two particles that fit.
  for (const text of ['[電車|でんしゃ]{に}[乗|の]り[換|か]える。', '[十分|じゅうぶん]{に}[食|た]べた。', '[足音|あしおと]{に}[気|き]づく。', '[水|みず]{を}[飲|の]みたい。',
    '[山|やま]{に}[登|のぼ]る。', '[仕事|しごと]{を}[終|お]わる。', '[質問|しつもん]{に}[答|こた]える。', '[試験|しけん]{に}[合格|ごうかく]する。', '[勉強|べんきょう]{に}なる。'])
    expect(asked(text), text).toEqual([]);
  // の with に or で reads as のに and ので.
  expect(asked('[話|はな]すの{が}[好|す]きです。')).toEqual(['が 好き をと']);
  expect(asked('[東京|とうきょう]{に}[住|す]んでいる。')).toEqual(['に 住む をが']);
});

it('explains and names every use, under a number that never changes', () => {
  expect(reasons.slice(0, 5)).toEqual(['乗る', '住む', '会う', '入る', '入れる']);
  expect(reasons.length + firstUse).toBeLessThan(256);
  for (const use of reasons) {
    expect(particleReason[use], use).toContain(particleOf[use]);
    expect(particleName(use), use).toContain(particleOf[use]);
  }
});

const pool = (n: number): ParticleQuestion[] => Array.from({ length: n }, (_, i) => ({ ...particleQuestions(String(i + 1), example('[電車|でんしゃ]{に}[乗|の]る。'))[0], form: firstUse + i }));
const row = (at: number, form: number, correct: boolean, id = '1'): DrillRow => ({ at, day: '2026-12-24', form: firstUse + form, id, correct });

it('cuts the particle out and offers it among those that do not fit', () => {
  const [q] = pool(1);
  expect(q.before).toEqual([{ text: '電車', ruby: 'でんしゃ' }]);
  expect(q.after.map(p => p.text).join('')).toBe('乗る。');
  expect(q).toMatchObject({ right: 'に', choices: ['を', 'に', 'が', 'で'], audio: 's.mp3' });
});

it('brings back a missed use first and leaves out words answered lately', () => {
  const picked = pickParticles(pool(6), [row(1, 0, true, '1'), row(2, 4, false, '5'), row(3, 5, true, '99')], 5);
  expect(picked.map(q => q.id)[0]).toBe('5');
  expect(picked.map(q => q.id).slice(1, 4).sort()).toEqual(['2', '3', '4']);
  expect(picked.at(-1)?.id).toBe('6');
  expect(picked).toHaveLength(5);
  expect(buildRound([], [], 10, pool(8))).toHaveLength(4);
});
