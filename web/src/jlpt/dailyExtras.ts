import { optionalRead } from './optionalRead';
import { rows, questionSource } from '../anki/noteFields';
import type { DeckTreeNode } from '../anki/decks';
import { deckTarget, findDeck, subtree } from './deckTarget';
import { glyphs, relatedWords, summarizeKanji, vocabularyIndex, type Character, type KanjiDay } from './kanji';
import { grammar, questions, kanjiTypes, levelsThrough, words } from './scope';
import { readLog } from './questions/storage';
import { vocabularyTypes } from './questions/types';
import { levelSql } from './counts';
import type { Level } from './settings';
import { studyDayKey } from '../components/decks/deckListLogic';
import type { timing } from './reviewQueue';

type Clock = Awaited<ReturnType<typeof timing>>;

// Today's quota needs neither the full word index nor the next level.
export async function kanjiQuota(tree: DeckTreeNode, day: string, clock: Clock, signal: AbortSignal) {
  const hour = new Date(clock.start).getHours();
  const data = await rows<[string,string,string,number,number,number,number | null]>(
    `select nt.name,field_at_index(n.flds,f.ord),cast(c.did as text),c.type,c.queue,c.odid!=0,
       case when c.type!=0 then (select min(id) from revlog where cid=c.id and type=0 and ease>0) end
     from notetypes nt join fields f on f.ntid=nt.id join notes n on n.mid=nt.id join cards c on c.nid=n.id
     where (nt.name=? and f.name='Front') or (nt.name=? and f.name='Expression')
     order by nt.name=? desc,c.due,c.id`, [kanjiTypes.basic,kanjiTypes.book,kanjiTypes.basic],signal);
  const cards: Character[] = [];
  let target: KanjiDay['target'];
  const choices = new Map<number, NonNullable<KanjiDay['targets']>[number]>();
  let available = 0;
  for (const [name, text, id, type, queue, filtered, first] of data) {
    const chars = glyphs(text);
    if (chars.length !== 1) continue;
    const basic = name === kanjiTypes.basic;
    const firstDay = first ? studyDayKey(new Date(first), hour) : undefined;
    cards.push({ glyph: chars[0], source: basic ? 'basic' : 'book', suspended: queue === -1, started: type!==0, firstDay, firstAt:first ?? undefined });
    if (!queue && !type && !filtered) {
      const did = Number(id);
      let choice = choices.get(did);
      if (!choice) {
        const candidate = deckTarget(tree,did,basic ? '기초' : '상용');
        if (!candidate) continue;
        const deck = findDeck(tree, did);
        choice = { ...candidate, available: 0, ...(deck && { before: subtree(deck) }) };
        choices.set(did, choice);
        if (!target || (!target.newCount && choice.newCount)) {
          target = candidate;
          available = 0;
        }
      }
      choice.available++;
      if (target?.deckId === did) available++;
    }
  }
  if (!cards.length) return null;
  const { stats, history, learnedToday } = summarizeKanji(cards, vocabularyIndex([], new Set()), day);
  const base: KanjiDay = { stats, history, target, available, targets: [...choices.values()], introduced: history.counts[0], query: '',
    related: [], upcoming: 0 };
  return { base, learnedToday };
}

export async function dailyKanji(tree: DeckTreeNode, day: string, clock: Clock, level: Level, signal: AbortSignal) {
  const quota = await kanjiQuota(tree, day, clock, signal);
  // optionalRead reserves null for failure. No recognized kanji is a
  // successful quota read with no kanji task for Today.
  if (!quota) return undefined;
  const { base, learnedToday } = quota;
  return { ...base, enrichment: learnedToday.size
    ? optionalRead(s => dailyWords(learnedToday, level, s)) : undefined };
}

async function dailyWords(learnedToday: Set<string>, level: Level, signal: AbortSignal) {
  // Only return words containing a glyph actually learned today.
  const matches = await rows<[string,string,string,number,number]>(`select cast(n.id as text),field_at_index(n.flds,f.ord),
    coalesce(field_at_index(n.flds,r.ord),''), c.type!=0,
    c.queue=0 and c.odid=0 and (${levelSql})=?
    from notetypes nt join fields f on f.ntid=nt.id and f.name='Word'
    left join fields r on r.ntid=nt.id and r.name='Reading'
    join notes n on n.mid=nt.id join cards c on c.nid=n.id join decks d on d.id=c.did
    where nt.name=? and c.ord=(select ord from templates where ntid=(select id from notetypes where name=?) and name='어휘')
      and field_at_index(n.flds,f.ord) glob ? order by n.id`,
    [level, words, words, '*[' + [...learnedToday].join('') + ']*'], signal);
  const index = vocabularyIndex(matches.map(([id,word,reading]) => [id,word,reading]), new Set());
  const studied = new Set(matches.filter(m => m[3]).map(m => m[0]));
  const upcoming = new Set(matches.filter(m => m[4]).map(m => m[0]));
  return relatedWords(index, learnedToday, studied, upcoming);
}

export async function dailyQuestions(level: Level, signal: AbortSignal, journal = readLog) {
  const levels = levelsThrough(level);
  const source = await questionSource(questions, grammar, signal, {
    sql: `select 1 from notetypes nt join notes n on n.mid=nt.id
      join fields f on f.ntid=nt.id and f.name=case when nt.name=? then 'JLPT' else 'Level' end
      join fields k on k.ntid=nt.id and k.name=case when nt.name=? then 'QuestionType' else 'UnitID' end
      where nt.name in (?,?) and field_at_index(n.flds,f.ord) in (${levels.map(()=>'?')})
      and (field_at_index(n.flds,k.ord) in (${vocabularyTypes.map(()=>'?')})
        or (nt.name=? and (field_at_index(n.flds,k.ord) glob 'form-gr-*'
          or field_at_index(n.flds,k.ord) glob 'arrangement-gr-*' or field_at_index(n.flds,k.ord) glob 'passage-blank-*')))
      limit 1`,
    args: [questions, questions, questions, grammar, ...levels, ...vocabularyTypes, grammar],
  });
  if (!source) return null;
  return { available: source.available, log: await journal(source.collection, signal) };
}
