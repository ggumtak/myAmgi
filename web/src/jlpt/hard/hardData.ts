import { rows } from '../../anki/noteFields';
import type { HostPrefs } from '../../host';
import { timing } from '../reviewQueue';

/*
 * The cards that keep failing, gathered for practice outside the reviews. This only reads the
 * collection. Which cards were practised stays on this device, and Anki never hears of it.
 */
export const windowDays = 14;
export const hardDays = 3;
export const practiceSize = 5;
// A card practised yesterday is still in mind. Three days later it is worth asking again.
const restDays = 3;
export const pref = 'jlpt.hard.v1';
const DAY = 86_400_000;

export interface HardCard {
  id: string; note: string; days: number; last: number;
  /** In today's reviews and not answered yet. Practice would give the answer away. */
  waiting: boolean;
  text: string; reading: string; meaning: string;
}
export interface HardSource { stamp: string; cards: HardCard[] }

/** Plain text of a field, which can have been cut off in the middle of a tag. */
export function plain(html: string) {
  return html.replace(/<(style|script|rt|rp)\b[^>]*>[\s\S]*?(<\/\1>|$)/gi, '').replace(/\[(sound|anki):[^\]]*\]/g, '')
    .replace(/<[^>]*(>|$)/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\'').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
}

// The engine fails on a null index, and past the last field it returns nothing.
const field = (names: string[]) => `coalesce((select f.ord from fields f where f.ntid=n.mid and f.name in (${names.map(() => '?').join(',')}) order by f.ord limit 1),65535)`;
const text = ['Word', 'Expression', 'Front', 'PromptJP', 'FrontHTML', 'katakana'];
const meaning = ['Meaning', 'Back', 'PromptKO', 'hangul'];

export async function loadHard(signal?: AbortSignal): Promise<HardSource> {
  const { today, cutoff } = await timing(signal);
  const end = cutoff * 1000;
  // Study days, counted back from the end of today. A suspended card was set aside on purpose.
  const found = await rows<[stamp: string, id: string, note: string, days: number, last: number, waiting: number, text: string | null, sort: string, reading: string | null, meaning: string | null]>(
    `select (select cast(crt as text) from col), cast(c.id as text), cast(n.id as text), h.days, h.last,
       c.queue=1 or (c.queue in (2,3) and c.due<=?),
       substr(field_at_index(n.flds, ${field(text)}), 1, 1500), substr(cast(n.sfld as text), 1, 1500),
       substr(field_at_index(n.flds, ${field(['Reading'])}), 1, 200), substr(field_at_index(n.flds, ${field(meaning)}), 1, 1500)
     from (select cid, count(distinct (?-id)/${DAY}) as days, max(id) as last from revlog
       where id>=? and id<? and ease=1 and type in (0,1,2,3) group by +cid having days>=${hardDays}) h
     cross join cards c on c.id=h.cid cross join notes n on n.id=c.nid
     where c.queue!=-1 and c.type!=0 order by h.days desc, h.last desc, c.id`,
    [today, ...text, 'Reading', ...meaning, end - 1, end - windowDays * DAY, end], signal);
  return { stamp: found[0]?.[0] ?? '', cards: found.map(([, id, note, days, last, waiting, front, sort, reading, back]) => {
    const shown = plain(front ?? '') || plain(sort);
    const kana = plain(reading ?? '');
    return { id, note, days, last, waiting: !!waiting, text: shown.slice(0, 80), reading: kana === shown ? '' : kana, meaning: plain(back ?? '').slice(0, 80) };
  }) };
}

export interface Practised { stamp: string; at: Record<string, [day: string, at: number]> }
export function practised(source: HardSource, prefs: HostPrefs): Practised['at'] {
  const kept = prefs[pref] as Practised | undefined;
  return kept?.stamp === source.stamp && kept.at && typeof kept.at === 'object' ? kept.at : {};
}

export function mark(source: HardSource, prefs: HostPrefs, id: string, day: string, now: number): HostPrefs {
  const at = Object.fromEntries(Object.entries(practised(source, prefs)).filter(([, [, time]]) => now - time < windowDays * DAY));
  return { [pref]: { stamp: source.stamp, at: { ...at, [id]: [day, now] } } satisfies Practised };
}

/** Rested cards first, those not waiting in today's reviews before the others, the most missed on top. */
export function pickRound(source: HardSource, seen: Practised['at'], now: number) {
  const time = (card: HardCard) => seen[card.id]?.[1] ?? 0;
  const rested = (card: HardCard) => now - time(card) >= restDays * DAY;
  const rank = (card: HardCard) => rested(card) ? (card.waiting ? 1 : 0) : 2;
  return [...source.cards].sort((a, b) => rank(a) - rank(b) || (rested(a) ? b.days - a.days : time(a) - time(b)) || b.last - a.last).slice(0, practiceSize);
}

export interface Round { queue: HardCard[]; cleared: HardCard[]; size: number; again: string[] }
export const startRound = (cards: HardCard[]): Round => ({ queue: cards, cleared: [], size: cards.length, again: [] });

/** A card that could not be shown leaves the round without a mark. */
export const skipRound = (round: Round): Round => ({ ...round, queue: round.queue.slice(1),
  size: round.size - (round.cleared.some(c => c.id === round.queue[0]?.id) ? 0 : 1) });

/** A missed card comes back after the others. Alone, it comes back after one that is already known. */
export function answerRound(round: Round, known: boolean): Round {
  const [card, ...rest] = round.queue;
  if (!card) return round;
  const isCleared = round.cleared.some(c => c.id === card.id);
  if (known) return { ...round, queue: rest, cleared: isCleared ? round.cleared : [...round.cleared, card], again: round.again.filter(id => id !== card.id) };
  const between = rest.length ? [] : round.cleared.filter(c => c.id !== card.id).slice(0, 1);
  return { ...round, queue: [...rest, ...between, card], again: [...new Set([...round.again, card.id])] };
}
