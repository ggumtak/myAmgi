import { beforeEach, expect, it, vi } from 'vitest';
import { withOwnUndo } from './ownUndo';

const engine = vi.hoisted(() => ({ undo: vi.fn(), undoStatus: vi.fn() }));
vi.mock('../../anki', () => engine);
beforeEach(() => vi.resetAllMocks());
const at = (lastStep: number, undo = 'Set Flag') => ({ undo, redo: '', lastStep });

it('takes back only its own change', async () => {
  engine.undoStatus.mockResolvedValueOnce(at(3, 'Answer Card')).mockResolvedValueOnce(at(4));
  const { result, undo } = await withOwnUndo(async () => 'done');
  expect(result).toBe('done');
  engine.undoStatus.mockResolvedValue(at(5, 'Answer Card'));
  expect(await undo!()).toBe(false);
  expect(engine.undo).not.toHaveBeenCalled();
  engine.undoStatus.mockResolvedValue(at(4));
  expect(await undo!()).toBe(true);
  expect(engine.undo).toHaveBeenCalledOnce();
});

it('offers nothing when the change recorded no step or the engine did not say', async () => {
  engine.undoStatus.mockResolvedValue(at(3, 'Answer Card'));
  expect((await withOwnUndo(async () => 1)).undo).toBeUndefined();
  engine.undoStatus.mockReset().mockRejectedValue(new Error('busy'));
  expect(await withOwnUndo(async () => 1)).toEqual({ result: 1 });
});

it('passes a failed change on', async () => {
  engine.undoStatus.mockResolvedValue(at(3));
  await expect(withOwnUndo(async () => { throw new Error('no'); })).rejects.toThrow('no');
});
