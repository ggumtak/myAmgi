// Unsaved notes, kept in this browser only: nothing here reaches the collection or a sync.
import * as anki from '../../anki';
import type { AnkiTypes } from '../../anki/generated';

type Note = AnkiTypes.notes.Note.$Properties;

const PREFIX = 'amgi.noteDraft.v1.';
export const MAX_DRAFTS = 5;
export const MAX_DRAFT_CHARS = 128 * 1024;
const MAX_AGE_MS = 30 * 86_400_000;
const DATA_IMAGE = /<img\b[^>]*\bsrc\s*=\s*["']?data:[^>]*>/gi;

export interface NoteDraft {
  id: string;
  /** 0 for a note that was never added. */
  noteId: number;
  notetypeId: string;
  /** 0 when unchanged. */
  deckId: number;
  /** null for a field that was not edited, or could not be kept. */
  fields: (string | null)[];
  /** null when unchanged. */
  tags: string[] | null;
  /** Modification time of the note that was edited. */
  mtimeSecs: number;
  at: number;
  /** Something was too large to keep. */
  partial?: boolean;
  /** She was told about it outside the editor. */
  told?: boolean;
}
export type DraftContent = Omit<NoteDraft, 'id' | 'at' | 'partial' | 'told'>;

export const newDraftId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** What is unsaved in the editor, or null when there is nothing worth keeping. */
export function draftContent(note: Note, fields: string[], tags: string[], deckId: number, openedDeckId: number): DraftContent | null {
  const noteId = anki.toNumber(note.id);
  const base = { noteId, notetypeId: anki.notetypeKey(note.notetypeId), mtimeSecs: note.mtimeSecs ?? 0 };
  const edited = !noteId ? { ...base, deckId, fields, tags } : {
    ...base,
    deckId: deckId === openedDeckId ? 0 : deckId,
    fields: fields.map((f, i) => f === (note.fields?.[i] ?? '') ? null : f),
    tags: sameTags(tags, note.tags ?? []) ? null : tags,
  };
  return hasContent(edited) ? edited : null;
}

const hasContent = (d: DraftContent) => d.noteId ? d.tags !== null || d.deckId !== 0 || d.fields.some(f => f !== null)
  : Boolean(d.tags?.length) || d.fields.some(f => f?.replace(/<br\s*\/?>/gi, '').trim());
const sameTags = (a: string[], b: string[]) => a.join('\n') === b.join('\n');

/** Drops what is too large. An edited field is kept whole or not at all, a new one without its embedded pictures. */
function fit(content: DraftContent): DraftContent & { partial?: boolean } {
  let left = MAX_DRAFT_CHARS;
  let partial = false;
  const fields = content.fields.map(field => {
    let kept = field;
    if (kept !== null && kept.length > left && !content.noteId) kept = kept.replace(DATA_IMAGE, '');
    if (kept !== null && kept.length > left) kept = null;
    if (kept !== field) partial = true;
    left -= kept?.length ?? 0;
    return kept;
  });
  return partial ? { ...content, fields, partial } : content;
}

/** Newest first. */
export function listDrafts(now = Date.now()): NoteDraft[] {
  const drafts: NoteDraft[] = [];
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter(k => k.startsWith(PREFIX));
    for (const key of keys) {
      let draft: NoteDraft | null = null;
      try { draft = JSON.parse(localStorage.getItem(key)!) as NoteDraft; } catch { /* unreadable */ }
      if (draft && Array.isArray(draft.fields) && now - draft.at < MAX_AGE_MS) drafts.push(draft);
      else localStorage.removeItem(key);
    }
  } catch { /* no storage */ }
  return drafts.sort((a, b) => b.at - a.at);
}

export function saveDraft(id: string, content: DraftContent | null, now = Date.now(), told = false) {
  const kept = content && fit(content);
  if (!kept || (kept.partial && !hasContent(kept))) {
    removeDraft(id);
    return false;
  }
  try {
    localStorage.setItem(PREFIX + id, JSON.stringify({ ...kept, id, at: now, ...(told && { told }) }));
  } catch {
    return false;
  }
  listDrafts(now).slice(MAX_DRAFTS).forEach(d => removeDraft(d.id));
  return true;
}

export function removeDraft(id: string) {
  try { localStorage.removeItem(PREFIX + id); } catch { /* no storage */ }
}

export function markTold(draft: NoteDraft) {
  try { localStorage.setItem(PREFIX + draft.id, JSON.stringify({ ...draft, told: true })); } catch { /* no storage */ }
}

/** Whether the edits can go back into the note as it is now. */
export function draftState(draft: NoteDraft, note: Note, deckId: number): 'same' | 'changed' | 'ready' {
  if (!draft.noteId) return 'ready';
  const fields = note.fields ?? [];
  if (!draft.partial
    && draft.fields.every((f, i) => f === null || f === fields[i])
    && (!draft.tags || sameTags([...draft.tags].sort(), [...(note.tags ?? [])].sort()))
    && (!draft.deckId || draft.deckId === deckId)) return 'same';
  return draft.mtimeSecs === (note.mtimeSecs ?? 0) && draft.notetypeId === anki.notetypeKey(note.notetypeId)
    && draft.fields.length === fields.length ? 'ready' : 'changed';
}

/** Drafts of this note, newest first. One that is already in the note is forgotten. */
export function draftsFor(note: Note, deckId: number, exceptId: string): NoteDraft[] {
  const noteId = anki.toNumber(note.id);
  return listDrafts().filter(d => {
    if (d.noteId !== noteId || d.id === exceptId) return false;
    if (draftState(d, note, deckId) !== 'same') return true;
    removeDraft(d.id);
    return false;
  });
}

/** The kept fields as plain text. */
export function draftText(draft: NoteDraft): string {
  return draft.fields.filter((f): f is string => Boolean(f)).map(html => {
    const lines = html.replace(/<br\s*\/?>|<\/(?:div|p|li)>/gi, '\n');
    return (new DOMParser().parseFromString(lines, 'text/html').body.textContent ?? '').trim();
  }).filter(Boolean).join('\n');
}

export function draftWhen(at: number, now = new Date()): string {
  const then = new Date(at);
  const time = then.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return then.toDateString() === now.toDateString() ? `오늘 ${time}` : `${then.getMonth() + 1}월 ${then.getDate()}일 ${time}`;
}
