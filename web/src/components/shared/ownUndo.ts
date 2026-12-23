import { undo, undoStatus } from '../../anki';

/** Takes back one change. False when something else was changed since. */
export type OwnUndo = () => Promise<boolean>;

/**
 * Runs a change and returns how to take back exactly that one. `undo` is missing when the engine
 * recorded no new step, as its last step is then an earlier action.
 */
export async function withOwnUndo<T>(run: () => Promise<T>): Promise<{ result: T; undo?: OwnUndo }> {
  const before = await undoStatus().catch(() => null);
  const result = await run();
  const after = before && await undoStatus().catch(() => null);
  if (!after?.undo || after.lastStep === before!.lastStep) return { result };
  return { result, undo: async () => {
    const now = await undoStatus();
    if (now.undo !== after.undo || now.lastStep !== after.lastStep) return false;
    await undo();
    return true;
  } };
}
