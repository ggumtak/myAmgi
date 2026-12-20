import { expect, it } from 'vitest';
import { resolveVoice } from './voice';

it('resolves only encoded deck media', () => {
  expect(resolveVoice('소리 日本+1.wav')).toEqual({
    kind: 'deck', url: '/media/%EC%86%8C%EB%A6%AC%20%E6%97%A5%E6%9C%AC%2B1.wav',
  });
  for (const file of [undefined, '', '  ', '.', '..', ' .. ', './a', '../x.wav', 'x\\a.mp3',
    'C:\\a.wav', '/media/a.wav', '//host/a.mp3', '%2e%2e%2fx.mp3', '..%5Cx', '%2E.',
    'a\u0000.wav', '\na.wav', 'a\r.wav', 'a\t.wav', '\x7f', '\x85', '\ud800.wav', 'a\udfff',
    'https://example.org/b.mp3', '  HTTP:x', 'data:text/plain,abc.mp3', 'javascript:bad.mp3',
    'file:clip.wav', 'blob:a', 'custom+1.a-b:x']) {
    expect(resolveVoice(file)).toBeNull();
  }
});

// Valid names from JLPT, reviewer, editor, desktop seed and host fixtures,
// then punctuation, Unicode and literal percent cases. Compare both prior
// builders before routing playback through the resolver.
const files = [
  'test-sentence.wav', 'test-word.wav', 'synthetic.wav', 'test.wav', 'test-42.mp3',
  'fixture-1.wav', 'fixture-2.wav', 'word.mp3', 'clip.mp3', 'apple.mp3', 'foo_1.ogg', 'bar.wav',
  'seed_tone_a.wav', 'seed_tone_b.wav', 'seed_tone_c.wav', '소리 a+b.mp3', 'other.mp3',
  '日本語 例文.m4a', 'a+b.mp3', '  앞뒤 공백 .wav ', '𠮷・か\u3099.opus', 'a..b.wav',
  "A (1) !'*,#?&=[];@$.aac", '100% raw%20name.wav',
];

it.each(files)('matches the old listening and reviewer URLs for %s', file => {
  const listening = '/media/' + encodeURIComponent(file);
  const reviewer = `/media/${encodeURIComponent(file)}`;
  const voice = resolveVoice(file);
  expect(voice?.url).toBe(listening);
  expect(voice?.url).toBe(reviewer);
  expect(decodeURIComponent(voice!.url.slice('/media/'.length))).toBe(file);
});
