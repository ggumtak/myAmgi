import { expect, it, vi } from 'vitest';
import { loadOnce } from './studyCode';

it('shares a pending and a resolved module across a tap and a route render', async () => {
  const load = vi.fn(async () => ({}));
  const prepare = loadOnce(load);
  const idle = prepare();
  expect(prepare()).toBe(idle);
  await idle;
  expect(prepare()).toBe(idle);
  expect(load).toHaveBeenCalledOnce();
});

it('lets a route recover after a failed preload', async () => {
  const load = vi.fn(async () => true).mockRejectedValueOnce(Error());
  const prepare = loadOnce(load);
  await expect(prepare()).rejects.toThrow();
  await expect(prepare()).resolves.toBe(true);
  expect(load).toHaveBeenCalledTimes(2);
});
