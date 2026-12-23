import { beforeEach, expect, it, vi } from 'vitest';
import { withOwnUndo } from './ownUndo';

const engine = vi.hoisted(() => ({ undo: vi.fn(), undoStatus: vi.fn() }));
vi.mock('../../anki', () => engine);
beforeEach(() => vi.resetAllMocks());
const at = (lastStep: number, undo = 'Set Flag') => ({ undo, redo: '', lastStep });
const changed = async () => ({ count: 1, changes: { card: true } }) as never;

it('takes back only its own change', async () => {
  engine.undoStatus.mockResolvedValueOnce(at(3, 'Answer Card')).mockResolvedValueOnce(at(4));
  const { result, undo } = await withOwnUndo(changed);
  expect(result).toEqual({ count: 1, changes: { card: true } });
  engine.undoStatus.mockResolvedValue(at(5, 'Answer Card'));
  expect(await undo!()).toBe(false);
  expect(engine.undo).not.toHaveBeenCalled();
  engine.undoStatus.mockResolvedValue(at(4));
  expect(await undo!()).toBe(true);
  expect(engine.undo).toHaveBeenCalledOnce();
});

it('offers nothing when nothing changed, although the engine counted a step', async () => {
  for (const reply of [{ count: 0, changes: {} }, { count: 9 }, {}]) {
    engine.undoStatus.mockResolvedValueOnce(at(3, 'Answer Card')).mockResolvedValueOnce(at(4, 'Answer Card'));
    expect((await withOwnUndo(async () => reply as never)).undo).toBeUndefined();
    engine.undoStatus.mockReset();
  }
});

it('offers nothing when another change came first or the engine did not say', async () => {
  engine.undoStatus.mockResolvedValueOnce(at(3)).mockResolvedValueOnce(at(5, 'Suspend'));
  expect((await withOwnUndo(changed)).undo).toBeUndefined();
  engine.undoStatus.mockReset().mockRejectedValue(new Error('busy'));
  expect((await withOwnUndo(changed)).undo).toBeUndefined();
});

it('passes a failed change on', async () => {
  engine.undoStatus.mockResolvedValue(at(3));
  await expect(withOwnUndo(async () => { throw new Error('no'); })).rejects.toThrow('no');
});
