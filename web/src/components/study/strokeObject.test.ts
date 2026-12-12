import { expect, it } from 'vitest';
import { cssStrokePlayer } from './strokePlayback';
import { strokeObjectId } from './strokeObject';

it('AnimCJK 미디어의 원래 파일명과 같은 출처의 실제 경로를 함께 확인한다', () => {
  const origin = 'http://127.0.0.1:41737';
  const file = 'kanji_28092.svg';
  const local = origin + '/media/' + file;
  for (const suffix of ['', '?cache=1700000000000']) {
    for (const raw of [file, '/media/' + file, local]) {
      expect(strokeObjectId(raw + suffix, local + suffix, origin)).toBe('z28092');
    }
  }
  for (const url of [
    origin + '/other/' + file, origin + '/media/sub/' + file,
    'https://example.invalid/media/' + file, local + '#id', local + '?cache=x',
    local + '?cache=123&other=1', local + '.png', origin + '/media/kanji_1234.svg',
  ]) {
    expect(strokeObjectId(url, url, origin)).toBeNull();
  }
  for (const raw of [null, '../media/' + file, 'kanji_19977.svg', file + '?cache=1']) {
    expect(strokeObjectId(raw, local, origin)).toBeNull();
  }
  expect(strokeObjectId(file, 'https://example.invalid/media/' + file, origin)).toBeNull();
});

it('클립 경로마다 zk 획 애니메이션이 하나씩 있을 때만 제어한다', () => {
  const paths = [{ localName: 'path' }, { localName: 'path' }];
  const svg = { querySelectorAll: () => paths } as unknown as SVGSVGElement;
  const replay = {} as HTMLButtonElement;
  const animations = paths.map(target => ({
    animationName: 'zk', playbackRate: 1,
    effect: {
      target, getTiming: () => ({ duration: 800, iterations: 1 }),
      getKeyframes: () => [{ strokeDashoffset: '101px' }, { strokeDashoffset: '0px' }],
    },
    play: () => {},
  }));
  function inspect(items: typeof animations) {
    return cssStrokePlayer(svg, items as unknown as Animation[], replay);
  }
  expect(inspect([animations[0]])).toBeNull();
  expect(inspect([animations[0], animations[0]])).toBeNull();
  expect(inspect([{ ...animations[0], animationName: 'other' }, animations[1]])).toBeNull();
  expect(animations.map(a => a.playbackRate)).toEqual([1, 1]);
  inspect(animations)!.play(3, false);
  expect(animations.map(a => a.playbackRate)).toEqual([3, 3]);
});
