import { seedJlpt, seedKanji } from './jlptFixture';
import anki from '../anki/generated';
import { rpc, encodeJsonBytes } from '../anki/rpc';

// Only for disposable desktop test hosts.
export async function fastFixture(existing?: {
  base: number; renamed: number; audio: number; reverse: number; grammar: number; question: number; basic: number;
}) {
  const d = existing ?? { ...await seedJlpt(), ...await seedKanji() };
  async function insert(sql: string, args: (number | string)[] = []) {
    await rpc('runDbCommand', anki.generic.Json, anki.generic.Json, {
      json: encodeJsonBytes({ kind: 'query', sql, args, first_row_only: false }),
    });
  }
  let start = 1000000000000;
  for (const [type, size, deck, copies] of [
    ['JLPT MAX덱 어휘', 9000, d.base, 3], ['JLPT MAX덱 문법', 4300, d.grammar, 1],
    ['JLPT MAX덱 어휘문제', 7900, d.question, 1], ['JLPT 기초한자', 2650, d.basic, 1],
  ] as const) {
    await insert(`with recursive seq(i) as (select 1 union all select i+1 from seq where i<?)
      insert into notes select ?+i,'fast'||(?+i),mid,mod,usn,' jlpt::N5 ',i||flds,i,csum,flags,data
      from seq cross join (select * from notes where mid=(select id from notetypes where name=?) limit 1)`,
      [size,start,start,type]);
    for(let j=0;j<copies;j++) {
      const did = [deck,d.audio,d.reverse][j];
      await insert(`insert into cards select id+?,id,case when ? and id<=? then ? else ? end,?,0,-1,
        case when id<=? then 2 else 0 end,case when id<=? then 2 else 0 end,0,12,2500,1,0,0,0,0,0,''
        from notes where id>? and id<=?`, [j*100000, deck===d.base && !j?1:0,start+9,d.renamed,did,[0,2,3][j],
          start+(deck===d.base && !j?10:50), start+(deck===d.base && !j?10:50),start,start+size]);
    }
    start+=10000;
  }
  await insert("update notes set tags=' jlpt::N4 ' where id between 1000000000001 and 1000000000009");
  return d;
}
