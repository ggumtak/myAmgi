import { shuffle } from '../questions/logic';
import { noteText } from '../questions/parser';
import { cue, plainMeaning } from './korean';
import { dropped, glosses, instant, unwilled, warned, willed, without } from './lists';
import { blanks, particles, reasons, sentences, type Particle, type Piece, type Reason } from './particles';
import { agrees, conjugate, disguised, forms, irregular, verbClass, why, wrongForms, type Form, type Verb, type Why } from './verbs';

export const roundSize = 10;
export interface StudiedVerb extends Verb { id: string; meaning: string; forms: Form[] }
interface Asked {
  /** Where the log keeps it: a verb form, or a use of a particle from `firstUse` on. */
  form: number; id: string; meaning: string; choices: string[]; right: string;
}
export interface VerbQuestion extends Asked {
  word: string; reading: string; cue: string;
  /** Missing where the form is neither: 〜て, 〜ば. */
  polite?: boolean;
  rightReading: string; why: (chosen: string) => Why;
}
export interface ParticleQuestion extends Asked {
  /** The sentence around the blank. */
  before: Piece[]; after: Piece[]; audio?: string; use: Reason;
}
export type DrillQuestion = VerbQuestion | ParticleQuestion;
export const firstUse = 100;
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
  const forms = askable(verb.word, partOfSpeech, meaning).filter(form => !without[verb.word]?.includes(form)
    && !(oneKanji.test(verb.word) && unsettled.includes(form)) && cue(meaning, form, verb.word) && wrongForms({ ...verb, cls }, form).length >= 3);
  return forms.length ? { id, ...verb, cls, meaning, forms } : undefined;
}

const open = new Set<Form>(['te', 'ba', 'nagara', 'maeNi', 'atoDe']);
const politeForms = new Set<Form>(['masu', 'masen', 'mashita', 'mashou', 'teKudasai', 'naideKudasai']);

/** What can be asked about the example sentences of a word. */
export function particleQuestions(id: string, html: string): ParticleQuestion[] {
  return sentences(html).flatMap(sentence => blanks(sentence).flatMap(({ at, right, wrong, why }) => {
    let start = 0;
    const index = sentence.pieces.findIndex(p => (start += p.text.length) > at);
    const piece = sentence.pieces[index];
    // A particle never has a reading of its own.
    if (piece.ruby) return [];
    const cut = at - (start - piece.text.length);
    const text = (s: string) => s ? [{ text: s }] : [];
    return { form: firstUse + reasons.indexOf(why), id, meaning: sentence.meaning, right, use: why, audio: sentence.audio,
      choices: inOrder([right, ...wrong]),
      before: [...sentence.pieces.slice(0, index), ...text(piece.text.slice(0, cut))],
      after: [...text(piece.text.slice(cut + 1)), ...sentence.pieces.slice(index + 1)] };
  }));
}
// Always in the same order. A shuffled row of single letters only slows the eye down.
const inOrder = (list: Particle[]) => particles.filter(p => list.includes(p));

export function question(verb: StudiedVerb, form: Form): VerbQuestion {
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

/** Uses missed last time, then those not asked yet, then the oldest. No word twice, and none asked lately. */
export function pickParticles(pool: readonly ParticleQuestion[], log: readonly DrillRow[], count: number) {
  const last = new Map(log.map(row => [row.form, row]));
  const recent = new Set(log.slice(-60).filter(row => row.correct).map(row => row.id));
  const rank = (q: ParticleQuestion) => { const row = last.get(q.form); return !row ? 1 : row.correct ? 1 + row.at : 0; };
  const items: ParticleQuestion[] = [];
  for (const q of shuffle(pool.filter(q => !recent.has(q.id))).sort((a, b) => rank(a) - rank(b)))
    if (items.length < count && !items.some(i => i.id === q.id || i.form === q.form)) items.push(q);
  return items;
}

/** Four of ten are particles, as far as the sentences go. No word comes twice, nor one of those already `asked`. */
export function buildRound(verbs: readonly StudiedVerb[], log: readonly DrillRow[], count = roundSize, sentences: readonly ParticleQuestion[] = [], asked: readonly string[] = []): DrillQuestion[] {
  const chosen = pickParticles(sentences.filter(q => !asked.includes(q.id)), log, Math.round(count * 0.4));
  return shuffle([...chosen, ...verbRound(verbs, log, count - chosen.length, [...asked, ...chosen.map(q => q.id)])]);
}

function verbRound(verbs: readonly StudiedVerb[], log: readonly DrillRow[], count: number, taken: readonly string[]): VerbQuestion[] {
  const order = formOrder(log);
  const recent = new Set(log.slice(-20).map(row => row.id));
  const used = new Set(taken);
  const items: VerbQuestion[] = [];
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
  return items;
}
