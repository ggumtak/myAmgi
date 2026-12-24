import { expect, it } from 'vitest';
import { cue, plainMeaning } from './korean';
import { agrees, conjugate, disguised, forms, verbClass, why, wrongForms, type Form, type Verb } from './verbs';

const v = (word: string, reading: string, cls: Verb['cls']): Verb => ({ word, reading, cls });
const drink = v('飲む', 'のむ', 'godan');
const eat = v('食べる', 'たべる', 'ichidan');
const home = v('帰る', 'かえる', 'godan');
const go = v('行く', 'いく', 'godan');
const come = v('来る', 'くる', 'kuru');
const does = v('する', 'する', 'suru');
const is = v('ある', 'ある', 'godan');

// Written by hand, not taken from the rules.
const table: [Verb, Partial<Record<Form, string>>][] = [
  [drink, { masu: '飲みます', masen: '飲みません', tai: '飲みたい', nai: '飲まない', nakatta: '飲まなかった', ta: '飲んだ', te: '飲んで',
    teIru: '飲んでいる', volitional: '飲もう', potential: '飲める', ba: '飲めば', causative: '飲ませる', atoDe: '飲んだ後で', maeNi: '飲む前に',
    nakereba: '飲まなければならない', kotoGaAru: '飲んだことがある', teWaIkenai: '飲んではいけない', tsumori: '飲むつもりだ' }],
  [eat, { masu: '食べます', nai: '食べない', te: '食べて', ta: '食べた', volitional: '食べよう', potential: '食べられる', ba: '食べれば', causative: '食べさせる' }],
  [home, { tai: '帰りたい', nai: '帰らない', te: '帰って', potential: '帰れる', volitional: '帰ろう' }],
  [go, { te: '行って', ta: '行った', nai: '行かない', tai: '行きたい' }],
  [come, { masu: 'きます', nai: 'こない', te: 'きて', volitional: 'こよう', potential: 'こられる', ba: 'くれば', causative: 'こさせる', maeNi: 'くる前に' }],
  [does, { masu: 'します', nai: 'しない', te: 'して', volitional: 'しよう', potential: 'できる', ba: 'すれば', causative: 'させる' }],
  [is, { masu: 'あります', nai: 'ない', nakatta: 'なかった', te: 'あって', ta: 'あった' }],
  [v('買う', 'かう', 'godan'), { nai: '買わない', te: '買って', causative: '買わせる' }],
  [v('待つ', 'まつ', 'godan'), { masu: '待ちます', te: '待って', volitional: '待とう' }],
  [v('書く', 'かく', 'godan'), { te: '書いて', ta: '書いた' }],
  [v('泳ぐ', 'およぐ', 'godan'), { te: '泳いで', ta: '泳いだ' }],
  [v('話す', 'はなす', 'godan'), { te: '話して', nai: '話さない' }],
  [v('死ぬ', 'しぬ', 'godan'), { te: '死んで', nai: '死なない' }],
  [v('遊ぶ', 'あそぶ', 'godan'), { te: '遊んで', nai: '遊ばない' }],
];

it.each(table)('forms of $word', (verb, expected) => {
  for (const [form, text] of Object.entries(expected)) expect(conjugate(verb, form as Form)).toBe(text);
});

it('never offers the right form or an accepted variant as a wrong one', () => {
  const accepted = ['食べれる', '帰んない', '飲まれる', '帰られる', '買うて', 'これる', '出来る', '飲んで後で'];
  for (const [verb] of table) for (const form of forms) {
    const wrong = wrongForms(verb, form);
    expect(wrong.length).toBeGreaterThanOrEqual(3);
    expect(wrong).not.toContain(conjugate(verb, form));
    for (const text of accepted) expect(wrong).not.toContain(text);
  }
});

it('leaves out a slip that is a form of another verb', () => {
  const never: [Verb, Form, string][] = [[v('開ける', 'あける', 'ichidan'), 'ba', '開けば'], [v('歩く', 'あるく', 'godan'), 'te', '歩んで'],
    [v('降る', 'ふる', 'godan'), 'nai', '降りない'], [v('話す', 'はなす', 'godan'), 'volitional', '話しよう'], [v('切る', 'きる', 'godan'), 'nai', '切ない'],
    [v('眠る', 'ねむる', 'godan'), 'tai', '眠たい'], [v('開く', 'ひらく', 'godan'), 'potential', '開けられる'], [v('止まる', 'とまる', 'godan'), 'nai', '止まない']];
  for (const [verb, form, text] of never) {
    expect(wrongForms(verb, form)).not.toContain(text);
    expect(wrongForms(verb, form).length).toBeGreaterThanOrEqual(3);
  }
});

it('asks only what the table in the deck confirms', () => {
  const row = (label: string, text: string) => `<div><span class="a">${label}형</span><span class="b" lang="ja">${text}</span></div>`;
  const html = (...four: string[]) => ['ます', 'ない', 'て', 'た'].map((label, i) => row(label, four[i])).join('');
  expect(agrees(drink, html('飲みます', '飲まない', '飲んで', '飲んだ'))).toBe(true);
  // An honorific verb, 5단 by name, has its own ます form.
  expect(agrees(v('なさる', 'なさる', 'godan'), html('なさいます', 'なさらない', 'なさって', 'なさった'))).toBe(false);
  expect(agrees(drink, '')).toBe(false);
  expect(verbClass('5단동사 · 타동사')).toBe('godan');
  expect(verbClass('1단동사 · 5단동사')).toBeUndefined();
  expect(verbClass('명사')).toBeUndefined();
});

it('says the one thing that was wrong', () => {
  expect(why(drink, 'tai', '飲むたい')).toMatchObject({ rule: 'i', end: 'む', row: 'み' });
  expect(why(drink, 'atoDe', '飲む後で').rule).toBe('afterTa');
  expect(why(drink, 'atoDe', '飲った後で').rule).toBe('nde');
  expect(why(drink, 'maeNi', '飲んだ前に').rule).toBe('afterPlain');
  expect(why(home, 'nai', '帰ない').rule).toBe('disguised');
  expect(why(go, 'te', '行いて').rule).toBe('iku');
  expect(why(is, 'nai', 'あらない').rule).toBe('aru');
  // The class makes no difference in front of ば, and 見ば comes from dropping る.
  for (const verb of [eat, home]) expect(why(verb, 'ba', 'x')).toMatchObject({ rule: 'ba', end: 'る', row: 'れ' });
  expect(why(v('買う', 'かう', 'godan'), 'nai', '買あない').rule).toBe('wa');
  expect([home, v('知る', 'しる', 'godan'), v('乗る', 'のる', 'godan'), eat].map(disguised)).toEqual([true, true, false, false]);
});

it('asks in natural Korean', () => {
  const ask = (meaning: string, form: Form, word = '') => cue(meaning, form, word);
  expect(ask('마시다', 'tai')).toBe('마시고 싶어');
  expect(ask('마시다', 'mashita')).toBe('마셨어요');
  expect(ask('앉다', 'ta')).toBe('앉았어');
  expect(ask('앉다', 'tsumori')).toBe('앉을 생각이야');
  expect(ask('돕다', 'masu')).toBe('도와요');
  expect(ask('돌려주다', 'teKudasai')).toBe('돌려주세요');
  expect(ask('듣다', 'ba')).toBe('들으면');
  expect(ask('만들다', 'atoDe')).toBe('만든 뒤에');
  expect(ask('만들다', 'ba')).toBe('만들면');
  expect(ask('부르다', 'ta')).toBe('불렀어');
  expect(ask('짓다', 'potential')).toBe('지을 수 있어');
  expect(ask('받아쓰다', 'ta')).toBe('받아썼어');
  expect(ask('비다', 'ta')).toBe('비었어');
  expect(ask('(사람이나 동물이) 있다', 'nai')).toBe('(사람이나 동물이) 없어');
  expect(ask('알다', 'nakatta')).toBe('몰랐어');
  expect(ask('할 수 있다', 'nai')).toBe('할 수 없어');
  expect(ask('걷다', 'ta', '歩く')).toBe('걸었어');
  // The spelling does not tell which of two verbs it is.
  expect(ask('묻다', 'ta')).toBeUndefined();
  expect(ask('걷다', 'ta', 'まくる')).toBeUndefined();
  expect(plainMeaning('(옷을) 입다 / 다른 뜻')).toBe('(옷을) 입다');
  expect(plainMeaning('나가다 · 나오다')).toBe('나가다');
  expect(plainMeaning('(겸양어로) 하다')).toBeUndefined();
  expect(plainMeaning('공부')).toBeUndefined();
});
