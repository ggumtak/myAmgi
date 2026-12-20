import { expect, it } from 'vitest';
import { resolveVoice } from '../../audio/voice';
import { studyAudio } from './studyHelpers';
import { reviewerMode } from './studyPath';

it('JLPT strips TTS and keeps recording order', () => {
  const speech = { tts: { fieldText: '例', lang: 'ja_JP' } };
  const first = { soundOrVideo: '첫 例.wav' };
  const last = { soundOrVideo: 'A:次+2%2F.mp3' };
  const missing = { soundOrVideo: '../invalid.wav' };
  for (const face of ['q', 'a']) {
    const button = (index: number) => '[anki:play:' + face + ':' + index + ']';
    const side = { text: [0, 1, 2, 3, 4].map(button).join(''), avTags: [speech, first, missing, speech, last] };
    for (const query of ['', 'jlpt=1', 'jlpt=1&today=1', 'jlpt=review']) {
      const mode = reviewerMode(new URLSearchParams(query));
      const filtered = studyAudio(side, mode !== 'regular');
      if (!query) {
        expect(filtered).toBe(side);
        expect(filtered.avTags).toEqual([speech, first, missing, speech, last]);
        continue;
      }
      expect(filtered.text).toBe([0, 1, 2].map(button).join(''));
      expect(filtered.avTags).toEqual([first, missing, last]);
      expect(filtered.avTags.map(tag => resolveVoice(tag.soundOrVideo ?? undefined, 'avTag')?.url).filter(Boolean))
        .toEqual(['/media/' + encodeURIComponent(first.soundOrVideo), '/media/' + encodeURIComponent(last.soundOrVideo)]);
    }
  }
});
