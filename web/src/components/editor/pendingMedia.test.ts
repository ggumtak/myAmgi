import { expect, it, vi } from 'vitest';
import { pendingMedia } from './pendingMedia';

it('waits for everything on its way', async () => {
  const busy = vi.fn(), told = vi.fn();
  const media = pendingMedia(busy);
  expect(await media.settled()).toBe(true);
  const a = media.start(), b = media.start();
  void media.settled().then(told);
  a.done();
  a.done();
  await Promise.resolve();
  expect(media.busy).toBe(true);
  expect(told).not.toHaveBeenCalled();
  b.done();
  await vi.waitFor(() => expect(told).toHaveBeenCalledWith(true));
  expect(busy.mock.calls.map(c => c[0])).toEqual([true, true, false]);
});

it('does not go on when something failed or the editor moved on', async () => {
  const media = pendingMedia(() => {});
  const a = media.start(), b = media.start();
  a.done(false); // seen before Add was pressed
  const first = media.settled();
  b.done();
  expect(await first).toBe(true);
  const c = media.start(), second = media.settled();
  c.done(false);
  expect(await second).toBe(false);
  const d = media.start(), third = media.settled();
  media.reset();
  expect(await third).toBe(false);
  expect(d.current).toBe(false);
});
