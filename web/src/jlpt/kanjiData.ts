import type { DeckTreeNode } from '../anki/decks';
import { characterCards, vocabularyFields } from '../anki/noteFields';
import { getNotetype, getNotetypeNames } from '../anki/notetypes';
import { toNumber } from '../anki/rpc';
import { searchCards, searchNotes } from '../anki/search';
import { getPreferences } from '../anki/tools';
import { studyDayKey } from '../components/decks/deckListLogic';
import { deckTarget } from './data';
import { glyphs, relatedWords, summarizeKanji, vocabularyIndex, type Character, type KanjiDay } from './kanji';
import { courseQuery, curriculum, levelTerm, words } from './scope';
import { LEVELS, type Level } from './settings';

const sources = [
  { source: 'basic', name: 'JLPT 기초한자', field: 'Front', required: ['Back', 'Stroke', 'Sort'], label: '기초' },
  { source: 'book', name: 'Japanese 일본어 상용한자 무작정 따라하기', field: 'Expression',
    required: ['Unit', 'Meaning', 'Kanji Theme', 'Stroke'], label: '상용' },
] as const;

async function buildIndex(level: Level) {
  const types = await getNotetypeNames();
  async function model(name: string) {
    const mid = toNumber(types.find(t => t.name === name)?.id);
    if (!mid) return;
    const type = await getNotetype(mid);
    return { mid, fields: type.fields.map(f => f.name), templates: type.templates.map(t => t.name) };
  }
  const models = await Promise.all(sources.map(s => model(s.name)));
  const valid = sources.flatMap((s, i) => {
    const type = models[i];
    if (!type || ![s.field, ...s.required].every(f => type.fields.includes(f))) return [];
    return [{ ...s, mid: type.mid, ordinal: type.fields.indexOf(s.field) }];
  });
  if (!valid.length) return null;
  const query = '(' + valid.map(s => `"note:${s.name}"`).join(' or ') + ')';
  const wordType = await model(words);
  const template = wordType?.templates.indexOf('어휘') ?? -1;
  const word = wordType?.fields.indexOf('Word') ?? -1;
  if (!wordType || template < 0 || word < 0) return { valid, query, index: vocabularyIndex([], new Set()) };
  const next = LEVELS[LEVELS.indexOf(level) + 1];
  const [rows, ids, extra] = await Promise.all([
    vocabularyFields(wordType.mid, template, word, wordType.fields.indexOf('Reading')),
    searchNotes(courseQuery(level, 'words')),
    next ? searchNotes(curriculum.words + ' ' + levelTerm(next)) : [],
  ]);
  const following = extra.length ? { level: next, ids: new Set(extra) } : undefined;
  return { valid, query, index: vocabularyIndex(rows, new Set(ids), following) };
}

// Ratings invalidate the day snapshot. The text index survives those refreshes
// until an edit, sync, undo or goal change updates the collection revision.
let cached: { version: number; level: Level; index: ReturnType<typeof buildIndex> } | undefined;
function getIndex(version: number, level: Level) {
  if (cached?.version !== version || cached.level !== level) {
    const index = buildIndex(level);
    cached = { version, level, index };
    void index.catch(() => { if (cached?.index === index) cached = undefined; });
  }
  return cached.index;
}

export async function loadKanji(version: number, level: Level, day: string, tree: DeckTreeNode): Promise<KanjiDay | null> {
  const found = await getIndex(version, level);
  if (!found) return null;
  const { valid, query, index } = found;
  const [groups, dueIds, prefs] = await Promise.all([
    Promise.all(valid.map(s => characterCards(s.mid, s.ordinal))),
    searchCards(query + ' is:due -is:new -deck:filtered'),
    getPreferences(),
  ]);
  const hour = prefs.scheduling?.rollover ?? 4;
  const due = new Set(dueIds);
  const reviews: KanjiDay['reviews'] = { due: 0 };
  const cards: Character[] = [];
  let target: KanjiDay['target'];
  let available = 0;
  for (const [i, rows] of groups.entries()) {
    const { source, label } = valid[i];
    for (const [id, text, deckId, type, queue, originalDeck, first] of rows) {
      const chars = glyphs(text);
      if (chars.length !== 1) continue;
      cards.push({ glyph: chars[0], source, started: type !== 0, firstAt: first ?? undefined,
        firstDay: first ? studyDayKey(new Date(first), hour) : undefined });
      // Respect active custom study sessions, suspension and burial.
      if (originalDeck || queue < 0) continue;
      if (due.has(id)) {
        reviews.due++;
        reviews.target ??= deckTarget(tree, deckId, label + ' 한자');
      }
      if (type === 0 && queue === 0) {
        target ??= deckTarget(tree, deckId, label);
        if (target.deckId === deckId) available++;
      }
    }
  }
  if (!cards.length) return null;
  const { stats, learnedToday, history } = summarizeKanji(cards, index, day);
  const [studied, upcoming] = learnedToday.size ? await Promise.all([
    searchNotes(curriculum.words + ' -is:new'),
    searchNotes(curriculum.words + ' ' + levelTerm(level) + ' is:new -is:suspended -is:buried -deck:filtered'),
  ]) : [[], []];
  return {
    query, stats, reviews, target, available, introduced: history.counts[0], history,
    ...relatedWords(index, learnedToday, new Set(studied), new Set(upcoming)),
  };
}
