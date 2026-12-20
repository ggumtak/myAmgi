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

export function previewField(values: readonly string[] | null | undefined, field: FieldItem) {
  const ord = field.ord?.val;
  return ord == null ? undefined : values?.[ord];
}
