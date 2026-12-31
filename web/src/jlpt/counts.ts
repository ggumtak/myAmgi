import type { DeckTreeNode } from '../anki/decks';
import { rows } from '../anki/noteFields';
import { groupsFor, words, grammar, questions, kanjiTypes } from './scope';
import { LEVELS, type Level } from './settings';
import { WINDOW, type CourseDay, type ProgressRow } from './plan';
import type { Bucket, timing } from './reviewQueue';

type Clock = Awaited<ReturnType<typeof timing>>;
export const levelSql = 'case ' + LEVELS.map(l =>
  `when instr(upper(n.tags),' JLPT::${l} ') or instr(upper(n.tags),' ${l} ')
    or instr(char(31)||upper(d.name)||char(31),char(31)||'${l}'||char(31)) then '${l}'`).join(' ') + " else '' end";
// The field comes last: reading it loads the whole note.
const basic = `(instr(lower(n.tags),' grammar::basic ') or
  (d.name like '%'||char(31)||'문법'||char(31)||'N_'||'%' and d.name not like '%종합%문법%'
   and not instr(lower(n.tags),' grammar::')) or
  field_at_index(n.flds,(select ord from fields where ntid=n.mid and name='IsBasic'))='1')`;
// Shared-deck templates carry megabytes of HTML and CSS in their config blob.
// Joining the table per card reads those overflow pages for every row (over a
// minute on a 40k-card collection, with the engine lock held), so copy the
// three small columns once.
export const templateNames = 'tpl as materialized (select ntid,ord,name from templates)';

// The engine treats commands without a leading SELECT as writes and clears
// undo history. Keep the outer SELECT even when using a read-only CTE.
// Steps carried over from yesterday were never among today's due reviews, so they are counted apart.
// A step that ran past the end of its own day became a due review instead.
// Only due or rated cards need a tier. Include non-JLPT cards in the deck
// totals so the UI can disclose unavoidable mixed queues.
export function readBuckets(clock: Clock, signal?: AbortSignal, query = rows) {
  const now = Math.floor(Date.now()/1000);
  return query<Bucket>(`select * from (with ${templateNames}, rated as materialized (
    select cid from revlog where id>=? and ease>0 and type in (0,1,2)
    group by cid having min(type)>0 or exists(select 1 from revlog old where old.cid=revlog.cid and old.id<? and old.ease>0)
  ), carried as materialized (
    select cid from (select cid,
      (select lastIvl from revlog f where f.cid=rated.cid and f.id>=? and f.ease>0 and f.type in (0,1,2) order by f.id limit 1) as before,
      (select -ivl*1000 from revlog o where o.cid=rated.cid and o.id<? and o.ease>0 order by o.id desc limit 1) as step,
      (select max(id) from revlog o where o.cid=rated.cid and o.id<? and o.ease>0) as last from rated)
    where before<0 and step between 1000 and 86399000 and last+step<? and (?-1-last)/86400000=(?-1-last-step)/86400000
  ), classified as materialized (
    select c.id, c.did, c.due, c.queue, case when nt.name=? then 'basic' when nt.name=? then 'book'
      when nt.name=? then 'questions'
      when nt.name not in (?,?) then ''
      when t.name='음성' then 'audio' when t.name like '%한국어%일본어%' then 'reverse'
      when nt.name=? and t.name='어휘' then 'words'
      when nt.name=? and ${basic} then 'grammar' else 'other' end as kind,
      case when nt.name in (?,?) then ''
        when nt.name=? and (${levelSql})='' then upper(field_at_index(n.flds,
          (select ord from fields where ntid=n.mid and name='JLPT')))
        else ${levelSql} end as level,
      c.id in rated as ratedToday, c.id in carried as carriedToday, case when c.queue in (2,3) and c.due<=? then 1
        when c.queue=1 and c.due<=? then 2
        when c.queue=1 and c.due<? then 3
        when c.queue in (-2,-3) and c.type!=0 and (c.due<=? or (c.due>100000000 and c.due<?)) then 4
        when c.id in rated then 5 end as state
    from cards c join notes n on n.id=c.nid join notetypes nt on nt.id=n.mid
    join decks d on d.id=c.did left join tpl t on t.ntid=n.mid and t.ord=c.ord
    where c.odid=0 and c.queue!=-1 and
      ((c.queue in (2,3,-2,-3) and c.due<=?) or (c.queue in (1,-2,-3) and c.due<?) or c.id in rated)
  ) select cast(did as text),kind,level,sum(state=1),sum(state=2),sum(state=3),sum(state=4),sum(state=5),min(case when state=3 then due end),sum(ratedToday),
    sum(state=1 and queue=3),group_concat(case when state in (2,3) then id||':'||due end),
    sum(carriedToday)
    from classified where state is not null group by did,kind,level)`,
    [clock.start,clock.start,...Array<number>(6).fill(clock.start),kanjiTypes.basic,kanjiTypes.book,questions,words,grammar,words,grammar,
      kanjiTypes.basic,kanjiTypes.book,questions,clock.today,now,clock.cutoff,clock.today,clock.cutoff,clock.today,clock.cutoff],signal);
}

type Totals = [course: string, level: string, extra: number, did: string, total: number, fresh: number,
  available: number, suspended: number, suspendedNew: number, learning: number, mature: number,
  introduced: number, today: number, dates: string | null];

export async function courses(level: Level, clock: Clock, tree: DeckTreeNode,
  target: (root: DeckTreeNode, did: number, label: string) => CourseDay['target'], signal?: AbortSignal, savedAt = 0, query = rows) {
  const since = new Date(clock.start);
  since.setDate(since.getDate() - WINDOW + 1);
  // Unlike the due buckets this scan includes every new card. Build the two
  // eligible (type, ordinal) sets once, keeping both parts of the key in SQL.
  // Thousands of cards share a few tags and decks. Count those together and work out
  // the level of each group, not of each card.
  const read = (wordType: string, grammarType: string) => query<Totals>(`select * from (with ${templateNames}, recent as materialized (
    select cid,min(id) as first, group_concat(distinct cast((?-id)/86400000 as integer)) as days,
      min(type)=0 and not exists(select 1 from revlog old where old.cid=revlog.cid and old.id<? and old.ease>0) as introduced
    from revlog where id>=? and ease>0 and type in (0,1,2) group by cid
  ), grouped as materialized (
    select n.mid, n.tags, c.did, count(*) as total, sum(type=0) as fresh, sum(queue=0 and odid=0) as available,
      sum(queue=-1) as suspended, sum(queue=-1 and type=0) as suspendedNew,
      sum(queue!=-1 and type in (1,3)) as learning, sum(queue!=-1 and type=2 and ivl>=21) as mature,
      sum(introduced and first>=?) as introduced, sum(introduced and first>=?) as today, group_concat(distinct days) as days
    from cards c join notes n on n.id=c.nid join decks d on d.id=c.did left join recent r on r.cid=c.id
    where (n.mid,c.ord) in (select ntid,ord from tpl
        where ntid=(select id from notetypes where name=?) and name='어휘')
      or ((n.mid,c.ord) in (select ntid,ord from tpl
        where ntid=(select id from notetypes where name=?) and name!='음성' and name not like '%한국어%일본어%')
        and ${basic})
    group by n.mid,n.tags,c.did
  ), course as materialized (
    select case when n.mid=(select id from notetypes where name=?) then 'words' else 'grammar' end as course,
      ${levelSql} as level,
      instr(char(31)||upper(d.name),char(31)||'N5'||char(31))>0 as extra, n.*
    from grouped n join decks d on d.id=n.did
  ) select course,level,extra,cast(did as text),sum(total),sum(fresh),sum(available),
    sum(suspended),sum(suspendedNew),sum(learning),sum(mature),
    total(introduced),total(today),group_concat(distinct days)
    from course where level!='' group by course,level,extra,did order by did)`,
    [clock.cutoff*1000-1,since.getTime(),since.getTime(),savedAt,clock.start,wordType,grammarType,words],signal);
  const failed = new Set<string>();
  const data = await read(words,grammar).catch(async error => {
    if (query !== rows && error instanceof Error && ['DeadlineError', 'ReadTimeoutError'].includes(error.name)) throw error;
    signal?.throwIfAborted();
    // Isolate a malformed source without penalizing the normal batched read.
    const [vocab, rules] = await Promise.allSettled([read(words,''), read('',grammar)]);
    if (vocab.status === 'rejected') failed.add('words');
    if (rules.status === 'rejected') failed.add('grammar');
    return [...(vocab.status === 'fulfilled' ? vocab.value : []), ...(rules.status === 'fulfilled' ? rules.value : [])];
  });
  const days = new Set<string>();
  const progress: ProgressRow[] = [];
  function count(course: 'words' | 'grammar') {
    const result: CourseDay = { introduced: 0 };
    for (const group of groupsFor(level, course)) {
      const {label} = group;
      const counts = { unseen: 0, learning: 0, review: 0, mature: 0, suspended: 0 };
      const row = { course, label, started: 0, remaining: 0, introduced: 0, counts };
      for (const [kind,l,extra,did,total,fresh,available,suspended,suspendedNew,learning,mature,introduced,today,dates] of data) {
        if (kind!==course || l!==group.level || (kind==='words' && l==='N5' && !!extra!==label.endsWith('추가'))) continue;
        if (dates) for (const day of dates.split(',')) days.add(day);
        row.started+=total-fresh;
        row.remaining+=fresh-suspendedNew;
        row.introduced+=introduced;
        counts.unseen+=fresh-suspendedNew;
        counts.suspended+=suspended;
        counts.learning+=learning;
        counts.mature+=mature;
        counts.review+=total-fresh-suspended+suspendedNew-learning-mature;
        result.introduced+=today;
        if (available) {
          const choice = target(tree,Number(did),label);
          if (!choice) { failed.add(course); continue; }
          (result.targets ??= []).push({ ...choice, available });
          if (!result.target || (!result.target.newCount && choice.newCount)) {
            result.target = choice;
            result.available = available;
          }
        }
      }
      progress.push(row);
    }
    return result;
  }
  const elapsed = Math.max(0, Math.floor((clock.cutoff * 1000 - 1 - savedAt) / 86400000));
  return { failed, today: { words: count('words'), grammar: count('grammar') }, progress: { rows: progress, days: days.size, ...(savedAt ? { elapsed } : {}) } };
}
