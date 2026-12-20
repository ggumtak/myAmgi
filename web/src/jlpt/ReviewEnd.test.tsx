import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { reviewBoundary } from './data';
import { snapshotExpiry } from './optionalRead';
import { EndActions, watchBoundary } from './ReviewEnd';

vi.mock('../context/AppContext', () => ({ useApp: () => ({ navigate: vi.fn() }) }));

it('offers the next review while learning waits and includes the stopped deck at maturity', () => {
  const now = Date.now();
  const rows = {
    words: { due: 0, later: 2, readyAt: now + 90000 },
    book: { due: 3, later: 1, readyAt: now + 300000, target: { deckId: 2, label: 'B', due: 3, mixed: false } },
  };
  const result = { ...reviewBoundary(rows, 1), cutoff: now + 600000, work: undefined };
  const html = renderToStaticMarkup(<EndActions result={result} atNew deckId={1} leave={vi.fn()}
    start={vi.fn()} retry={vi.fn()} />);
  expect(html).toContain('복습 완료');
  expect(html).toContain('다음 복습 · B 3장');
  expect(html).toContain('다시 볼 카드 3장이 2분 뒤에 나와요.');
  expect(html).toContain('오늘의 JLPT로');
  expect(html).not.toContain('덱 설정');
  expect(reviewBoundary({ ...rows, words: { due: 1, target: { deckId: 1, label: 'A', due: 1, mixed: false } } }, 1)
    .target?.deckId).toBe(1);
});

it('keeps the wait and exit alongside planned work and hides order advice while waiting', () => {
  const cutoff = Date.now() + 600000;
  const boundary = reviewBoundary({ words: { due: 0, later: 1, readyAt: cutoff - 300000,
    steps: [{ deckId: 1, label: 'A', due: 0, blocked: 3 }] } }, 1);
  const render = (newCards: boolean, capReached = false) => renderToStaticMarkup(<EndActions
    result={{ ...boundary, cutoff, work: newCards ? { course: 'words', deckId: 1, cap: 7, cutoff } : undefined }}
    atNew capReached={capReached} deckId={1} leave={vi.fn()} start={vi.fn()} retry={vi.fn()} />);
  expect(render(true)).toContain('새 단어 7개 이어하기');
  expect(render(true)).not.toContain('덱 설정');
  expect(render(false)).toContain('복습 완료');
  expect(render(false)).toContain('다시 볼 카드 1장이 5분 뒤에 나와요.');
  expect(render(true, true)).toContain('오늘 계획한 분량을 마쳤어요.');
  expect(render(true, true)).toContain('새 단어 7개 이어하기');
  expect(render(false, true)).toContain('오늘 계획한 분량을 마쳤어요.');
  expect(render(false)).toContain('오늘의 JLPT로');
});

it('rechecks once on maturity or foreground and cancels on unmount', () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
  try {
    const check = vi.fn();
    const arm = () => watchBoundary(Date.now() + 10000, check);
    arm();
    vi.advanceTimersByTime(9999);
    expect(check).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(check).toHaveBeenCalledOnce();
    arm();
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    expect(check).toHaveBeenCalledTimes(2);
    arm()();
    window.dispatchEvent(new Event('focus'));
    expect(check).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it('does not poll if a refresh returns the same expired snapshot', () => {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
  try {
    const expire = snapshotExpiry();
    const check = vi.fn();
    const at = Date.now() + 1000;
    watchBoundary(at, check, expire);
    vi.advanceTimersByTime(1000);
    expect(check).toHaveBeenCalledOnce();
    const cancel = watchBoundary(at, check, expire);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(600000);
    expect(check).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event('focus'));
    expect(check).toHaveBeenCalledTimes(2);
    cancel();
    watchBoundary(Date.now() + 1000, check, expire);
    vi.advanceTimersByTime(1000);
    expect(check).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
