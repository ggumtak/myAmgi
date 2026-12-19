import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { exampleHtml } from '../__tests__/jlptFixture';
import { combineRings, groupWords, mergeRing, readingOf, requeue, selectWords } from './earData';
import { detailGlyphs, examples, recording } from './questions/parser';

const glyph = String.fromCodePoint(0x5000);
const other = String.fromCodePoint(0x5001);
const html = exampleHtml(glyph);
const audio = '<audio src="test.wav"></audio>';

describe('recorded listening', () => {
  it('keeps the ruby sentence and translation in the same scope without pitch or remote media', () => {
    const items = examples(html + html);
    expect(items).toHaveLength(2);
    expect(renderToStaticMarkup(items[0].sentence)).toContain('<rt>');
    expect(renderToStaticMarkup(items[0].sentence)).not.toContain('PITCH');
    expect(renderToStaticMarkup(items[0].translation)).toContain('예시');
    expect(recording(audio)).toBe('test.wav');
    for (const src of ['https://test.invalid/x.wav', '../x.wav', 'x.html', 'a&#47;b.mp3']) {
      expect(recording(audio.replace('test.wav', src))).toBeUndefined();
      expect(examples(html.replace('test-sentence.wav', src))).toEqual([]);
    }
    for (const bad of [html.slice(0, -1), html.replace('audio-scope', ''), html.replace('_j4h', ''),
      html.replace('<audio', audio + '<audio'), html.replace('lang="ja"', '')]) expect(examples(bad)).toEqual([]);
  });
  it('keeps recent learning and lapses ahead of reviews and excludes new or out-of-scope ring entries', () => {
    const now = 1e12;
    const rows = [0, 1, 2, 3, 4].map(i => ({ id: String(i), started: !!i, last: now - i, priority: i === 3 ? now : 0 }));
    expect(selectWords(rows, ['9', '4', '0'], now)).toEqual(['4', '3', '1', '2']);
    expect(requeue(rows, true).map(r => r.id)).toEqual(['1', '2', '3', '0', '4']);
    expect(requeue(rows, false)).toEqual(rows.slice(1));
    expect(requeue(['last'], true)).toEqual(['last']);
  });
  it('keeps a bounded deduplicated text ring even when both devices are full', () => {
    const ids = Array.from({ length: 140 }, (_, i) => String(i + 1));
    const big = '9007199254740993';
    expect(mergeRing([1, '0', 'x', big, '4'], [big])).toEqual(['4', big]);
    expect(mergeRing(ids)).toEqual(ids.slice(-100));
    const merged = combineRings(ids, ids.map(x => x + '8'));
    expect(merged).toHaveLength(100);
    expect(merged).toContain('140');
    expect(merged).toContain('1408');
  });
});

describe('kanji bridge', () => {
  it('requires unique kana boundaries and keeps ambiguous compounds ungrouped', () => {
    expect(readingOf(glyph, 'あ' + glyph + 'い', 'あてすとい')).toBe('てすと');
    expect(readingOf(glyph, glyph + other, 'てすと')).toBeUndefined();
    expect(readingOf(glyph, glyph + glyph, 'てすと')).toBeUndefined();
    expect(readingOf(glyph, glyph + 'い', 'てすと')).toBeUndefined();
    expect(readingOf(glyph, glyph, 'ABC')).toBeUndefined();
  });
  it('uses details then the word fallback and sorts started entries before upcoming ones', () => {
    const details = '<article data-kanji-character="' + glyph + '"></article>';
    expect(detailGlyphs(details)).toEqual([glyph]);
    const rows = [0, 1, 2, 3].map(i => ({ id: String(i), last: 0, priority: 0, started: i === 1,
      fields: { Word: i === 2 ? glyph + other : glyph, Reading: 'てすと', Meaning: '예시', WordAudioFile: audio,
        KanjiDetails: i === 3 ? details.replace(glyph, other) : i ? '' : details } }));
    const groups = groupWords(rows, glyph);
    expect(groups.map(([sound, items]) => [sound, items.map(i => i.id)])).toEqual([['てすと', ['1', '0']], ['', ['2']]]);
    expect(groups[0][1][0]).toMatchObject({ meaning: '예시', audio: 'test.wav' });
  });
});
