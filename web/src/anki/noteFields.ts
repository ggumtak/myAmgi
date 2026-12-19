import anki from './generated';
import { getNotetype, getNotetypeNames } from './notetypes';
import { decodeJsonBytes, encodeJsonBytes, rpc } from './rpc';

// Shared-deck notetype ids can exceed 2^53, so they never pass through a JS number or JSON:
// SQL resolves the notetype by name and the RPC receives the original Long.
export async function notetypeByName(name: string) {
  const id = (await getNotetypeNames()).find(t => t.name === name)?.id;
  return id == null ? undefined : getNotetype(id);
}

// The note RPC is single-note only. Keep batch queries read-only and bind all values.
async function rows<T>(sql: string, args: (string | number)[]) {
  const result = await rpc('runDbCommand', anki.generic.Json, anki.generic.Json, {
    json: encodeJsonBytes({ kind: 'query', sql, args, first_row_only: false }),
  });
  return decodeJsonBytes<T[]>(result.json);
}

// prop:due=0 can round an intraday timestamp past the next study-day boundary down to zero.
export async function learningAfterRollover(cutoff: number) {
  const ids = await rows<[number]>('select id from cards where queue = 1 and due >= ?', [cutoff]);
  return new Set(ids.map(([id]) => id));
}

export async function collectionStamp() {
  const [[stamp]] = await rows<[string]>('select cast(crt as text) from col', []);
  return stamp;
}

export async function questionSource(name: string) {
  const [row] = await rows<[number, string]>(
    'select c.crt, cast(nt.id as text) from col c cross join notetypes nt where nt.name = ?', [name]);
  return row ? { collection: row[0] + '/' + row[1], name } : null;
}

// Return only index fields until the runner requests a batch. Anki note IDs
// fit the v1 journal only after an exact decimal round trip.
function safeNoteId(raw: string) {
  if (!/^[1-9]\d{0,15}$/.test(raw) || BigInt(raw) > BigInt(Number.MAX_SAFE_INTEGER)) return;
  return Number(raw);
}

export async function questionIndex(name: string, fields: readonly string[]) {
  const type = await notetypeByName(name);
  if (!type) return [];
  const ords = fields.map(field => type.fields.findIndex(f => f.name === field));
  const columns = ords.map(i => i < 0 ? "''" : 'field_at_index(flds, ?)');
  const found = await rows<[string, string, ...string[]]>(
    'select cast(id as text), tags, ' + columns.join(', ') +
    ' from notes where mid = (select id from notetypes where name = ?)', [...ords.filter(i => i >= 0), name]);
  return found.flatMap(([raw, tags, ...values]) => {
    const id = safeNoteId(raw);
    return id ? [{ id, tags, fields: Object.fromEntries(fields.map((f, i) => [f, values[i] ?? ''])) }] : [];
  });
}

export async function questionReader(name: string) {
  const type = await notetypeByName(name);
  if (!type) throw new Error('notetype missing: ' + name);
  const names = type.fields.map(f => f.name);
  return async (ids: number[]) => {
    const notes = await rows<[string, string]>(
      'select cast(id as text), flds from notes where mid = (select id from notetypes where name = ?) and id in (' + ids.map(() => '?').join(',') + ')',
      [name, ...ids]);
    return new Map(notes.flatMap(([key, raw]) => {
      const id = safeNoteId(key);
      if (!id) return [];
      const values = raw.split('\x1f');
      const fields: Record<string, string> = {};
      for (const [index, name] of names.entries()) if (name) fields[name] = values[index] ?? '';
      return [[id, fields] as const];
    }));
  };
}

// Project only the requested fields. Full vocabulary notes also contain large media fields.
export async function vocabularyFields(name: string, ordinal: number, word: number, reading: number) {
  return rows<[id: number, word: string, reading: string]>(
    `select n.id, field_at_index(n.flds, ?), case when ? < 0 then '' else field_at_index(n.flds, ?) end
     from notes n join cards c on c.nid = n.id
     where n.mid = (select id from notetypes where name = ?) and c.ord = ? order by n.id`, [word, reading, reading, name, ordinal]);
}

export async function characterCards(name: string, field: number) {
  // Anki introduced: includes non-rescheduling previews. Only a real first
  // learning grade (kind 0) counts, including after a preview on a prior day.
  return rows<[id: number, text: string, deckId: number, type: number, queue: number,
    originalDeck: number, firstGrade: number | null]>(
    `select c.id, field_at_index(n.flds, ?), c.did, c.type, c.queue, c.odid,
       case when c.type != 0 then
         (select min(r.id) from revlog r where r.cid = c.id and r.type = 0 and r.ease > 0)
       end
     from notes n join cards c on c.nid = n.id
     where n.mid = (select id from notetypes where name = ?) order by c.due, c.id`, [field, name]);
}
