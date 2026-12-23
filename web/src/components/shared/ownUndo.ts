import { undo, undoStatus } from '../../anki';
import type { AnkiTypes } from '../../anki/generated';

/** Takes back one change. False when something else was changed since. */
export type OwnUndo = () => Promise<boolean>;

type Reply = AnkiTypes.collection.OpChanges | AnkiTypes.collection.OpChangesWithCount;

/**
 * Runs a change and returns how to take back exactly that one. `undo` is missing when Undo would
 * mean something else: nothing changed (the engine counts a step then, but keeps no history for
 * it), or another change came in before the step could be read.
 */
export async function withOwnUndo<T extends Reply>(run: () => Promise<T>): Promise<{ result: T; undo?: OwnUndo }> {
  const before = await undoStatus().catch(() => null);
  const result = await run();
  const changes = 'changes' in result ? result.changes : result as AnkiTypes.collection.OpChanges;
  if (!before || !(changes?.card || changes?.note || changes?.deck || changes?.tag)) return { result };
  const after = await undoStatus().catch(() => null);
  if (!after?.undo || after.lastStep !== (before.lastStep ?? 0) + 1) return { result };
  return { result, undo: async () => {
    const now = await undoStatus();
    if (now.undo !== after.undo || now.lastStep !== after.lastStep) return false;
    await undo();
    return true;
  } };
}
