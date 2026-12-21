import { afterEach, expect, it, vi } from 'vitest';
import * as anki from '../../anki';
import { columnSetup } from './VirtualBrowserList';

afterEach(() => vi.restoreAllMocks());

it('requires an explicit retry after setup failure and reuses columns on row retry', async () => {
  const setup = vi.spyOn(anki, 'setActiveBrowserColumns').mockRejectedValueOnce(Error()).mockResolvedValue(undefined);
  const columns = columnSetup();
  const viewport = () => columns.ensure('C:deck', ['deck']);
  expect(await viewport()).toBe(false);
  expect(await viewport()).toBe(false);
  expect(setup).toHaveBeenCalledOnce();
  columns.retry();
  expect(await viewport()).toBe(true);
  columns.retry();
  expect(await viewport()).toBe(true);
  expect(setup).toHaveBeenCalledTimes(2);
});
