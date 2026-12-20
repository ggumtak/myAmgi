import type { DeckTreeNode } from '../anki/decks';
import { characterCards, notetypeByName, vocabularyFields } from '../anki/noteFields';
import { searchNotes } from '../anki/search';
import { addReds } from './plan';
import type { timing } from './reviewQueue';
import { studyDayKey } from '../components/decks/deckListLogic';
import { deckTarget } from './data';
import { glyphs, relatedWords, summarizeKanji, vocabularyIndex, type Character, type KanjiDay } from './kanji';
import { courseQuery, curriculum, kanjiTypes, levelTerm, words } from './scope';
import { LEVELS, type Level } from './settings';

const sources = [
  { source: 'basic', name: kanjiTypes.basic, field: 'Front', required: ['Back', 'Stroke', 'Sort'], label: '기초' },
  { source: 'book', name: kanjiTypes.book, field: 'Expression',
    required: ['Unit', 'Meaning', 'Kanji Theme', 'Stroke'], label: '상용' },
] as const;

async function buildIndex(level: Level, signal?: AbortSignal) {
  async function model(name: string) {
    const type = await notetypeByName(name, signal);
    if (!type) return;
    return { fields: type.fields.map(f => f.name), templates: type.templates.map(t => t.name) };
  }
  const models = await Promise.all(sources.map(s => model(s.name)));
  const valid = sources.flatMap((s, i) => {
    const type = models[i];
    if (!type || ![s.field, ...s.required].every(f => type.fields.includes(f))) return [];
    return [{ ...s, ordinal: type.fields.indexOf(s.field) }];
  });
  if (!valid.length) return null;
  const query = '(' + valid.map(s => `"note:${s.name}"`).join(' or ') + ')';
  const wordType = await model(words);
  const template = wordType?.templates.indexOf('어휘') ?? -1;
  const word = wordType?.fields.indexOf('Word') ?? -1;
  if (!wordType || template < 0 || word < 0) return { valid, query, index: vocabularyIndex([], new Set()) };
  const next = LEVELS[LEVELS.indexOf(level) + 1];
  const [rows, ids, extra] = await Promise.all([
    vocabularyFields(words, template, word, wordType.fields.indexOf('Reading'), signal),
    searchNotes(courseQuery(level, 'words'), undefined, signal),
    next ? searchNotes(curriculum.words + ' ' + levelTerm(next), undefined, signal) : [],
  ]);
  const following = extra.length ? { level: next, ids: new Set(extra) } : undefined;
  return { valid, query, index: vocabularyIndex(rows, new Set(ids), following) };
}

// Ratings invalidate the day snapshot. The text index survives those refreshes
// until an edit, sync, undo or goal change updates the collection revision.
let cached: { pending?: AbortSignal; version: number; level: Level; index: ReturnType<typeof buildIndex> } | undefined;
function getIndex(version: number, level: Level, signal?: AbortSignal) {
  if (cached?.version !== version || cached.level !== level || cached.pending?.aborted) {
    const index = buildIndex(level, signal);
    cached = { version, level, index, pending: signal };
    void index.then(() => { if (cached?.index === index) cached.pending = undefined; },
      () => { if (cached?.index === index) cached = undefined; });
  }
  return cached.index;
}

export async function loadKanji(version: number, level: Level, day: string, tree: DeckTreeNode,
  clock: Awaited<ReturnType<typeof timing>>, signal?: AbortSignal): Promise<KanjiDay | null> {
  const indexRequest = getIndex(version, level, signal);
  const found = await indexRequest;
  if (!found) {
    if (cached?.index === indexRequest) cached = undefined;
    return null;
  }
  const { valid, query, index } = found;
  const groups = await Promise.all(valid.map(s => characterCards(s.name, s.ordinal, signal)));
  const hour = new Date(clock.start).getHours();
  const cards: Character[] = [];
  let reds: KanjiDay['reds'];
  let target: KanjiDay['target'];
  let available = 0;
  for (const [i, rows] of groups.entries()) {
    const { source, label } = valid[i];
    for (const [, text, deckId, type, queue, originalDeck, first, due] of rows) {
      const chars = glyphs(text);
      if (chars.length !== 1) continue;
      const firstDay = first ? studyDayKey(new Date(first), hour) : undefined;
      cards.push({ glyph: chars[0], source, suspended: queue === -1, started: type !== 0, firstAt: first ?? undefined, firstDay });
      // Respect active custom study sessions, suspension and burial.
      if (originalDeck || queue < 0) continue;
      if (queue === 1 && due < clock.cutoff && firstDay === day) reds = addReds(reds, deckId, 1);
      if (type === 0 && queue === 0) {
        if (!target || (!target.newCount && target.deckId !== deckId)) {
          const candidate = deckTarget(tree, deckId, label);
          if (!target || candidate.newCount) { target = candidate; available = 0; }
        }
        if (target.deckId === deckId) available++;
      }
    }
  }
  if (!cards.length) return null;
  const { stats, learnedToday, history } = summarizeKanji(cards, index, day);
  const [studied, upcoming] = learnedToday.size ? await Promise.all([
    searchNotes(curriculum.words + ' -is:new', undefined, signal),
    searchNotes(curriculum.words + ' ' + levelTerm(level) + ' is:new -is:suspended -is:buried -deck:filtered', undefined, signal),
  ]) : [[], []];
  return {
    query, stats, target, reds, available, introduced: history.counts[0], history,
    ...relatedWords(index, learnedToday, new Set(studied), new Set(upcoming)),
  };
}
