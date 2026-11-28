import { describe, expect, it } from 'vitest';
import { DECK_TILE_TONES, deckTileLetter, deckTileTone, deckToneClass, rootDeckName } from './deckTile';

describe('deckTile', () => {
  it('uses the root deck name for the tone', () => {
    expect(rootDeckName('영어::단어::1과')).toBe('영어');
    expect(deckTileTone('영어::단어')).toBe(deckTileTone('영어'));
    expect(deckTileTone('일본어\x1fN3')).toBe(deckTileTone('일본어'));
    expect(DECK_TILE_TONES).toContain(deckTileTone('Default'));
    expect(deckToneClass('영어')).toBe(`amgi-tone-${deckTileTone('영어')}`);
  });

  it('is stable', () => {
    expect(deckTileTone('TOEIC')).toBe(deckTileTone('TOEIC'));
  });

  it('takes the first grapheme, uppercased for Latin', () => {
    expect(deckTileLetter('english')).toBe('E');
    expect(deckTileLetter('영어')).toBe('영');
    expect(deckTileLetter('日本語')).toBe('日');
    expect(deckTileLetter('[JLPT] N3')).toBe('J');
    expect(deckTileLetter('언어::écrire')).toBe('É');
    expect(deckTileLetter('🇬🇧 English')).toBe('🇬🇧');
    expect(deckTileLetter('')).toBe('?');
  });
});
