import anki from './generated';
import { getNotetype } from './notetypes';
import { decodeJsonBytes, encodeJsonBytes, rpc } from './rpc';

// The note RPC is single-note only. Keep batch queries read-only and bind all values.
async function rows<T>(sql: string, args: (string | number)[]) {
  const result = await rpc('runDbCommand', anki.generic.Json, anki.generic.Json, {
    json: encodeJsonBytes({ kind: 'query', sql, args, first_row_only: false }),
  });
  return decodeJsonBytes<T[]>(result.json);
}

export async function questionSource(name: string) {
  const [row] = await rows<[number, number]>(
    'select c.crt, nt.id from col c cross join notetypes nt where nt.name = ?', [name]);
  return row ? { collection: row[0] + '/' + row[1], mid: row[1] } : null;
}

export async function questionReader(mid: number) {
  const names = (await getNotetype(mid)).fields.map(f => f.name);
  return async (ids: number[]) => {
    const notes = await rows<[number, string]>(
      'select id, flds from notes where mid = ? and id in (' + ids.map(() => '?').join(',') + ')',
      [mid, ...ids]);
    return new Map(notes.map(([id, raw]) => {
      const values = raw.split('\x1f');
      const fields: Record<string, string> = {};
      for (const [index, name] of names.entries()) if (name) fields[name] = values[index] ?? '';
      return [id, fields];
    }));
  };
}

// Project only the requested fields. Full vocabulary notes also contain large media fields.
export async function vocabularyFields(mid: number, ordinal: number, word: number, reading: number) {
  return rows<[id: number, word: string, reading: string]>(
    `select n.id, field_at_index(n.flds, ?), case when ? < 0 then '' else field_at_index(n.flds, ?) end
     from notes n join cards c on c.nid = n.id
     where n.mid = ? and c.ord = ? order by n.id`, [word, reading, reading, mid, ordinal]);
}

export async function characterCards(mid: number, field: number) {
  // Anki introduced: includes non-rescheduling previews. Only a real first
  // learning grade (kind 0) counts, including after a preview on a prior day.
  return rows<[id: number, text: string, deckId: number, type: number, queue: number,
    originalDeck: number, firstGrade: number | null]>(
    `select c.id, field_at_index(n.flds, ?), c.did, c.type, c.queue, c.odid,
       case when c.type != 0 then
         (select min(r.id) from revlog r where r.cid = c.id and r.type = 0 and r.ease > 0)
       end
     from notes n join cards c on c.nid = n.id
     where n.mid = ? order by c.due, c.id`, [field, mid]);
}
