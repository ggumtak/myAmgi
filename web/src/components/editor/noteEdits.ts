import type { AnkiTypes } from '../../anki/generated';

type Note = AnkiTypes.notes.Note.$Properties;

// A sync can change the note while it is open here. Save only what was edited on this
// screen and keep the rest as it is stored now. For a field changed on both sides the
// edit made here wins, as it did before. `sent` holds what this screen already tried to
// save: it may be stored, so taking such an edit back is an edit too.
export function applyEdits(opened: Note, edited: Note, stored: Note, sent: Note[] = []): Note {
  const now = stored.fields ?? [];
  const mine = edited.fields ?? [];
  if (String(opened.notetypeId) !== String(stored.notetypeId) || now.length !== mine.length) return edited;
  const versions = [opened, ...sent];
  const same = (value: (note: Note) => unknown) => versions.every(v => value(v) === value(edited));
  const has = (tag: string) => (note: Note) => (note.tags ?? []).includes(tag);
  const tags = [...new Set([...(stored.tags ?? []), ...(edited.tags ?? [])])]
    .filter(tag => has(tag)(same(has(tag)) ? stored : edited));
  return { ...stored, fields: mine.map((field, i) => same(v => v.fields?.[i] ?? '') ? now[i] : field), tags };
}

/** The engine stores composed text and sorted tags. */
export function sameNote(a: Note, b: Note) {
  const key = (n: Note) => JSON.stringify([String(n.notetypeId), n.fields ?? [], [...(n.tags ?? [])].sort()]).normalize('NFC');
  return key(a) === key(b);
}
