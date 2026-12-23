import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { draftContent, draftsFor, draftState, listDrafts, MAX_DRAFTS, MAX_DRAFT_CHARS, saveDraft } from './noteDraft';

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', {
    get length() { return store.size; },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
});
afterEach(() => vi.unstubAllGlobals());

const note = { id: 7, notetypeId: 3, mtimeSecs: 100, fields: ['앞', '뒤'], tags: ['a'] };
const blank = { id: 0, notetypeId: 3, fields: ['', ''], tags: [] };

it('keeps only the edits of a stored note', () => {
  expect(draftContent(note, ['앞', '뒤'], ['a'], 1, 1)).toBeNull();
  saveDraft('x', draftContent(note, ['앞', '새 뒤'], ['a'], 1, 1));
  expect(draftsFor(note, 1, '')).toMatchObject([{ fields: [null, '새 뒤'], tags: null, deckId: 0, mtimeSecs: 100 }]);
  expect(draftsFor(note, 1, 'x')).toEqual([]);
  expect(draftsFor(blank, 1, '')).toEqual([]);
});

it('never puts edits back into a note that changed since', () => {
  saveDraft('x', draftContent(note, ['앞', '새 뒤'], ['a'], 1, 1));
  const [draft] = listDrafts();
  expect(draftState(draft, note, 1)).toBe('ready');
  expect(draftState(draft, { ...note, mtimeSecs: 101, fields: ['앞', '동기화된 뒤'] }, 1)).toBe('changed');
  expect(draftState(draft, { ...note, notetypeId: 4 }, 1)).toBe('changed');
  // Saved after all, for example when only the reply was lost.
  expect(draftsFor({ ...note, mtimeSecs: 101, fields: ['앞', '새 뒤'] }, 1, '')).toEqual([]);
  expect(store.size).toBe(0);
});

it('forgets an empty new note', () => {
  saveDraft('x', draftContent(blank, ['글', ''], [], 1, 1));
  expect(listDrafts()).toHaveLength(1);
  saveDraft('x', draftContent(blank, ['<br>', ''], [], 1, 1));
  expect(listDrafts()).toHaveLength(0);
});

it('stays small: no large pictures, few drafts, nothing old', () => {
  const picture = `<img src="data:image/png;base64,${'A'.repeat(MAX_DRAFT_CHARS)}">`;
  saveDraft('new', draftContent(blank, ['글' + picture, '뒤'], [], 1, 1));
  expect(listDrafts()[0]).toMatchObject({ fields: ['글', '뒤'], partial: true });
  // A stored field is kept whole or not at all, or saving would drop its picture.
  saveDraft('edit', draftContent(note, ['앞' + picture, '새 뒤'], ['a'], 1, 1));
  expect(draftsFor(note, 1, '')).toMatchObject([{ fields: [null, '새 뒤'], partial: true }]);
  for (let i = 0; i < 9; i++) saveDraft('d' + i, draftContent(blank, ['글' + i, ''], [], 1, 1), Date.now() + i);
  expect(listDrafts().map(d => d.id)).toEqual(['d8', 'd7', 'd6', 'd5', 'd4'].slice(0, MAX_DRAFTS));
  expect(listDrafts(Date.now() + 31 * 86_400_000)).toEqual([]);
  expect(store.size).toBe(0);
});

it('survives a full or unreadable storage', () => {
  store.set('amgi.noteDraft.v1.bad', '{');
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw Error('full'); });
  expect(saveDraft('x', draftContent(blank, ['글', ''], [], 1, 1))).toBe(false);
  expect(listDrafts()).toEqual([]);
});
