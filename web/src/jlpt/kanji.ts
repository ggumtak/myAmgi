import { WINDOW, type CourseDay } from './plan';
import type { Level } from './settings';
import { noteText } from './questions/parser';

export type KanjiSource = 'basic' | 'book';
export interface Character {
  glyph: string;
  source: KanjiSource;
  started: boolean;
  suspended?: boolean;
  firstDay?: string;
  firstAt?: number;
}

interface Word {
  id: string;
  word: string;
  reading: string;
}

function ideographs(text: string) {
  return [...new Set(text.normalize('NFKC').match(/\p{Unified_Ideograph}/gu))];
}

export function glyphs(raw: string): string[] {
  return ideographs(noteText(raw));
}

export function vocabularyIndex(rows: [string, string, string][], inScope: Set<string>,
  next?: { level: Level; ids: Set<string> }) {
  const words = new Map<string, Word[]>();
  const target = new Set<string>();
  const extra = new Set<string>();
  for (const [id, raw, reading] of rows) {
    const item = { id, word: noteText(raw), reading: noteText(reading) };
    for (const glyph of ideographs(item.word)) {
      if (inScope.has(id)) target.add(glyph);
      if (next?.ids.has(id)) extra.add(glyph);
      const matches = words.get(glyph) ?? [];
      matches.push(item);
      words.set(glyph, matches);
    }
  }
  return { words, target, next: next && { level: next.level, extra } };
}

type Index = ReturnType<typeof vocabularyIndex>;

const DAY = 86_400_000;
const SESSION_GAP = 30 * 60_000;

// Each first grade belongs to one Anki day. Only the sitting counter can
// bridge the rollover, and only if study continued on the other side of it.
function studyHistory(cards: Character[], day: string) {
  const counts = Array<number>(7).fill(0);
  const learnedToday = new Set<string>();
  const yesterday: number[] = [];
  const today = Date.parse(day);
  let first = Infinity;
  let oldest = 0;
  for (const card of cards) {
    if (!card.started || !card.firstDay) continue;
    const ago = (today - Date.parse(card.firstDay)) / DAY;
    if (ago < 0) continue;
    oldest = Math.max(oldest, ago);
    if (ago >= counts.length) continue;
    counts[ago]++;
    if (ago === 0) {
      learnedToday.add(card.glyph);
      if (card.firstAt) first = Math.min(first, card.firstAt);
    } else if (ago === 1 && card.firstAt) yesterday.push(card.firstAt);
  }
  let carried = 0;
  for (const at of yesterday.sort((a, b) => b - a)) {
    if (first - at > SESSION_GAP) break;
    carried++;
    first = at;
  }
  return { learnedToday, history: { counts, oldest, carried } };
}

export function summarizeKanji(cards: Character[], vocabulary: Index, day: string) {
  const basic = new Set<string>();
  const basicStarted = new Set<string>();
  const available = new Set<string>();
  let bookRemaining = 0;
  const started = new Map<string, string>();
  const suspended = new Set<string>();
  for (const { glyph, source, started: seen, firstDay, suspended: paused } of cards) {
    if (paused && !seen) { suspended.add(glyph); continue; }
    available.add(glyph);
    if (source === 'basic') {
      basic.add(glyph);
      if (seen) basicStarted.add(glyph);
    } else if (!seen) bookRemaining++;
    if (!seen) continue;
    // A started card with no retained learning history predates the measured window.
    const first = firstDay ?? '';
    if (!started.has(glyph) || first < started.get(glyph)!) started.set(glyph, first);
  }

  const since = new Date(Date.parse(day) - (WINDOW - 1) * DAY).toISOString().slice(0, 10);
  function scope(target: Set<string>) {
    let missing = 0, seen = 0, recent = 0, excluded = 0;
    for (const glyph of target) {
      if (!available.has(glyph)) {
        if (suspended.has(glyph)) excluded++;
        else missing++;
      }
      const first = started.get(glyph);
      if (first === undefined) continue;
      seen++;
      if (first >= since && first <= day) recent++;
    }
    const total = target.size - missing - excluded;
    return { total, started: seen, remaining: total - seen, missing, recent };
  }
  const target = new Set([...basic, ...vocabulary.target]);
  const { next } = vocabulary;
  return {
    stats: {
      basic: basic.size, basicStarted: basicStarted.size, bookRemaining, allStarted: started.size,
      ...scope(target),
      next: next && { level: next.level, ...scope(new Set([...target, ...next.extra])) },
    },
    ...studyHistory(cards, day),
  };
}

export function relatedWords(index: Index, learned: Set<string>, studied: Set<string>, upcoming: Set<string>) {
  const future = new Set<string>();
  const related: { glyph: string; words: Word[] }[] = [];
  for (const glyph of learned) {
    const matches = index.words.get(glyph) ?? [];
    const distinct = new Map<string, Word>();
    for (const word of matches) {
      if (upcoming.has(word.id)) future.add(word.id);
      const key = word.word + '\x1f' + word.reading;
      if (!distinct.has(key) || studied.has(word.id)) distinct.set(key, word);
    }
    const words = [...distinct.values()].sort((a, b) => Number(studied.has(b.id)) - Number(studied.has(a.id)));
    related.push({ glyph, words: words.slice(0, 2) });
  }
  return { related, upcoming: future.size };
}

export type KanjiStats = ReturnType<typeof summarizeKanji>['stats'];
export interface KanjiDay extends CourseDay, ReturnType<typeof relatedWords> {
  stats: KanjiStats;
  history: ReturnType<typeof studyHistory>['history'];
  query: string;
}
