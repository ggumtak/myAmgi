import anki from './generated';
import { decodeJsonBytes, encodeJsonBytes, rpc } from './rpc';

export type NotetypeShape = { fields: { name: string }[]; templates: { name: string }[] };

// Field and template names in ordinal order, which is all the JLPT readers use. One small read by
// name: the full notetype RPC carries every template and the CSS (megabytes in shared decks) and
// needed the name list first. Nothing is cached, so an edit or sync shows on the next call and
// ordinals are never stale. Shared-deck notetype ids can exceed 2^53, so they never leave SQL.
export async function notetypeByName(name: string, signal?: AbortSignal): Promise<NotetypeShape | undefined> {
  const found = await rows<[kind: number, ord: number, name: string]>(
    `select 0, ord, name from fields where ntid = (select id from notetypes where name = ?)
     union all select 1, ord, name from templates where ntid = (select id from notetypes where name = ?)
     order by 1, 2`, [name, name], signal);
  const shape: NotetypeShape = { fields: [], templates: [] };
  for (const [kind, ord, label] of found) {
    const list = kind === 0 ? shape.fields : shape.templates;
    // Callers use the array index as the engine ordinal. Compacting a gap
    // would silently read the wrong field or another card template.
    if (ord !== list.length) throw new Error('Invalid notetype ordinal');
    list.push({ name: label });
  }
  return shape.fields.length ? shape : undefined;
}

// The note RPC is single-note only. Keep batch queries read-only and bind all values.
export async function rows<T>(sql: string, args: (string | number)[], signal?: AbortSignal) {
  const result = await rpc('runDbCommand', anki.generic.Json, anki.generic.Json, {
    json: encodeJsonBytes({ kind: 'query', sql, args, first_row_only: false }),
  }, signal, { read: /^\s*select\b/i.test(sql) });
  return decodeJsonBytes<T[]>(result.json);
}

// Keep note IDs as decimal text, including in the bound IN list. Only read
// large rendered examples for a small batch of already selected notes.
export async function wordRows(name: string, template: string, levels: readonly string[],
  request: 'recent' | { glyph: string } | { ids: string[] }, signal?: AbortSignal) {
  const type = await notetypeByName(name, signal);
  const ord = type?.templates.findIndex(t => t.name === template) ?? -1;
  if (!type || ord < 0) return [];
  const args: (string | number)[] = [];
  function field(key: string) {
    const index = type!.fields.findIndex(f => f.name === key);
    if (index < 0) return "''";
    args.push(index);
    return 'field_at_index(n.flds, ?)';
  }
  const recent = request === 'recent';
  const sheet = !recent && 'glyph' in request;
  if (recent && !['WordAudioFile', 'ExamplesRendered', 'Reading', 'Meaning'].every(k => type.fields.some(f => f.name === k))) return [];
  const columns = recent ? [
    '(select max(id) from revlog where cid = c.id and ease > 0 and type in (0,1,2,3))',
    '(select max(id) from revlog where cid = c.id and ease > 0 and (type = 0 or (type in (1,3) and ease = 1)))',
  ] : ['0', '0'];
  const fields = recent ? [] : ['Word', 'Reading', 'Meaning', 'WordAudioFile', sheet ? 'KanjiDetails' : 'ExamplesRendered'];
  columns.push(...fields.map(field));
  args.push(name, ord);
  const level = field('JLPT');
  args.push(...levels);
  let filter = 'c.type != 0';
  if (sheet) {
    const matches = (key: string) => {
      const column = field(key);
      args.push(request.glyph);
      return `instr(${column}, ?)`;
    };
    filter = `(${matches('Word')} or ${matches('KanjiDetails')} or length(${field('KanjiDetails')}) <= 1)`;
  } else if (!recent) {
    if (!request.ids.length) return [];
    filter = 'n.id in (' + request.ids.map(() => '?').join(',') + ')';
    args.push(...request.ids);
  }
  const result = await rows<[string, number, number | null, number | null, ...string[]]>(
    `select cast(n.id as text), c.type, ${columns.join(', ')} from notes n join cards c on c.nid=n.id
     where n.mid=(select id from notetypes where name=?) and c.ord=? and ${level} in (${levels.map(() => '?').join(',')}) and ${filter}`, args, signal);
  return result.map(([id, status, last, priority, ...values]) => ({ id, started: status !== 0,
    last: last ?? 0, priority: priority ?? 0, fields: Object.fromEntries(fields.map((k, i) => [k, values[i] ?? ''])) }));
}

/** Fields of the words already started and not suspended, for notes whose `within` field contains `part`. IDs stay decimal text. */
export async function startedRows(name: string, template: string, levels: readonly string[], wanted: readonly string[],
  within: string, part: string, signal?: AbortSignal) {
  const type = await notetypeByName(name, signal);
  const ord = type?.templates.findIndex(t => t.name === template) ?? -1;
  const index = (key: string) => type!.fields.findIndex(f => f.name === key);
  if (!type || ord < 0 || [...wanted, within, 'JLPT'].some(key => index(key) < 0)) return [];
  const result = await rows<[string, ...string[]]>(
    `select cast(n.id as text), ${wanted.map(() => 'field_at_index(n.flds, ?)').join(', ')} from cards c cross join notes n
     where c.type!=0 and c.queue!=-1 and n.id=c.nid and n.mid=(select id from notetypes where name=?) and c.ord=?
       and field_at_index(n.flds, ?) in (${levels.map(() => '?').join(',')}) and instr(field_at_index(n.flds, ?), ?)>0`,
    [...wanted.map(index), name, ord, index('JLPT'), ...levels, index(within), part], signal);
  return result.map(([id, ...values]) => ({ id, fields: Object.fromEntries(wanted.map((key, i) => [key, values[i] ?? ''])) }));
}

/** Some of the words already started and not suspended, by chance. */
export async function startedIds(name: string, template: string, count: number, signal?: AbortSignal) {
  const ord = (await notetypeByName(name, signal))?.templates.findIndex(t => t.name === template) ?? -1;
  return ord < 0 ? [] : (await rows<[string]>(
    `select cast(n.id as text) from cards c cross join notes n
     where c.type!=0 and c.queue!=-1 and n.id=c.nid and n.mid=(select id from notetypes where name=?)
       and c.ord=? order by random() limit ?`, [name, ord, count], signal)).map(([id]) => id);
}

export async function collectionStamp(signal?: AbortSignal) {
  const [[stamp]] = await rows<[string]>('select cast(crt as text) from col', [], signal);
  return stamp;
}

// Preserve the v1 journal key even when both types exist. Today's availability
// probe uses the same snapshot, without a second trip through the engine.
export async function questionSource(primary: string, fallback: string, signal?: AbortSignal,
  probe?: { sql: string; args: string[] }) {
  const [row] = await rows<[string | null, number]>(
    `select crt||'/'||coalesce((select id from notetypes where name=?),
      (select id from notetypes where name=?)), ${probe ? 'exists(' + probe.sql + ')' : '0'} from col`,
    [primary, fallback, ...(probe?.args ?? [])], signal);
  return row?.[0] ? { collection: row[0], available: !!row[1] } : null;
}

// Return only index fields until the runner requests a batch. Anki note IDs
// fit the v1 journal only after an exact decimal round trip.
function safeNoteId(raw: string) {
  if (!/^[1-9]\d{0,15}$/.test(raw) || BigInt(raw) > BigInt(Number.MAX_SAFE_INTEGER)) return;
  return Number(raw);
}

export async function questionIndex(name: string, fields: readonly string[], signal?: AbortSignal) {
  const type = await notetypeByName(name, signal);
  if (!type) return [];
  const ords = fields.map(field => type.fields.findIndex(f => f.name === field));
  const columns = ords.map(i => i < 0 ? "''" : 'field_at_index(flds, ?)');
  const found = await rows<[string, string, ...string[]]>(
    'select cast(id as text), tags, ' + columns.join(', ') +
    ' from notes where mid = (select id from notetypes where name = ?)', [...ords.filter(i => i >= 0), name], signal);
  return found.flatMap(([raw, tags, ...values]) => {
    const id = safeNoteId(raw);
    return id ? [{ id, tags, fields: Object.fromEntries(fields.map((f, i) => [f, values[i] ?? ''])) }] : [];
  });
}

export async function questionReader(name: string, signal?: AbortSignal) {
  const type = await notetypeByName(name, signal);
  if (!type) throw new Error('notetype missing: ' + name);
  const names = type.fields.map(f => f.name);
  return async (ids: number[]) => {
    const notes = await rows<[string, string]>(
      'select cast(id as text), flds from notes where mid = (select id from notetypes where name = ?) and id in (' + ids.map(() => '?').join(',') + ')',
      [name, ...ids], signal);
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
export async function vocabularyFields(name: string, ordinal: number, word: number, reading: number, signal?: AbortSignal) {
  return rows<[id: string, word: string, reading: string]>(
    `select cast(n.id as text), field_at_index(n.flds, ?), case when ? < 0 then '' else field_at_index(n.flds, ?) end
     from notes n join cards c on c.nid = n.id
     where n.mid = (select id from notetypes where name = ?) and c.ord = ? order by n.id`, [word, reading, reading, name, ordinal], signal);
}

export async function characterCards(name: string, field: number, signal?: AbortSignal) {
  // Anki introduced: includes non-rescheduling previews. Only a real first
  // learning grade (kind 0) counts, including after a preview on a prior day.
  return rows<[text: string, deckId: string, type: number, queue: number,
    filtered: number, firstGrade: number | null]>(
    `select field_at_index(n.flds, ?), cast(c.did as text), c.type, c.queue, c.odid!=0,
       case when c.type != 0 then
         (select min(r.id) from revlog r where r.cid = c.id and r.type = 0 and r.ease > 0)
       end
     from notes n join cards c on c.nid = n.id
     where n.mid = (select id from notetypes where name = ?) order by c.due, c.id`, [field, name], signal);
}
