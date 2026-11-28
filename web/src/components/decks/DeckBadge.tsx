import type React from 'react';
import { IconSpark, deckTileLetter, deckToneClass } from '../../ui';

export interface DeckTileProps {
  /** Full deck name (`Root::Child`); the colour comes from the root, the letter from the leaf. */
  name: string;
  /** Filtered (custom study) decks show a spark instead of a letter. */
  filtered?: boolean;
  /** 56px tile for the deck overview header. */
  large?: boolean;
  /** 32px tile for dense rows (search results). */
  small?: boolean;
}

/** Deck tile (UI_SPEC §2): a coloured square with the deck's first letter. */
export const DeckTile: React.FC<DeckTileProps> = ({ name, filtered = false, large = false, small = false }) => (
  <span
    className={`amgi-tile ${deckToneClass(name)} ${large ? 'amgi-tile-lg' : ''} ${
      small ? 'amgi-deck-tile-sm' : ''
    } ${filtered ? 'is-filtered' : ''}`
      .replace(/\s+/g, ' ')
      .trim()}
    aria-hidden="true"
  >
    {filtered ? <IconSpark size={large ? 28 : small ? 16 : 22} strokeWidth={2.4} /> : deckTileLetter(name)}
  </span>
);
