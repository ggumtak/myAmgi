import { expect, it } from 'vitest';
import { resolveVoice } from './voice';

it('resolves only encoded deck media', () => {
  expect(resolveVoice('소리 日本+1.wav')).toEqual({
    kind: 'deck', url: '/media/%EC%86%8C%EB%A6%AC%20%E6%97%A5%E6%9C%AC%2B1.wav',
  });
  for (const file of [undefined, '', '  ', '.', '..', ' .. ', './a', '../x.wav', 'x\\a.mp3',
    'C:\\a.wav', '/media/a.wav', '//host/a.mp3',
    'a\u0000.wav', '\na.wav', 'a\r.wav', 'a\t.wav', '\x7f', '\x85', '\ud800.wav', 'a\udfff',
    'https://example.org/b.mp3', '  HTTP:x', 'data:text/plain,abc.mp3', 'javascript:bad.mp3',
    'file:clip.wav', 'blob:a', 'custom+1.a-b:x', 'javascript:x', ' \t ', '  FiLe:song.mp3',
    'https:clip.mp3', 'custom+1.a-b:x.wav', 'x:opaque', 'a:b:c.mp3']) {
    expect(resolveVoice(file)).toBeNull();
    expect(resolveVoice(file, 'avTag')).toBeNull();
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
  '来る%2F行く.mp3', '100%2fast.mp3', '10%5cards.mp3', 'A%5CB.wav',
  '%2e%2e%2fx.mp3', '..%5Cx', '%2E.', '%2e', '%2E%2e', '%252F.wav',
];

it.each(files)('matches the old listening and reviewer URLs for %s', file => {
  const listening = '/media/' + encodeURIComponent(file);
  const reviewer = `/media/${encodeURIComponent(file)}`;
  const voice = resolveVoice(file);
  expect(resolveVoice(file, 'avTag')).toEqual(voice);
  expect(voice?.url).toBe(listening);
  expect(voice?.url).toBe(reviewer);
  expect(decodeURIComponent(voice!.url.slice('/media/'.length))).toBe(file);
});

it('keeps colons outside scheme prefixes in a single media filename', () => {
  for (const file of ['日本語:例.mp3', '01:23.wav', 'part 1:take.ogg', 'a_b:c.mp3']) {
    const url = '/media/' + encodeURIComponent(file);
    expect(resolveVoice(file)?.url).toBe(url);
    expect(resolveVoice(file, 'avTag')?.url).toBe(url);
    expect(decodeURIComponent(url.slice('/media/'.length))).toBe(file);
  }
});

it('allows bare single-letter labels on AV recordings only, never paths or longer schemes', () => {
  for (const file of ['a:b.mp3', 'A:1.mp3', 'A:次+2%2F.mp3', 'B:take 2.WAV']) {
    expect(resolveVoice(file)).toBeNull();
    expect(resolveVoice(file, 'avTag')?.url).toBe('/media/' + encodeURIComponent(file));
  }
  for (const file of ['a:/b.mp3', 'a:\\b.mp3', 'a://b.mp3', 'ab:c.mp3', 'a:b\t.mp3', 'a:b.exe']) {
    expect(resolveVoice(file, 'avTag')).toBeNull();
  }
});
