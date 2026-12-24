import { shuffle } from '../questions/logic';
import { noteText } from '../questions/parser';
import { cue, plainMeaning } from './korean';
import { agrees, conjugate, disguised, forms, irregular, verbClass, why, wrongForms, type Form, type Verb, type Why } from './verbs';

export const roundSize = 10;
export interface StudiedVerb extends Verb { id: string; meaning: string; forms: Form[] }
export interface DrillQuestion {
  /** Where the log keeps it. */
  form: number; id: string;
  word: string; reading: string; meaning: string; cue: string; polite: boolean;
  choices: string[]; right: string; rightReading: string; why: (chosen: string) => Why;
}
/** One first answer. `at` is its identity. */
export interface DrillRow { at: number; day: string; form: number; id: string; correct: boolean }

// Things that happen by themselves are not wished for, asked for or forbidden.
const always: Form[] = ['masu', 'masen', 'mashita', 'nai', 'nakatta', 'ta', 'te', 'ba'];
const willed = new Set(('行く 来る 帰る 戻る 入る 出る 出かける 座る 立つ 歩く 走る 泳ぐ 飛ぶ 遊ぶ 休む 寝る 起きる 働く 乗る 降りる 下りる 登る 上る 渡る 通う '
  + '泊まる 住む 会う 別れる 頑張る 答える 並ぶ 急ぐ 逃げる 引っ越す 謝る 踊る 笑う 泣く 怒る 通る 寄る 動く 集まる 止まる 進む 向かう 隠れる 潜る 勝つ '
  + '近づく 付き合う 従う 暮らす 立ち上がる 立ち止まる 駆けつける 加わる 眠る 騒ぐ 黙る 逆らう 出席する 帰ってくる 立ち寄る 話し合う').split(' '));
const unwilled = new Set(('忘れる 無くす なくす 失う 間違える 落とす 知る 思う くれる 願う 終わる 吹く 感じる 嫌う 憎む 恐れる 疑う 悲しむ 含む 示す 得る 帯びる 伴う '
  + '逃す 欠く 被る 負う 見失う 見落とす 聞き逃す 誤る 催す 引き起こす もたらす 悩む 思い出す 起こす 巻き込む 知らせる 意味する').split(' '));
const giving = new Set(['もらう', 'あげる', 'やる', '見せる', '着せる']);

function askable(word: string, partOfSpeech: string): Form[] {
  if (word === 'なる') return [...always, 'tai'];
  const transitive = partOfSpeech.includes('타동사');
  if (!willed.has(word) && (!transitive || unwilled.has(word))) return always;
  return forms.filter(form => form === 'teIru' ? transitive
    : form === 'potential' ? word === 'する' || !word.endsWith('する')
    : form === 'causative' ? !giving.has(word) : true);
}

/** A verb the deck, the rules and the Korean cues all agree on. */
export function studiedVerb(id: string, fields: Record<string, string>): StudiedVerb | undefined {
  const partOfSpeech = noteText(fields.PartOfSpeech);
  const verb = { word: noteText(fields.Word), reading: noteText(fields.Reading) };
  const cls = verbClass(partOfSpeech);
  const meaning = plainMeaning(noteText(fields.Meaning));
  // 見られる is a form of its own already.
  if (!cls || !meaning || !verb.reading || /られる$/.test(verb.word) || !agrees({ ...verb, cls }, fields.ConjugationDetails)) return;
  return { id, ...verb, cls, meaning,
    forms: askable(verb.word, partOfSpeech).filter(form => cue(meaning, form, verb.word) && wrongForms({ ...verb, cls }, form).length >= 3) };
}

const politeForms = new Set<Form>(['masu', 'masen', 'mashita', 'mashou', 'teKudasai', 'naideKudasai']);

export function question(verb: StudiedVerb, form: Form): DrillQuestion {
  const right = conjugate(verb, form)!;
  const [first, ...others] = wrongForms(verb, form);
  return { form: forms.indexOf(form), id: verb.id, word: verb.word, reading: verb.reading, meaning: verb.meaning,
    cue: cue(verb.meaning, form, verb.word)!, polite: politeForms.has(form), right,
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
