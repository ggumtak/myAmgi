import { expect, it } from 'vitest';
import { cssStrokePlayer } from './strokePlayback';
import { followsDiagram, strokeObjectId } from './strokeObject';

it('AnimCJK 미디어의 원래 파일명과 같은 출처의 실제 경로를 함께 확인한다', () => {
  const origin = 'http://127.0.0.1:41737';
  const file = 'kanji_28092.svg';
  const local = origin + '/media/' + file;
  for (const suffix of ['', '?cache=1700000000000', '?cache=1?cache=22', '?cache=1?cache=22?cache=333']) {
    for (const raw of [file, '/media/' + file, local]) {
      expect(strokeObjectId(raw + suffix, local + suffix, origin)).toBe('z28092');
    }
  }
  for (const url of [
    origin + '/other/' + file, origin + '/media/sub/' + file,
    'https://example.invalid/media/' + file, local + '#id', local + '?cache=x',
    local + '?cache=1?cache=', local + '?cache=1?cache=2a', local + '?cache=1?other=2',
    local + '?cache=1&cache=2', local + '?cache=1?cache=2#x', local + '?cache=123&other=1', local + '.png', origin + '/media/kanji_1234.svg',
  ]) {
    expect(strokeObjectId(url, url, origin)).toBeNull();
  }
  for (const raw of [null, '../media/' + file, 'kanji_19977.svg', file + '?cache=1']) {
    expect(strokeObjectId(raw, local, origin)).toBeNull();
  }
  expect(strokeObjectId(file, 'https://example.invalid/media/' + file, origin)).toBeNull();
});

it('같은 부모의 바로 다음 버튼 또는 hr → div.meaning → 버튼 순서만 허용한다', () => {
  const button = {} as Element;
  const before = (nextElementSibling: Element, localName = '') =>
    ({ nextElementSibling, localName, matches: (selector: string) => localName === selector }) as Element;
  const meaning = before(button, 'div.meaning');
  const hr = before(meaning, 'hr');
  expect(followsDiagram(before(button), button)).toBe(true);
  expect(followsDiagram(before(hr), button)).toBe(true);
  expect(followsDiagram(before(hr), {} as Element)).toBe(false);
  expect(followsDiagram(before(meaning), button)).toBe(false);
  expect(followsDiagram(before(before(before(button, 'div'), 'hr')), button)).toBe(false);
  expect(followsDiagram(before(before(before(button, 'hr'), 'div.meaning')), button)).toBe(false);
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
