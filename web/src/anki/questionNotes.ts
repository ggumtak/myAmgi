import anki from './generated';
import { getNotetype } from './notetypes';
import { decodeJsonBytes, encodeJsonBytes, rpc } from './rpc';

// The note RPC is single-note only. Keep both batch queries read-only and bind all values.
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
