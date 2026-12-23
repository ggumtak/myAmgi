import { undo, undoStatus } from '../../anki';

/** Tags below `parent`. The engine removes them together with it, ignoring letter case. */
export function childTags(tags: readonly string[], parent: string) {
  const prefix = parent.normalize('NFC').toLowerCase() + '::';
  return tags.filter(tag => tag.normalize('NFC').toLowerCase().startsWith(prefix));
}

/**
 * Call right after a tag deletion. Null when the engine keeps no undo step for it. The result
 * undoes the deletion, or returns false when something else was changed since.
 */
export async function tagUndo() {
  const after = await undoStatus().catch(() => null);
  if (!after?.undo) return;
  return async () => {
    const now = await undoStatus();
    if (now.undo !== after.undo || now.lastStep !== after.lastStep) return false;
    await undo();
    return true;
  };
}
