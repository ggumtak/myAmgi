import { shuffle } from '../questions/logic';
import { noteText } from '../questions/parser';
import { cue, plainMeaning } from './korean';
import { dropped, glosses, instant, unwilled, warned, willed, without } from './lists';
import { agrees, conjugate, disguised, forms, irregular, verbClass, why, wrongForms, type Form, type Verb, type Why } from './verbs';

export const roundSize = 10;
export interface StudiedVerb extends Verb { id: string; meaning: string; forms: Form[] }
export interface DrillQuestion {
  /** Where the log keeps it. */
  form: number; id: string;
  word: string; reading: string; meaning: string; cue: string;
  /** Missing where the form is neither: 〜て, 〜ば. */
  polite?: boolean;
  choices: string[]; right: string; rightReading: string; why: (chosen: string) => Why;
}
/** One first answer. `at` is its identity. */
export interface DrillRow { at: number; day: string; form: number; id: string; correct: boolean }

// Things that happen by themselves are not wished for, asked for or forbidden.
const always: Form[] = ['masu', 'masen', 'mashita', 'nai', 'nakatta', 'ta', 'te', 'ba'];
const giving = new Set(['もらう', 'あげる', 'やる', '見せる', '着せる']);

function askable(word: string, partOfSpeech: string, meaning: string): Form[] {
  if (word === 'なる') return [...always, 'tai'];
  if (word === '知る') return [...always, 'tai', 'teWaIkenai'];
  if (warned.has(word)) return [...always, 'naideKudasai', 'teWaIkenai'];
  const transitive = partOfSpeech.includes('타동사');
  if (!willed.has(word) && (!transitive || unwilled.has(word))) return always;
  return forms.filter(form => form === 'teIru' ? transitive && !instant.has(word)
    : form === 'potential' ? word === 'する' || !word.endsWith('する')
    : form === 'causative' ? !giving.has(word) && !word.endsWith('せる') && !/(게 하|시키)다$/.test(meaning) : true);
}

// 訳さない stands beside 訳しない, and 訳せば beside 訳すれば.
const oneKanji = /^[^ぁ-んァ-ン]する$/;
const unsettled: Form[] = ['nai', 'nakatta', 'nakereba', 'naideKudasai', 'ba'];

/** A verb the deck, the rules and the Korean cues all agree on. */
export function studiedVerb(id: string, fields: Record<string, string>): StudiedVerb | undefined {
  const partOfSpeech = noteText(fields.PartOfSpeech);
  const verb = { word: noteText(fields.Word), reading: noteText(fields.Reading) };
  const cls = verbClass(partOfSpeech);
  const meaning = glosses[verb.word] ?? plainMeaning(noteText(fields.Meaning));
  // 見られる is a form of its own already.
  if (!cls || !meaning || !verb.reading || dropped.has(verb.word) || /られる$/.test(verb.word) || !agrees({ ...verb, cls }, fields.ConjugationDetails)) return;
  return { id, ...verb, cls, meaning,
    forms: askable(verb.word, partOfSpeech, meaning).filter(form => !without[verb.word]?.includes(form)
      && !(oneKanji.test(verb.word) && unsettled.includes(form)) && cue(meaning, form, verb.word) && wrongForms({ ...verb, cls }, form).length >= 3) };
}

const open = new Set<Form>(['te', 'ba', 'nagara', 'maeNi', 'atoDe']);
const politeForms = new Set<Form>(['masu', 'masen', 'mashita', 'mashou', 'teKudasai', 'naideKudasai']);

export function question(verb: StudiedVerb, form: Form): DrillQuestion {
  const right = conjugate(verb, form)!;
  const [first, ...others] = wrongForms(verb, form);
  return { form: forms.indexOf(form), id: verb.id, word: verb.word, reading: verb.reading, meaning: verb.meaning,
    cue: cue(verb.meaning, form, verb.word)!, polite: open.has(form) ? undefined : politeForms.has(form), right,
    rightReading: conjugate({ ...verb, word: verb.reading }, form) ?? right,
    choices: shuffle([right, first, ...shuffle(others).slice(0, 2)]), why: chosen => why(verb, form, chosen) };
}

/** Missed last time first, then forms never asked in teaching order, then the weakest and oldest. */
export function formOrder(log: readonly DrillRow[]): { form: Form; missed?: string }[] {
  const history = new Map<number, DrillRow[]>();
  for (const row of log) history.set(row.form, [...history.get(row.form) ?? [], row]);
  const seen = [...history].filter(([form]) => forms[form]).map(([form, rows]) => {
    const recent = rows.slice(-5);
    return { form: forms[form], last: rows.at(-1)!, rate: recent.filter(r => r.correct).length / recent.length };
  });
  const missed = seen.filter(s => !s.last.correct).sort((a, b) => a.last.at - b.last.at);
  const rest = seen.filter(s => s.last.correct).sort((a, b) => a.rate - b.rate || a.last.at - b.last.at);
  // A bad day does not turn the next one into nothing but old mistakes.
  return [...missed.slice(0, 4).map(s => ({ form: s.form, missed: s.last.id })), ...forms.filter((_, i) => !history.has(i)).map(form => ({ form })),
    ...missed.slice(4).map(s => ({ form: s.form, missed: s.last.id })), ...rest.map(s => ({ form: s.form }))];
}

export function buildRound(verbs: readonly StudiedVerb[], log: readonly DrillRow[], count = roundSize): DrillQuestion[] {
  const order = formOrder(log);
  const recent = new Set(log.slice(-20).map(row => row.id));
  const used = new Set<string>();
  const items: DrillQuestion[] = [];
  function pick(form: Form, missed?: string) {
    const fits = shuffle(verbs.filter(v => v.forms.includes(form) && !used.has(v.id)));
    const again = missed && Math.random() < 0.5 ? fits.find(v => v.id === missed) : undefined;
    const fresh = fits.filter(v => !recent.has(v.id));
    const pool = fresh.length ? fresh : fits;
    // 帰る, 行く and する are where the rules bite, so they come up more often than their number.
    const hard = Math.random() < 0.35 ? pool.find(v => disguised(v) || irregular(v)) : undefined;
    return again ?? hard ?? pool[0];
  }
  for (let pass = 0; pass < 3 && items.length < count; pass++) {
    for (const { form, missed } of order) {
      if (items.length === count) break;
      const verb = pick(form, pass ? undefined : missed);
      if (!verb) continue;
      used.add(verb.id);
      items.push(question(verb, form));
    }
  }
  return shuffle(items);
}
