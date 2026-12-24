/*
 * Korean cues from a meaning such as "(옷을) 입다". Only the last word is inflected. A verb whose
 * spelling hides its class (묻다, 이르다) gets no cue with a vowel ending rather than a wrong one.
 */
import type { Form } from './verbs';

const base = 0xac00;
const split = (c: string) => {
  const n = c.charCodeAt(0) - base;
  return n >= 0 && n < 11172 ? { lead: Math.floor(n / 588), vowel: Math.floor(n / 28) % 21, tail: n % 28 } : undefined;
};
const join = (lead: number, vowel: number, tail = 0) => String.fromCharCode(base + (lead * 21 + vowel) * 28 + tail);
const V = { ㅏ: 0, ㅐ: 1, ㅑ: 2, ㅓ: 4, ㅔ: 5, ㅕ: 6, ㅗ: 8, ㅘ: 9, ㅙ: 10, ㅚ: 11, ㅜ: 13, ㅝ: 14, ㅞ: 15, ㅡ: 18, ㅣ: 20 };
const T = { ㄴ: 4, ㄷ: 7, ㄹ: 8, ㅂ: 17, ㅅ: 19, ㅆ: 20, ㅎ: 27 };

const regular = /(입|잡|뽑|씹|집|업|꼽|접|좁|닫|받|얻|믿|쏟|뻗|굳|뜯|돋|씻|벗|웃|빗|솟|뺏|앗)$/;
const irregular = /(돕|눕|줍|굽|깝|럽|겁|렵|맙|답|듣|걷|싣|짓|잇|긋|붓|젓|낫)$/;
const fixedReu = /(따|치|들|다다|우러)르$/;

interface Stem { /** Before 아/어, joined: 마셔, 도와, 들어. */ open: string; /** Before (으)면, (으)ㄹ, (으)ㄴ. */ soft: string }

/** The two changing stems of a dictionary stem such as 마시, 돕, 만들. */
export function stems(stem: string): Stem | undefined {
  const last = stem.slice(-1);
  const head = stem.slice(0, -1);
  const c = split(last);
  if (!c) return;
  const { lead, vowel, tail } = c;
  const bright = vowel === V.ㅏ || vowel === V.ㅗ || vowel === V.ㅑ;
  const ending = bright ? '아' : '어';
  // 갖다 is short for 가지다 and takes no vowel.
  if (last === '갖') return;
  if (last === '하') return { open: head + '해', soft: stem };
  if (tail) {
    if (tail === T.ㅂ || tail === T.ㄷ || tail === T.ㅅ) {
      if (/깨닫$/.test(stem)) return { open: '깨달아', soft: '깨달으' };
      if (regular.test(stem)) return { open: stem + ending, soft: stem + '으' };
      if (!irregular.test(stem)) return;
      if (tail === T.ㅂ) return { open: head + join(lead, vowel) + (/돕$/.test(stem) ? '와' : '워'), soft: head + join(lead, vowel) + '우' };
      const open = tail === T.ㄷ ? join(lead, vowel, T.ㄹ) : join(lead, vowel);
      return { open: head + open + ending, soft: head + open + '으' };
    }
    if (tail === T.ㅎ && !/(좋|놓|넣|쌓|낳|닿|찧)$/.test(stem)) return;
    return { open: stem + ending, soft: tail === T.ㄹ ? stem : stem + '으' };
  }
  let open: string | undefined;
  if (last === '르' && !fixedReu.test(stem)) {
    const before = split(head.slice(-1));
    if (!before || before.tail || /이$/.test(head)) return;
    open = head.slice(0, -1) + join(before.lead, before.vowel, T.ㄹ) + (before.vowel === V.ㅏ || before.vowel === V.ㅗ ? '라' : '러');
  } else if (vowel === V.ㅡ) {
    const before = split(head.slice(-1));
    open = head + join(lead, before && !/[쓰끄뜨크트]/.test(last) && (before.vowel === V.ㅏ || before.vowel === V.ㅗ) ? V.ㅏ : V.ㅓ);
    // 비었어, 피었어. The others contract: 마셨어, 졌어.
  } else if (vowel === V.ㅣ) open = /(^|\) ?| )[비피기띠]$/.test(stem) ? stem + '어' : head + join(lead, V.ㅕ);
  else if (vowel === V.ㅗ) open = head + join(lead, V.ㅘ);
  else if (vowel === V.ㅜ) open = last === '푸' ? head + '퍼' : head + join(lead, V.ㅝ);
  else if (vowel === V.ㅚ) open = head + join(lead, V.ㅙ);
  else if (vowel === V.ㅏ || vowel === V.ㅓ || vowel === V.ㅐ || vowel === V.ㅔ || vowel === V.ㅕ) open = stem;
  else open = stem + '어';
  return { open, soft: stem };
}

function closed(text: string, tail: number) {
  const c = split(text.slice(-1))!;
  // 만들 + ㄴ is 만든, and 만들 + ㄹ stays 만들.
  return text.slice(0, -1) + join(c.lead, c.vowel, tail);
}

/** The first meaning when it is a plain verb: "(옷을) 입다 / ..." gives "(옷을) 입다". */
export function plainMeaning(meaning: string) {
  const first = meaning.split(/ \/ |\//)[0].split('·')[0].trim();
  return /^(\([^()]*\) ?)?[가-힣 ]*[가-힣]다$/.test(first) && !/겸양|존경|~/.test(first) ? first : undefined;
}

// 있다 and 알다 have their own opposites.
const opposite = (stem: string) => /(^|\) ?|수 |이 |가 )있$/.test(stem) ? stem.slice(0, -1) + '없'
  : /(^|\) ?)알$/.test(stem) ? stem.slice(0, -1) + '모르' : undefined;

/** `word` settles the two Korean verbs that inflect by sense: 걷다 (歩く) and 굽다 (焼く). */
export function cue(meaning: string, form: Form, word: string): string | undefined {
  const stem = meaning.slice(0, -1);
  const own = (/걷$/.test(stem) && !word.includes('歩')) || (/굽$/.test(stem) && !word.includes('焼')) ? undefined : stems(stem);
  const not = opposite(stem);
  const no = not ? stems(not)?.open : stem + '지 않아';
  const was = (open: string) => closed(open, T.ㅆ) + '어';
  if (form === 'tai') return stem + '고 싶어';
  if (form === 'nai') return no;
  if (form === 'nakatta') return no && was(no);
  if (form === 'masen') return no && no + '요';
  if (form === 'teIru') return stem + '고 있어';
  if (form === 'naideKudasai') return stem + '지 마세요';
  if (form === 'maeNi') return stem + '기 전에';
  if (form === 'volitional') return stem + '자';
  if (form === 'causative') return stem + '게 해';
  if (!own) return;
  const { open, soft } = own;
  const attach = (tail: number) => closed(soft, tail);
  switch (form) {
    case 'masu': return open + '요';
    case 'mashita': return was(open) + '요';
    case 'mashou': return attach(T.ㅂ) + '시다';
    case 'ta': return was(open);
    case 'te': return `${stem}고, ${open}서`;
    // 돌려주세요, not 돌려줘 주세요.
    case 'teKudasai': return /주$/.test(stem) ? stem + '세요' : open + ' 주세요';
    case 'teMoIi': return open + '도 돼';
    case 'nakereba': return open + '야 해';
    case 'teWaIkenai': return soft + '면 안 돼';
    case 'ba': return soft + '면';
    case 'nagara': return soft + '면서';
    case 'potential': return attach(T.ㄹ) + ' 수 있어';
    case 'tsumori': return attach(T.ㄹ) + ' 생각이야';
    case 'atoDe': return attach(T.ㄴ) + ' 뒤에';
    case 'kotoGaAru': return attach(T.ㄴ) + ' 적이 있어';
  }
}
