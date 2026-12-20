import Long from 'long';
import { rows } from '../../anki/noteFields';
import { notetypeLong } from '../../anki/notetypes';
import type { FieldItem } from './notetypeItems';

// Preview needs just one note. Avoid enumerating every note of a large
// type, then sending a potentially rounded note id back to the engine.
export async function previewNote(type: string, signal: AbortSignal) {
  const notetypeId = notetypeLong(type);
  const [row] = await rows<[string, string, number, number, string, string]>(
    'select cast(id as text), guid, mod, usn, tags, flds from notes where mid = ? limit 1', [type], signal);
  if (!row) return;
  const [id, guid, mtimeSecs, usn, tags, fields] = row;
  return { id: Long.fromString(id), notetypeId, guid, mtimeSecs, usn,
    tags: tags.split(' ').filter(Boolean), fields: fields.split('\u001f') };
}

// renderUncommittedCard takes a draft template, but resolves field names on
// the stored type. A deletion must leave a gap until the new schema is saved.
export function previewFields(values: readonly string[] | null | undefined, stored: readonly FieldItem[], draft: readonly FieldItem[]) {
  const kept = new Set(draft.map(field => field.ord?.val));
  return stored.map((_, index) => kept.has(index) ? values?.[index] ?? '' : '');
}
