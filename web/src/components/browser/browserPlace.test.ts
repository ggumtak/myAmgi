import { describe, expect, it } from 'vitest';

import * as anki from '../../anki';
import { bothSidesHtml, backShowsFront, previewSoundUrl } from '../shared/cardPreview';
import {
  byColumnUse,
  columnLabel,
  hasUnclosedMark,
  resolvePreviewFace,
  restoredScrollTop,
  type BrowserPlace,
} from './browserLogic';
import { buildFilterNode, EMPTY_FILTERS, parseQueryToFilters } from './FilterBarAndSheet';

describe('browser place', () => {
  const place: BrowserPlace = { key: 'N3|false|noteFld|false', row: 28.5, activeId: 7 };

  it('reopens the same search at the same rows, whatever the row height', () => {
    expect(restoredScrollTop(place, place.key, 226, 84, 494)).toBe(28.5 * 84);
    expect(restoredScrollTop(place, place.key, 226, 52, 494)).toBe(28.5 * 52);
  });

  it('starts at the top for another search, mode or sort', () => {
    expect(restoredScrollTop(place, 'N2|false|noteFld|false', 226, 84, 494)).toBe(0);
    expect(restoredScrollTop(place, 'N3|false|noteFld|true', 226, 84, 494)).toBe(0);
    expect(restoredScrollTop(null, place.key, 226, 84, 494)).toBe(0);
  });

  it('stays inside a list that got shorter', () => {
    expect(restoredScrollTop(place, place.key, 10, 84, 494)).toBe(10 * 84 - 494);
    expect(restoredScrollTop(place, place.key, 3, 84, 494)).toBe(0);
  });
});

describe('search helpers', () => {
  it('spots a quote or bracket left open, but not closed or escaped ones', () => {
    for (const q of ['"約束', '(約束', '約束)', 'deck:"a b', '("a)']) {
      expect(hasUnclosedMark(q), q).toBe(true);
    }
    for (const q of ['', '約束', '"約束"', '(a or b)', '\\"約束', '"(約束"', '\\(a']) {
      expect(hasUnclosedMark(q), q).toBe(false);
    }
  });

  it('turns rated:1 into the studied-today filter and back', () => {
    const f = parseQueryToFilters('rated:1 deck:a');
    expect(f).toMatchObject({ studiedToday: true, deck: 'a', freeText: '' });
    expect(buildFilterNode({ ...EMPTY_FILTERS, studiedToday: true })).toEqual({
      rated: { days: 1, rating: anki.SearchRating.RATING_ANY },
    });
    expect(parseQueryToFilters('rated:1:1').freeText).toBe('rated:1:1');
    expect(parseQueryToFilters('rated:7').studiedToday).toBe(false);
  });
});

describe('column names', () => {
  it('uses plain names, and the engine name for a column it does not know', () => {
    const col = { key: 'retrievability', cardsModeLabel: '검색 가능성' };
    expect(columnLabel(col, 'retrievability', false)).toBe('기억 확률');
    expect(columnLabel({ key: 'new', cardsModeLabel: '새 열' }, 'new', false)).toBe('새 열');
    expect(columnLabel(undefined, 'cardIvl', true)).not.toBe(columnLabel(undefined, 'cardIvl', false));
  });

  it('puts the common sort choices first and unknown ones last', () => {
    const keys = ['cardEase', 'new', 'cardDue', 'noteFld'].map((key) => ({ key }));
    expect(keys.sort(byColumnUse).map((c) => c.key)).toEqual([
      'noteFld', 'cardDue', 'cardEase', 'new',
    ]);
  });
});

describe('card preview', () => {
  const front = { html: 'F', sounds: [{ soundOrVideo: 'f.mp3' }] };
  const back = { html: 'F<hr>B', sounds: [{ soundOrVideo: 'b.mp3' }, { tts: { fieldText: 'x' } }] };

  it('opens on both sides until a side is chosen', () => {
    expect(resolvePreviewFace(undefined)).toBe('both');
    expect(resolvePreviewFace('question')).toBe('question');
    expect(resolvePreviewFace('nonsense')).toBe('both');
  });

  it('prints the front once when the back template already has it, and keeps its sound', () => {
    expect(backShowsFront('{{FrontSide}}<hr id=answer>{{Back}}')).toBe(true);
    expect(backShowsFront('{{Back}}')).toBe(false);
    const html = bothSidesHtml(front, back, true);
    expect(html.match(/F/g)).toHaveLength(1);
    expect(html).toContain('data-myamgi-sound="q:0"');
    expect(bothSidesHtml(front, { ...back, sounds: front.sounds }, true)).not.toContain('q:0');
    expect(bothSidesHtml(front, back, false)).toBe('F<hr id="answer">F<hr>B');
  });

  it('plays deck recordings only', () => {
    expect(previewSoundUrl('a:0', front, back)).toBe('/media/b.mp3');
    expect(previewSoundUrl('q:0', front, back)).toBe('/media/f.mp3');
    expect(previewSoundUrl('a:1', front, back)).toBeNull();
    expect(previewSoundUrl('https://x/y.mp3', front, back)).toBeNull();
  });
});
