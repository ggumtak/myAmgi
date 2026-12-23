import { beforeEach, expect, it, vi } from 'vitest';
import { childTags, tagUndo } from './tagDelete';

const engine = vi.hoisted(() => ({ undo: vi.fn(), undoStatus: vi.fn() }));
vi.mock('../../anki', () => engine);
beforeEach(() => vi.resetAllMocks());

it('counts the tags that go with their parent', () => {
  expect(childTags(['책', '책::1과', '책::1과::복습', '책장', '책장::1과'], '책')).toEqual(['책::1과', '책::1과::복습']);
  expect(childTags(['JLPT::n3', 'jlpt::N2'], 'jlpt')).toHaveLength(2);
});

it('undoes only its own deletion', async () => {
  const at = (lastStep: number) => ({ undo: 'Remove Tag', redo: '', lastStep });
  const { undo, undoStatus: status } = engine;
  status.mockResolvedValue(at(7));
  const run = (await tagUndo({ count: 0, changes: { tag: true } } as never))!;
  status.mockResolvedValue(at(8));
  expect(await run()).toBe(false);
  expect(undo).not.toHaveBeenCalled();
  status.mockResolvedValue(at(7));
  expect(await run()).toBe(true);
  expect(undo).toHaveBeenCalledOnce();
});

it('offers nothing when the tag was already gone', async () => {
  engine.undoStatus.mockResolvedValue({ undo: 'Answer Card', redo: '', lastStep: 7 });
  expect(await tagUndo({ count: 0, changes: {} } as never)).toBeUndefined();
});
