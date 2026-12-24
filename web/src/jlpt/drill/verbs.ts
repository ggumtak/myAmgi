/*
 * Japanese verb forms by rule. No dictionary and no network: the deck gives the word and its class,
 * and its own table of four forms has to agree before a verb is asked (`agrees`).
 */
import { lookalikes, realWords } from './lists';

export type VerbClass = 'godan' | 'ichidan' | 'suru' | 'kuru';
export interface Verb { word: string; reading: string; cls: VerbClass }

// Columns: a, i, u, e, o. The dictionary form ends in the third.
const godan: Record<string, string> = {
  う: 'わいうえお', く: 'かきくけこ', ぐ: 'がぎぐげご', す: 'さしすせそ', つ: 'たちつてと',
  ぬ: 'なにぬねの', ぶ: 'ばびぶべぼ', む: 'まみむめも', る: 'らりるれろ',
};
const onbin: Record<string, string> = { う: 'って', つ: 'って', る: 'って', む: 'んで', ぶ: 'んで', ぬ: 'んで', く: 'いて', ぐ: 'いで', す: 'して' };
const past = (te: string) => te.slice(0, -1) + (te.endsWith('で') ? 'だ' : 'た');

/** Its negative is ない alone. */
const isAru = (text: string) => /(^|が|[^ぁ-んー])ある$/.test(text);

export interface Bases {
  /** Before ます, たい, ながら. */ i: string;
  /** Before ない. */ a: string;
  te: string; ta: string; ba: string; volitional: string; potential: string; causative: string;
}

/** The bases, or nothing for an ending that does not fit the class. `text` is the word or its reading. */
export function bases(text: string, cls: VerbClass): Bases | undefined {
  const last = text.slice(-1);
  const stem = text.slice(0, -1);
  if (cls === 'godan') {
    const row = godan[last];
    if (!row || !stem) return;
    const [a, i, , e, o] = row;
    // 行く and its compounds are the one exception to いて.
    const te = stem + (/(行|^い|てい|でい)$/.test(stem) && last === 'く' ? 'って' : onbin[last]);
    return { i: stem + i, a: isAru(text) ? stem.slice(0, -1) : stem + a, te, ta: past(te),
      ba: stem + e + 'ば', volitional: stem + o + 'う', potential: stem + e + 'る', causative: stem + a + 'せる' };
  }
  if (cls === 'ichidan') {
    if (last !== 'る' || !stem) return;
    return { i: stem, a: stem, te: stem + 'て', ta: stem + 'た', ba: stem + 'れば', volitional: stem + 'よう',
      potential: stem + 'られる', causative: stem + 'させる' };
  }
  const head = text.slice(0, -2);
  if (cls === 'suru') {
    if (!text.endsWith('する')) return;
    return { i: head + 'し', a: head + 'し', te: head + 'して', ta: head + 'した', ba: head + 'すれば', volitional: head + 'しよう',
      potential: head + 'できる', causative: head + 'させる' };
  }
  const kanji = text.endsWith('来る');
  if (!kanji && !text.endsWith('くる')) return;
  const [ki, ko, ku] = kanji ? ['来', '来', '来'] : ['き', 'こ', 'く'];
  return { i: head + ki, a: head + ko, te: head + ki + 'て', ta: head + ki + 'た', ba: head + ku + 'れば', volitional: head + ko + 'よう',
    potential: head + ko + 'られる', causative: head + ko + 'させる' };
}

export function verbClass(partOfSpeech: string): VerbClass | undefined {
  const found = ([['5단동사', 'godan'], ['1단동사', 'ichidan'], ['カ변동사', 'kuru'], ['サ변동사', 'suru']] as const)
    .filter(([label]) => partOfSpeech.includes(label));
  return found.length === 1 ? found[0][1] : undefined;
}

/** The deck prints ます, ない, て and た forms. A verb whose table differs from the rules is never asked. */
export function agrees(verb: Verb, table: string) {
  const own = bases(verb.word, verb.cls);
  if (!own) return false;
  const printed = Object.fromEntries([...table.matchAll(/>([^<>]+)형<\/span><span[^>]*>([^<>]+)</g)].map(m => [m[1], m[2].trim()]));
  return printed['ます'] === own.i + 'ます' && printed['ない'] === own.a + 'ない' && printed['て'] === own.te && printed['た'] === own.ta;
}

// The log stores a form by its place here. Add new ones at the end.
export const forms = ['masu', 'masen', 'mashita', 'tai', 'nai', 'ta', 'te', 'teKudasai', 'teIru', 'mashou', 'nakatta', 'naideKudasai',
  'maeNi', 'atoDe', 'volitional', 'potential', 'nagara', 'ba', 'teMoIi', 'teWaIkenai', 'nakereba', 'kotoGaAru', 'tsumori', 'causative'] as const;
export type Form = typeof forms[number];
type Base = keyof Bases | 'dictionary';

const built: Record<Form, [base: Base, after: string]> = {
  masu: ['i', 'ます'], masen: ['i', 'ません'], mashita: ['i', 'ました'], mashou: ['i', 'ましょう'], tai: ['i', 'たい'], nagara: ['i', 'ながら'],
  nai: ['a', 'ない'], nakatta: ['a', 'なかった'], naideKudasai: ['a', 'ないでください'], nakereba: ['a', 'なければならない'],
  te: ['te', ''], teKudasai: ['te', 'ください'], teIru: ['te', 'いる'], teMoIi: ['te', 'もいい'], teWaIkenai: ['te', 'はいけない'],
  ta: ['ta', ''], atoDe: ['ta', '後で'], kotoGaAru: ['ta', 'ことがある'],
  maeNi: ['dictionary', '前に'], tsumori: ['dictionary', 'つもりだ'],
  ba: ['ba', ''], volitional: ['volitional', ''], potential: ['potential', ''], causative: ['causative', ''],
};

/** 来る is asked in kana: its forms differ only in how 来 is read. */
const written = ({ word, reading, cls }: Verb) => cls === 'kuru' && reading ? reading : word;

/** How a form is listed: by its ending, the way the grammar books name it. */
export const pattern: Record<Form, string> = {
  masu: '〜ます', masen: '〜ません', mashita: '〜ました', tai: '〜たい', nai: '〜ない', ta: '〜た', te: '〜て', teKudasai: '〜てください',
  teIru: '〜ている', mashou: '〜ましょう', nakatta: '〜なかった', naideKudasai: '〜ないでください', maeNi: '〜前に', atoDe: '〜後で',
  volitional: '〜よう', potential: '〜られる', nagara: '〜ながら', ba: '〜ば', teMoIi: '〜てもいい', teWaIkenai: '〜てはいけない',
  nakereba: '〜なければならない', kotoGaAru: '〜たことがある', tsumori: '〜つもりだ', causative: '〜させる',
};

export function conjugate(verb: Verb, form: Form): string | undefined {
  const text = written(verb);
  const own = bases(text, verb.cls);
  const [base, after] = built[form];
  return own && (base === 'dictionary' ? text : own[base]) + after;
}

/*
 * Wrong choices are the slips people make: another row, the other class, another sound change. Left out is
 * whatever a teacher could accept for the same cue: 食べれる, 帰んない, 飲まれる, 飲まば, 買うて, 見せる.
 * `wrongForms` drops what is a form of another verb.
 */
function slips(verb: Verb, form: Form): string[] {
  const text = written(verb);
  const own = bases(text, verb.cls)!;
  const [base, after] = built[form];
  const last = text.slice(-1);
  const stem = text.slice(0, -1);
  const head = text.slice(0, -2);
  const whole = verb.cls === 'suru' || verb.cls === 'kuru';
  const at = (list: string[], end = after) => list.map(s => (whole ? head : '') + s + end);
  const [a, i, u, , o] = godan[last] ?? '';
  const ru = last === 'る';
  const pick = <T,>(suru: T, kuru: T) => verb.cls === 'suru' ? suru : kuru;
  // A plain form in front of the wrong kind of word.
  const other = form === 'maeNi' ? [own.ta + after, own.te + after, own.i + after]
    : form === 'tsumori' ? [own.ta + after, own.i + after, own.te + after]
    : form === 'kotoGaAru' ? [text + after, own.te + after, own.i + after]
    : form === 'atoDe' ? [text + after, own.i + after]
    : form === 'teKudasai' || form === 'teMoIi' || form === 'teIru' ? [own.ta + after]
    : form === 'teWaIkenai' ? [text + after] : [];
  if (base === 'dictionary') return other;
  if (base === 'te' || base === 'ta') {
    const te = whole ? at(pick(['す', 'する', 'せ'], ['く', 'くる', 'こ']), 'て')
      : verb.cls === 'ichidan' ? ['って', 'りて', 'んで', 'るて'].map(s => stem + s)
      : [i + 'て', ...ru ? ['て'] : [], ...last === 'う' ? ['て'] : [], ...['って', 'いて', 'んで'], ...last === 'う' ? [] : [last + 'て'], ...'むぶぬ'.includes(last) ? ['んて'] : [], ...last === 'ぐ' ? ['いて'] : []]
        // 言うて is said in Osaka, so う is never kept.
        .map(s => stem + s);
    return [...other, ...te.map(s => (base === 'ta' ? past(s) : s) + after)];
  }
  if (whole) {
    return at(({
      i: pick(['する', 'せ', 'しる'], ['く', 'くる', 'こ']), a: pick(['す', 'する', 'さ'], ['き', 'く', 'くる']),
      ba: pick(['しれば', 'せば', 'すば'], ['きれば', 'こば', 'くば']), volitional: pick(['すよう', 'すろう', 'せよう'], ['きよう', 'くよう', 'ころう']),
      potential: pick(['しれる', 'しられる', 'すられる'], ['きられる', 'くられる', 'きれる']),
      causative: pick(['しさせる', 'すらせる', 'しせる'], ['きさせる', 'くさせる', 'こらせる']),
    })[base]);
  }
  if (verb.cls === 'ichidan') {
    return ({
      i: ['り', 'る', 'ら'], a: ['ら', 'り', 'る'], ba: ['らば', 'りば', 'るば'], volitional: ['ろう', 'りよう', 'らよう'],
      potential: ['りれる', 'るれる', 'りられる'], causative: ['らせる', 'るせる', 'りさせる'],
    })[base].map(s => stem + s + after);
  }
  return ({
    i: [...ru ? [''] : ['ん'], u, a, o], a: [...isAru(text) ? [a] : [], ...ru && !/[あかがさたなばまらわやは]る$/.test(text) ? [''] : [], i, u, ...last === 'う' ? ['あ'] : [o]],
    ba: [...ru ? ['ば'] : [], i + 'ば', u + 'ば', o + 'ば'], volitional: [...ru ? ['よう'] : [], i + 'よう', o + 'よう', a + 'よう', i + 'う'],
    potential: [i + 'れる', i + 'られる', u + 'られる', o + 'れる'], causative: [i + 'せる', a + 'させる', u + 'せる', o + 'せる'],
  })[base].map(s => stem + s + after);
}

let real: Set<string> | undefined;
function realForms() {
  return real ??= new Set([...realWords, ...Object.entries(lookalikes).flatMap(([cls, list]) => list.split(' ').filter(Boolean)
    .flatMap(word => forms.map(form => conjugate({ word, reading: word, cls: cls as VerbClass }, form) ?? '')))]);
}

/** Up to five wrong choices, the most tempting ones first. */
export function wrongForms(verb: Verb, form: Form): string[] {
  const right = conjugate(verb, form);
  return right === undefined ? [] : [...new Set(slips(verb, form))].filter(s => s !== right && !realForms().has(s)).slice(0, 5);
}

/** Ends like a 1단 verb and is 5단: 帰る, 切る, 知る. */
export const disguised = ({ reading, cls }: Verb) => cls === 'godan' && /[いきぎしじちにひびみりえけげせぜてでねへべめれ]る$/.test(reading);
export const irregular = ({ word, cls }: Verb) => cls === 'suru' || cls === 'kuru' || /行く$/.test(word) || isAru(word);

export type Rule = 'i' | 'a' | 'wa' | 'ba' | 'potential' | 'volitional' | 'ichidan' | 'disguised' | 'tte' | 'nde' | 'ite' | 'shite' | 'iku'
  | 'suru' | 'kuru' | 'aru' | 'afterTa' | 'afterPlain' | 'afterTe';
export interface Why { rule: Rule; verb: string; end: string; row: string; right: string }

/** The one thing to say about a missed form. `chosen` tells a wrong sound from a right one in the wrong place. */
export function why(verb: Verb, form: Form, chosen: string): Why {
  const text = written(verb);
  const own = bases(text, verb.cls)!;
  const [base, after] = built[form];
  const right = conjugate(verb, form)!;
  const end = text.slice(-1);
  // 食べる goes る to れ in front of ば as well.
  const [a, i, , e, o] = godan[end] ?? '';
  const say = (rule: Rule, row = ''): Why => ({ rule, verb: verb.word, end, row, right });
  if (base === 'dictionary') return say('afterPlain');
  if (after && (base === 'te' || base === 'ta')
    && [text, own.te, own.ta, own.i].some(s => s + after === chosen)) return say(base === 'te' ? 'afterTe' : 'afterTa');
  if (verb.cls === 'suru' || verb.cls === 'kuru') return say(verb.cls);
  if (isAru(text) && base === 'a') return say('aru');
  // 見れば and 帰れば follow the same rule.
  if (base === 'ba') return say('ba', e);
  if (verb.cls === 'ichidan') return say('ichidan');
  if (disguised(verb)) return say('disguised');
  if (base === 'te' || base === 'ta') {
    if (end === 'く' && own.te.endsWith('って')) return say('iku');
    return say('うつる'.includes(end) ? 'tte' : 'むぶぬ'.includes(end) ? 'nde' : end === 'す' ? 'shite' : 'ite');
  }
  if (base === 'i') return say('i', i);
  if (base === 'potential') return say('potential', e);
  if (base === 'volitional') return say('volitional', o);
  return end === 'う' ? say('wa', a) : say('a', a);
}
