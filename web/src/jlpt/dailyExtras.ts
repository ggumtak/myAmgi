import { rows, questionSource } from '../anki/noteFields';
import type { DeckTreeNode } from '../anki/decks';
import { deckTarget } from './deckTarget';
import { glyphs, relatedWords, summarizeKanji, vocabularyIndex, type Character, type KanjiDay } from './kanji';
import { grammar, questions, kanjiTypes, levelsThrough, words } from './scope';
import { readLog } from './questions/storage';
import { vocabularyTypes } from './questions/types';
import { levelSql } from './counts';
import type { Level } from './settings';
import { studyDayKey } from '../components/decks/deckListLogic';
import { addReds } from './plan';
import type { timing } from './reviewQueue';

type Clock = Awaited<ReturnType<typeof timing>>;

// Today's quota needs neither the full word index nor the next level.
export async function kanjiQuota(tree: DeckTreeNode, day: string, clock: Clock, signal: AbortSignal) {
  const hour = new Date(clock.start).getHours();
  const data = await rows<[string,string,number,number,number,number,number | null,number]>(
    `select nt.name,field_at_index(n.flds,f.ord),c.did,c.type,c.queue,c.odid,
       case when c.type!=0 then (select min(id) from revlog where cid=c.id and type=0 and ease>0) end, c.due
     from notetypes nt join fields f on f.ntid=nt.id join notes n on n.mid=nt.id join cards c on c.nid=n.id
     where (nt.name=? and f.name='Front') or (nt.name=? and f.name='Expression')
     order by nt.name=? desc,c.due,c.id`, [kanjiTypes.basic,kanjiTypes.book,kanjiTypes.basic],signal);
  const cards: Character[] = [];
  let target: KanjiDay['target'];
  let reds: KanjiDay['reds'];
  let available = 0;
  for (const [name, text, did, type, queue, original, first, due] of data) {
    const chars = glyphs(text);
    if (chars.length !== 1) continue;
    const basic = name === kanjiTypes.basic;
    const firstDay = first ? studyDayKey(new Date(first), hour) : undefined;
    if (!original && queue === 1 && due < clock.cutoff && firstDay === day) reds = addReds(reds, did, 1);
    cards.push({ glyph: chars[0], source: basic ? 'basic' : 'book', suspended: queue === -1, started: type!==0, firstDay, firstAt:first ?? undefined });
    if (!queue && !type && !original) {
      if (!target || (!target.newCount && target.deckId !== did)) {
        const candidate = deckTarget(tree,did,basic ? '기초' : '상용');
        if (!target || candidate.newCount) { target = candidate; available = 0; }
      }
      if (target.deckId===did) available++;
    }
  }
  if (!cards.length) return null;
  const { stats, history, learnedToday } = summarizeKanji(cards, vocabularyIndex([], new Set()), day);
  const base: KanjiDay = { stats, history, target, reds, available, introduced: history.counts[0], query: '',
    related: [], upcoming: 0 };
  return { base, learnedToday };
}

export async function dailyKanji(tree: DeckTreeNode, day: string, clock: Clock, level: Level, signal: AbortSignal) {
  const quota = await kanjiQuota(tree, day, clock, signal);
  if (!quota) return null;
  const { base, learnedToday } = quota;
  if (!learnedToday.size) return base;
  // Only return words containing a glyph actually learned today.
  const matches = await rows<[number,string,string,number,number]>(`select n.id,field_at_index(n.flds,f.ord),
    coalesce(field_at_index(n.flds,r.ord),''), c.type!=0,
    c.queue=0 and c.odid=0 and (${levelSql})=?
    from notetypes nt join fields f on f.ntid=nt.id and f.name='Word'
    left join fields r on r.ntid=nt.id and r.name='Reading'
    join notes n on n.mid=nt.id join cards c on c.nid=n.id join decks d on d.id=c.did
    where nt.name=? and c.ord=(select ord from templates where ntid=nt.id and name='어휘') and field_at_index(n.flds,f.ord) glob ? order by n.id`,
    [level, words, '*[' + [...learnedToday].join('') + ']*'], signal);
  const index = vocabularyIndex(matches.map(([id,word,reading]) => [id,word,reading]), new Set());
  const studied = new Set(matches.filter(m => m[3]).map(m => m[0]));
  const upcoming = new Set(matches.filter(m => m[4]).map(m => m[0]));
  return { ...base, ...relatedWords(index, learnedToday, studied, upcoming) };
}

export async function dailyQuestions(level: Level, signal: AbortSignal) {
  const source = await questionSource(questions,signal) ?? await questionSource(grammar,signal);
  if (!source) return null;
  const levels = levelsThrough(level);
  const [match,log] = await Promise.all([
    rows<[number]>(`select 1 from notetypes nt join notes n on n.mid=nt.id
      join fields f on f.ntid=nt.id and f.name=case when nt.name=? then 'JLPT' else 'Level' end
      join fields k on k.ntid=nt.id and k.name=case when nt.name=? then 'QuestionType' else 'UnitID' end
      where nt.name in (?,?) and field_at_index(n.flds,f.ord) in (${levels.map(()=>'?')})
      and (field_at_index(n.flds,k.ord) in (${vocabularyTypes.map(()=>'?')})
        or (nt.name=? and (field_at_index(n.flds,k.ord) glob 'form-gr-*'
          or field_at_index(n.flds,k.ord) glob 'arrangement-gr-*' or field_at_index(n.flds,k.ord) glob 'passage-blank-*')))
      limit 1`,[questions,questions,questions,grammar,...levels,...vocabularyTypes,grammar],signal),
    readLog(source.collection, signal),
  ]);
  return { available: !!match.length, log };
}
