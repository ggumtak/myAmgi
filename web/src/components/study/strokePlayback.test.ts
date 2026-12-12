import { describe, expect, it, vi } from 'vitest';
import { cssStrokePlayer, mayHaveStrokes, parseStrokeRate, strokePlayer, strokeRate, strokeTiming } from './strokePlayback';

describe('획순 재생', () => {
  it('인라인 SVG만 검사하며 스크립트와 이벤트 처리기는 제외한다', () => {
    expect(mayHaveStrokes('<svg data-kanji="三"></svg>')).toBe(true);
    for (const html of ['涼', '<img src="z28092.svg">', '<img src="a.gif">', '<canvas/>',
      '<svg/><SCRIPT src="a.js"></SCRIPT>', '<svg onload = "start()">', '<svg/onload="start()">']) {
      expect(mayHaveStrokes(html)).toBe(false);
    }
  });

  it('지원하는 배속만 복원한다', () => {
    expect([undefined, 0, 0.25, 1, 1.25, 2, 2.7, 3, 10, 11, '3', NaN, Infinity].map(strokeRate))
      .toEqual([1, 1, 0.25, 1, 1.25, 2, 2.7, 3, 10, 1, 1, 1, 1]);
  });

  it('직접 입력한 소수점 값을 반올림하지 않고, 잘못된 입력은 거절한다', () => {
    expect(['0.25', ' .5 ', '1.25', '2,7', '3', '10.00'].map(parseStrokeRate))
      .toEqual([0.25, 0.5, 1.25, 2.7, 3, 10]);
    for (const input of ['', ' ', '0', '-1.5', 'NaN', '1e0', '2.', '1.234', '1.2.3', '10.01', '∞']) {
      expect(parseStrokeRate(input)).toBeNull();
    }
  });

  it('CSS 획순에도 소수점 배속을 적용하고 첫 획부터 다시 재생한다', () => {
    const animation = {
      animationName: 'zk', currentTime: 800, playbackRate: 1, play: vi.fn(),
      effect: {
        target: { localName: 'path' },
        getTiming: () => ({ duration: 600, delay: 300 }),
        getKeyframes: () => [{ strokeDashoffset: '100px' }, { strokeDashoffset: '0px' }],
      },
    };
    const player = cssStrokePlayer({} as SVGSVGElement, [animation as unknown as Animation], null)!;
    player.play(2.7, false);
    expect(animation.playbackRate).toBe(2.7);
    expect(animation.currentTime).toBe(0);
    expect(animation.play).toHaveBeenCalledOnce();
  });

  it('고정 지연과 동일한 버튼 지연만 허용한다', () => {
    expect(strokeTiming(null, '600ms')).toEqual({ delay: 0, duration: 0.6 });
    expect(strokeTiming('300ms;again.click+.3s', '.6s', 'again')).toEqual({ delay: 0.3, duration: 0.6 });
    expect(strokeTiming('0s;again.click', '1.5', 'again')).toEqual({ delay: 0, duration: 1.5 });
    for (const begin of ['0;again.click+1s', '0;other.click', '0;again.click;other.click', '0']) {
      expect(strokeTiming(begin, '1s', 'again')).toBeNull();
    }
    for (const begin of ['-50ms', 'a.end', 'indefinite', '0;again.click', '0.3s;1s']) {
      expect(strokeTiming(begin, '1s')).toBeNull();
    }
    expect(strokeTiming('0', '0')).toBeNull();
    expect(strokeTiming('0', null)).toBeNull();
  });

  it('배속 전환과 반복 재생 때 원래 지연과 길이를 사용하고 지나간 클릭으로 되감지 않는다', () => {
    const attrs: Record<string, string> = {
      attributeName: 'stroke-dashoffset', fill: 'freeze', from: '100', to: '0',
      begin: '300ms;again.click+300ms', dur: '600ms',
    };
    const node = {
      localName: 'animate', parentElement: { localName: 'path' },
      getAttribute: (key: string) => attrs[key], matches: () => false, hasAttributeNS: () => false,
      setAttribute: (key: string, value: string) => { attrs[key] = value; },
    };
    const svg = {
      getAttribute: () => '涼', closest: () => null, getClientRects: () => [1],
      getAnimations: () => [], querySelectorAll: () => [node], getCurrentTime: () => 5,
      setCurrentTime: vi.fn(), pauseAnimations: vi.fn(), unpauseAnimations: vi.fn(),
    };
    const button = { id: 'again', textContent: '획순 리플레이', getClientRects: () => [1] };
    const buttons = [button];
    const qa = {
      querySelectorAll: (sel: string) => sel.startsWith('svg') ? [svg] : buttons,
      querySelector: () => null,
    } as unknown as HTMLElement;
    const player = strokePlayer(qa)!;
    for (const rate of [2, 1.25, 2.7, 0.25, 1, 3]) {
      player.play(rate, false);
      const [start, click] = attrs.begin.split(';again.click+');
      expect(parseFloat(start)).toBeCloseTo(5 + 0.3 / rate);
      expect(parseFloat(click)).toBeCloseTo(0.3 / rate);
      expect(parseFloat(attrs.dur)).toBeCloseTo(0.6 / rate);
    }
    expect(svg.setCurrentTime).not.toHaveBeenCalled();
    player.play(1, true);
    expect(svg.pauseAnimations).toHaveBeenCalledTimes(1);
    expect(svg.setCurrentTime).toHaveBeenCalledWith(expect.closeTo(5.91));

    // With no event history, clear freeze before the delayed first stroke.
    buttons.pop();
    attrs.begin = '300ms';
    attrs.dur = '600ms';
    const fixed = strokePlayer(qa)!;
    fixed.play(2, false);
    expect(attrs.begin).toBe('0.15s');
    expect(svg.setCurrentTime).toHaveBeenLastCalledWith(0);
  });
});
