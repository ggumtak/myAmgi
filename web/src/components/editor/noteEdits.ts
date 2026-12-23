import type { AnkiTypes } from '../../anki/generated';

type Note = AnkiTypes.notes.Note.$Properties;

// A sync can change the note while it is open here. Save only what was edited on this
// screen and keep the rest as it is stored now. For a field changed on both sides the
// edit made here wins, as it did before.
export function applyEdits(opened: Note, edited: Note, stored: Note): Note {
  const before = opened.fields ?? [];
  const now = stored.fields ?? [];
  const mine = edited.fields ?? [];
  if (String(opened.notetypeId) !== String(stored.notetypeId) || now.length !== mine.length) return edited;
  const had = new Set(opened.tags ?? []);
  const kept = new Set(edited.tags ?? []);
  const tags = (stored.tags ?? []).filter(tag => !had.has(tag) || kept.has(tag));
  for (const tag of kept) if (!had.has(tag) && !tags.includes(tag)) tags.push(tag);
  return { ...stored, fields: mine.map((field, i) => field === (before[i] ?? '') ? now[i] : field), tags };
}
