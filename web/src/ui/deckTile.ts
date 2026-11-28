/**
 * Deck tile colour + letter (UI_SPEC §2 "Deck tile"). The tone is a stable hash of the
 * ROOT deck name, so a deck and all of its subdecks share one colour.
 *
 *   <span className={`amgi-tile ${deckToneClass(name)}`}>{deckTileLetter(name)}</span>
 *
 * The tone class also sets `--tone` / `--tone-edge` / `--tone-soft` for children, so a
 * progress bar inside the same element can use `.amgi-progress.amgi-progress-tone`.
 */

export const DECK_TILE_TONES = ['blue', 'red', 'green', 'orange', 'purple', 'pink'] as const;
export type DeckTileTone = (typeof DECK_TILE_TONES)[number];

/** Anki separates deck levels with "::" (the backend may also give \x1f). */
export function rootDeckName(name: string): string {
  const first = name.split(/::|\x1f/)[0] ?? '';
  return first.trim();
}

function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function deckTileTone(name: string): DeckTileTone {
  const root = rootDeckName(name).normalize('NFC');
  return DECK_TILE_TONES[fnv1a(root) % DECK_TILE_TONES.length];
}

/** `amgi-tone-<tone>` for the deck's root name. */
export function deckToneClass(name: string): string {
  return `amgi-tone-${deckTileTone(name)}`;
}

type SegmenterLike = {
  segment(input: string): Iterable<{ segment: string }>;
};

function firstGrapheme(text: string): string {
  const Seg = (Intl as unknown as { Segmenter?: new (l?: string, o?: object) => SegmenterLike })
    .Segmenter;
  if (Seg) {
    for (const part of new Seg(undefined, { granularity: 'grapheme' }).segment(text)) {
      return part.segment;
    }
    return '';
  }
  return Array.from(text)[0] ?? '';
}

/**
 * First grapheme of the deck's own (leaf) name, uppercased when it is a Latin letter.
 * Leading punctuation/whitespace is skipped ("[JLPT] N3" → "J"). Empty name → "?".
 */
export function deckTileLetter(name: string): string {
  const parts = name.split(/::|\x1f/);
  const leaf = (parts[parts.length - 1] ?? '').normalize('NFC').trim();
  const cleaned = leaf.replace(/^[\s\p{P}]+/u, '') || leaf;
  const g = firstGrapheme(cleaned);
  if (!g) return '?';
  return /^[a-z]/i.test(g) || /^\p{Script=Latin}/u.test(g) ? g.toLocaleUpperCase('en') : g;
}
