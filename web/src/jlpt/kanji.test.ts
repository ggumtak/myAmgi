import { describe, expect, it } from 'vitest';
import { plannedNew } from './continuation';
import { glyphs, relatedWords, summarizeKanji, vocabularyIndex, type Character, type KanjiDay } from './kanji';
import { earnedMilestones, milestoneUpdate } from './milestoneLogic';
import { checklist, studyTime, type Today } from './plan';
import { DEFAULT_DAILY, DEFAULT_GOAL } from './settings';

const day = '2026-12-19';
const [a, b, c, d, e, f] = Array.from({ length: 6 }, (_, i) => String.fromCodePoint(0x5000 + i));
const basic = (glyph: string, firstDay?: string): Character =>
  ({ glyph, firstDay, source: 'basic', started: !!firstDay });
const book = (glyph: string, firstDay?: string): Character =>
  ({ glyph, firstDay, source: 'book', started: !!firstDay });
const index = vocabularyIndex([
  ['1', a + b, 'R1'], ['2', a + c, 'R2'], ['3', a + d, 'R3'], ['4', a + b, 'R1'], ['5', f, 'R5'],
], new Set(['1', '2', '3', '4']));

describe('target kanji and vocabulary links', () => {
  it('ignores readings, markup, hidden content and repeated characters, normalizing compatibility forms', () => {
    const raw = `<ruby><rb>${a}</rb><rt>${b}</rt></ruby><script>${c}</script><span title="${d}">${a}</span>${e}[${f}]`;
    expect(glyphs(raw)).toEqual([a, e]);
    expect(glyphs('\uf900\u8c48')).toEqual(['\u8c48']);
    expect(glyphs('&#x20000;\u2063')).toEqual([String.fromCodePoint(0x20000)]);
    expect(glyphs('<span>' + a)).toEqual([a]);
    expect(glyphs('<div>' + a + '<wbr><track><area>' + e + '</div>')).toEqual([a, e]);
  });

  it('unions the basic set and scoped words, removes missing cards and counts a start in either source', () => {
    const { stats, learnedToday } = summarizeKanji([
      basic(a), basic(b, '2026-12-01'), basic(e), book(a, day), book(b, day), book(c), book(f, day),
    ], index, day);
    expect(stats).toEqual({
      basic: 3, basicStarted: 1, allStarted: 3, total: 4, started: 2, remaining: 2,
      missing: 1, recent: 1, bookRemaining: 1,
    });
    expect(learnedToday).toEqual(new Set([a, b, f]));
  });

  it('keeps visible text styled by the note editor and excludes hidden descendants', () => {
    const word = `<p><font color="red">${a}</font>${b}<span hidden>${c}</span></p>`;
    const raw = vocabularyIndex([['1', word, '<font color="#333">R</font>']], new Set(['1']));
    expect([...raw.target]).toEqual([a, b]);
    expect(raw.words.get(a)).toEqual([{ id: '1', word: a + b, reading: 'R' }]);
  });

  it('counts first grades for workload while deduplicating glyphs for examples and target pace', () => {
    const result = summarizeKanji([
      basic(a, day), book(a, day), book(b, '2026-12-06'), basic(c, '2026-12-05'),
      { ...basic(d), started: true }, book(d, day),
    ], index, day);
    expect(result.learnedToday.size).toBe(2);
    expect(result.history.counts[0]).toBe(3);
    expect(result.stats).toMatchObject({ recent: 2, started: 4, missing: 0, remaining: 0 });
    expect(summarizeKanji([], index, day).stats).toMatchObject({ started: 0, total: 0, missing: 4 });
  });

  it('picks two distinct safe Word/Reading pairs, prioritizes studied notes and counts overlapping upcoming notes once', () => {
    const result = relatedWords(index, new Set([a, b]), new Set(['3']), new Set(['1', '2']));
    expect(result.related[0].words.map(w => w.id)).toEqual(['3', '1']);
    expect(result.related[1].words).toEqual([{ id: '1', word: a + b, reading: 'R1' }]);
    expect(result.upcoming).toBe(2);
    const raw = vocabularyIndex([['11', '<span>' + a + '</span>', 'X<img src="bad"><script>Y</script>']], new Set(['11']));
    expect(relatedWords(raw, new Set([a]), new Set(), new Set()).related[0].words[0]).toEqual({ id: '11', word: a, reading: 'X' });
  });
});

const data: KanjiDay = {
  stats: { total: 1128, started: 278, remaining: 850, missing: 16, recent: 50, next: undefined, bookRemaining: 1500,
    basic: 310, basicStarted: 254, allStarted: 300 },
  history: { counts: [0, 0, 0, 0, 0, 0, 0], oldest: 0, carried: 0 },
  introduced: 0, related: [], upcoming: 0, query: 'test',
  target: { deckId: 1, label: 'test', newCount: 3, uncapped: 56 }, available: 56,
};
const base: Today = {
  reviews: {}, words: { introduced: 0, target: data.target }, grammar: { introduced: 0 },
};
const progress = { days: 10, rows: [{
  course: 'words' as const, label: 'N3', started: 500, remaining: 1000, introduced: 200,
  counts: { unseen: 1000, learning: 0, review: 500, mature: 0, suspended: 0 },
}] };
const plan = (kanji: KanjiDay | undefined, date = day, daily = DEFAULT_DAILY) =>
  checklist({ ...base, kanji }, date, DEFAULT_GOAL, daily, 0, progress);

// The minutes of everything the day asks for, with no deck limit in the way.
const time = (p: ReturnType<typeof plan>, minutes = DEFAULT_DAILY.minutes) => studyTime(p,
  { kanji: p.kanji?.remaining ?? 0, words: p.words.remaining, grammar: p.grammar.remaining }, minutes);

function work(counts: number[], oldest = 12, carried = 0) {
  return { ...data, introduced: counts[0] ?? 0, history: { counts: counts.concat(Array(7 - counts.length).fill(0)), oldest, carried } };
}

describe('rolling kanji plan', () => {
  it('continues the full sitting before words even during exam review', () => {
    const today = plan({ ...data, target: { ...data.target!, leaf: true, newCount: 50 } }, DEFAULT_GOAL.examDate);
    expect(plannedNew(today, 1000)).toMatchObject({ course: 'kanji', cap: 30 });
  });
  it('keeps reviews first, kanji before words, and the vocabulary and grammar plan unchanged', () => {
    const before = plan(undefined);
    const today = plan(data);
    expect(today.pace).toEqual(before.pace);
    expect(today.words).toEqual(before.words);
    expect(today.grammar).toEqual(before.grammar);
    expect(today).toMatchObject({ total: before.total + 1, next: '새 한자',
      kanji: { weekly: 105, block: 30, remaining: 30 } });
    const target = { deckId: 1, label: '기초 한자', mixed: false };
    const due = checklist({ ...base, kanji: data, reviews: { basic: { due: 8, target } } }, day, DEFAULT_GOAL, DEFAULT_DAILY, 0, progress);
    expect(due).toMatchObject({ reviews: { due: 8, target }, next: '오늘 복습' });
  });

  it('tracks three- and four-sitting weeks including the first off day without assigning catch-up work', () => {
    for (let i = 0; i < 18; i++) {
      const counts = Array.from({ length: 7 }, (_, ago) => i >= ago && (i - ago) % 2 === 0 ? 30 : 0);
      const result = plan(work(counts, i));
      expect(result.kanji).toMatchObject({ done: true, remaining: 0, nudge: false, target: data.target });
      expect(result.next).toBe('새 단어');
      expect(result.done).toBe(plan(undefined).done + 1);
      if (i % 2) expect(result.kanji?.onPace).toBe(true);
      if (i >= 6) expect(result.kanji?.week).toBe(i % 2 ? 90 : 120);
    }
    expect(plan(work([0, 0, 30, 0, 30, 0, 30])).kanji).toMatchObject({ done: false, remaining: 30, nudge: false });
  });

  it('checks off either a finished block or a full window and always allows another start', () => {
    expect(plan(work([30])).kanji).toMatchObject({ done: true, onPace: false, target: data.target });
    expect(plan(work([0, 25, 20, 20, 20, 20])).kanji).toMatchObject({ week: 105, done: true, target: data.target });
    expect(plan(work([12])).kanji).toMatchObject({ remaining: 18, done: false });
    expect(plan(work([0, 0, 0, 30])).kanji).toMatchObject({ nudge: true, remaining: 30, done: false });
    expect(plan(work([0, 0, 0, 0, 0, 0, 90])).kanji).toMatchObject({ nudge: true, remaining: 30 });
    expect(plan(work([0, 0, 0, 105])).kanji).toMatchObject({ nudge: true, target: data.target });
  });

  it('raises the sitting size with the weekly setting, even through the final review weeks and after the goal', () => {
    const book = { ...data, target: { ...data.target!, label: '상용' }, stats: { ...data.stats, remaining: 0 } };
    for (const date of [day, '2027-06-06', '2027-07-04', '2027-07-05']) {
      const result = plan(book, date, { ...DEFAULT_DAILY, kanjiWeekly: 140 });
      expect(result.kanji).toMatchObject({ weekly: 140, block: 40, remaining: 40, active: true, target: book.target });
      if (date !== day) expect(result.words.limit).toBe(0);
    }
    expect(plan(data, day, { ...DEFAULT_DAILY, kanjiWeekly: 106 }).kanji?.block).toBe(31);
  });

  it('bridges only a continuous sitting across rollover, preserving the exact seven Anki dates', () => {
    const midnight = Date.parse(day);
    const cards = Array.from({ length: 30 }, (_, i) => ({
      ...book(String.fromCodePoint(0x5100 + i), i < 17 ? '2026-12-18' : day), firstAt: midnight + (i - 17) * 60_000,
    }));
    const { history, learnedToday } = summarizeKanji([
      ...cards, { ...basic(a, '2026-12-18'), firstAt: midnight - 5 * 3600000 },
      book(b, '2026-12-13'), book(c, '2026-12-12'),
    ], index, day);
    expect(history.counts).toEqual([13, 18, 0, 0, 0, 0, 1]);
    expect(learnedToday.size).toBe(13);
    expect(plan({ ...data, introduced: 13, history }).kanji).toMatchObject({ studied: 30, week: 32, done: true });
    const separate = cards.map((card, i) => i < 17 ? { ...card, firstAt: card.firstAt - 31 * 60_000 } : card);
    expect(summarizeKanji(separate, index, day).history.carried).toBe(0);
    expect(summarizeKanji(cards.slice(0, 17), index, day).history.carried).toBe(0);
  });

  it('reserves a planned sitting once, plus the quiz and grammar, after kanji loads', () => {
    const slot = { ms: 0, available: true, done: false, correct: 0, percent: 0, count: 0 };
    const input = { ...base, kanji: work([75]), reviews: { book: { due: 1100 }, grammar: { due: 20 } } };
    const compute = (pending: boolean) =>
      checklist(input, day, DEFAULT_GOAL, DEFAULT_DAILY, 0, progress, slot, false, true, pending);
    expect(compute(true).stop).toBeUndefined();
    expect(compute(false).stop?.limit).toBe((210 - 60 - 32 - 15 - 5) * 4);
  });

  it('estimates remaining study, including the unfinished question slot and no assumed book time', () => {
    const input = { ...base, kanji: data, reviews: { book: { due: 80 } } };
    const slot = { ms: 4 * 60000, available: true, done: false, correct: 0, percent: 0, count: 1 };
    const result = checklist(input, day, DEFAULT_GOAL, { ...DEFAULT_DAILY, minutes: 120 }, 30, progress, slot);
    expect(time(result, 120).needed).toBe(123);
    expect(time(result, 120).warning?.needed).toBe(123);
    expect(result.kanji?.block).toBe(30);
    expect(time(plan(work([0, 30, 0, 30, 0, 30]))).needed).toBe(32);
    expect(time(plan(data, '2027-06-06')).needed).toBe(60);
  });

  it('retains long-term targets without assigning unavailable new cards or inflating the estimate', () => {
    const unavailable = plan({ ...data, target: undefined });
    expect(unavailable.kanji).toMatchObject({ active: false, remaining: 0, stats: { remaining: 850 } });
    expect(time(unavailable).needed).toBe(32);
    expect(unavailable.total).toBe(plan(undefined).total);
  });

  it('keeps the block intact across decks and recognizes the actual end of the book', () => {
    const stats = { ...data.stats, basicStarted: 310, remaining: 0, bookRemaining: 2 };
    const last = plan({ ...work([0, 0, 0, 30]), available: 2, stats });
    expect(last.kanji).toMatchObject({ block: 30, remaining: 2, nudge: false, done: false });
    expect(time(last).needed).toBe(36);
    const end = plan({ ...work([2]), available: 0, target: undefined, stats: { ...stats, bookRemaining: 0 } });
    expect(end.kanji).toMatchObject({ block: 30, remaining: 0, done: true });
    expect(end.total).toBe(last.total);
    expect(end.done).toBe(last.done + 1);
  });

  it('reveals cumulative next-level achievements after the selected level is complete', () => {
    const scope = vocabularyIndex([['1', a, 'A'], ['2', a + b + c, 'B']], new Set(['1']), { level: 'N2', ids: new Set(['2']) });
    const { stats } = summarizeKanji([basic(a, day), book(b, day), book(c), book(d)], scope, day);
    expect(stats).toMatchObject({ total: 1, started: 1, remaining: 0, bookRemaining: 2,
      next: { level: 'N2', total: 3, started: 2, remaining: 1 } });
    const ids = (remaining: number) => earnedMilestones([], 'N3', 0, [], [], { ...stats, remaining }).map(m => m.id);
    expect(ids(1)).not.toContain('kanji.N2.50');
    expect(ids(0)).toContain('kanji.N2.50');
    expect(ids(0)).not.toContain('kanji.N2.75');
    const complete = summarizeKanji([basic(a, day), book(b, day), book(c, day)], scope, day);
    const all = earnedMilestones([], 'N3', 0, [], [], complete.stats).map(m => m.id);
    expect(all).toContain('kanji.N2.75');
    expect(all).toContain('kanji.N2.100');
  });

  it('combines retroactive hundreds, basic completion and target-specific steps exactly once', () => {
    const full = { ...data.stats, basicStarted: 310, total: 400, started: 300, remaining: 100, allStarted: 310 };
    const awards = earnedMilestones([], 'N3', 0, [], [], full);
    expect(awards.map(m => m.id)).toEqual(['kanji.basic', 'kanji.N3.75', 'kanji.N3.50', 'kanji.300', 'kanji.200', 'kanji.100']);
    const first = milestoneUpdate(undefined, awards);
    expect(first.first).toBe(true);
    expect(milestoneUpdate(first.history, awards).fresh).toHaveLength(0);
    const complete = earnedMilestones([], 'N3', 0, [], [], { ...full, started: 400, remaining: 0, allStarted: 400 });
    expect(milestoneUpdate(first.history, complete).fresh.map(m => m.id)).toEqual(['kanji.N3.100', 'kanji.400']);
    expect(earnedMilestones([], 'N3', 0, [], [], summarizeKanji([], index, day).stats)).toEqual([]);
  });
});
