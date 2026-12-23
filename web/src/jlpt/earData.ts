import { getConfigJson, setConfigJson } from '../anki/config';
import { collectionStamp, questionIndex, wordRows } from '../anki/noteFields';
import { glyphs } from './kanji';
import { shuffle } from './questions/logic';
import { detailGlyphs, examples, noteText, recording } from './questions/parser';
import { kanjiTypes, levelsThrough, words } from './scope';
import type { Level } from './settings';

const template = '어휘';
const key = 'myamgi.jlpt.ear1';
export const localRing = 'jlpt.ear1';
type Row = Awaited<ReturnType<typeof wordRows>>[number];

export function mergeRing(...sources: unknown[]) {
  const ids = new Set<string>();
  for (const source of sources) {
    if (!Array.isArray(source)) continue;
    for (const id of source) {
      if (typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id)) continue;
      ids.delete(id);
      ids.add(id);
    }
  }
  return [...ids].slice(-100);
}

// Each copy is ordered oldest first. Interleave from the newest end so a
// full local copy cannot completely displace another device's recent choices.
export function combineRings(remote: unknown, local: unknown) {
  const a = mergeRing(remote).reverse();
  const b = mergeRing(local).reverse();
  const ids = new Set<string>();
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (b[i]) ids.add(b[i]);
    if (a[i]) ids.add(a[i]);
  }
  return [...ids].slice(0, 100).reverse();
}

export function selectWords<T extends Pick<Row, 'id' | 'started' | 'last' | 'priority'>>(
  rows: T[], ring: string[], now: number) {
  const recent = now - 7 * 86400000;
  const pool = rows.filter(r => r.started).sort((a, b) =>
    Number(b.priority >= recent) - Number(a.priority >= recent) || b.last - a.last || a.id.localeCompare(b.id));
  const ids = new Set(pool.map(r => r.id));
  const again = ring.filter(id => ids.has(id)).reverse().slice(0, 3);
  return [...new Set([...again, ...ids])];
}

export function requeue<T>(queue: T[], again: boolean) {
  const rest = queue.slice(1);
  if (again && queue.length) rest.splice(3, 0, queue[0]);
  return rest;
}

function entry({ id, started, fields }: Row) {
  return { id, started, word: noteText(fields.Word), reading: noteText(fields.Reading),
    meaning: noteText(fields.Meaning), audio: recording(fields.WordAudioFile) };
}

/** Words already `heard` since the app opened come last, so another round brings new ones. */
export async function prepareEar(level: Level, local: unknown, signal?: AbortSignal, heard: ReadonlySet<string> = new Set()) {
  const levels = levelsThrough(level);
  const [rows, stamp, synced] = await Promise.all([
    wordRows(words, template, levels, 'recent', signal), collectionStamp(signal), getConfigJson(key, signal),
  ]);
  const copy = local as { stamp?: string; ids?: unknown } | undefined;
  const ring = combineRings(synced, copy?.stamp === stamp ? copy.ids : []);
  const chosen = selectWords(rows, shuffle(ring), Date.now());
  const order = [...chosen.filter(id => !heard.has(id)), ...chosen.filter(id => heard.has(id))];
  const items: EarItem[] = [];
  for (let i = 0; i < order.length && items.length < 10; i += 12) {
    const ids = order.slice(i, i + 12);
    const batch = await wordRows(words, template, levels, { ids }, signal);
    for (const id of ids) {
      const row = batch.find(r => r.id === id && r.started);
      if (!row) continue;
      const word = entry(row);
      const [example] = shuffle(examples(row.fields.ExamplesRendered));
      if (!example || !word.audio || !word.word || !word.meaning || !word.reading) continue;
      items.push({ ...word, audio: word.audio, example });
      if (items.length === 10) break;
    }
  }
  return { items, stamp, ring, started: new Set(rows.map(r => r.id)) };
}
export type EarItem = ReturnType<typeof entry> & { audio: string; example: ReturnType<typeof examples>[number] };
export const syncRing = (ids: string[]) => setConfigJson(key, ids);

// Only an isolated character with literal kana anchors has a unique alignment.
export function readingOf(glyph: string, raw: string, reading: string) {
  const word = raw.normalize('NFKC');
  const kana = reading.normalize('NFKC');
  const parts = word.split(glyph);
  if (parts.length !== 2 || !/^[\p{Script=Hiragana}\p{Script=Katakana}ー]*$/u.test(parts.join(''))
    || !kana.startsWith(parts[0]) || !kana.endsWith(parts[1])) return;
  const sound = kana.slice(parts[0].length, kana.length - parts[1].length);
  return /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u.test(sound) ? sound : undefined;
}

export function groupWords(rows: Row[], glyph: string) {
  const groups = new Map<string, ReturnType<typeof entry>[]>();
  for (const row of [...rows].sort((a, b) => Number(b.started) - Number(a.started))) {
    const item = entry(row);
    const chars = detailGlyphs(row.fields.KanjiDetails);
    if (!item.word || !(chars.length ? chars : glyphs(item.word)).includes(glyph)) continue;
    const sound = readingOf(glyph, item.word, item.reading) ?? '';
    if (!groups.has(sound)) groups.set(sound, []);
    groups.get(sound)!.push(item);
  }
  return [...groups.entries()];
}

export async function linkedWords(level: Level, glyph: string, signal?: AbortSignal) {
  return groupWords(await wordRows(words, template, levelsThrough(level), { glyph }, signal), glyph);
}

export async function gloss(glyph: string, signal?: AbortSignal) {
  const lookup = async (name: string, front: string, back: string) => {
    const rows = await questionIndex(name, [front, back], signal);
    return rows.flatMap(({ fields }) => {
      const chars = glyphs(fields[front]);
      return chars.length === 1 && chars[0] === glyph ? [noteText(fields[back])] : [];
    }).filter(Boolean);
  };
  const [basic, book] = await Promise.all([
    lookup(kanjiTypes.basic, 'Front', 'Back'), lookup(kanjiTypes.book, 'Expression', 'Meaning'),
  ]);
  return [...new Set([...basic, ...book])].join(' · ');
}
