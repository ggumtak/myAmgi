import { undo, undoStatus, type removeTags } from '../../anki';

/** Tags below `parent`. The engine removes them together with it, ignoring letter case. */
export function childTags(tags: readonly string[], parent: string) {
  const prefix = parent.normalize('NFC').toLowerCase() + '::';
  return tags.filter(tag => tag.normalize('NFC').toLowerCase().startsWith(prefix));
}

/**
 * Call right after a tag deletion with its reply. Nothing when there was no such tag any more,
 * as the last undo step is then an earlier action. The result undoes the deletion, or returns
 * false when something else was changed since.
 */
export async function tagUndo({ count, changes }: Awaited<ReturnType<typeof removeTags>>) {
  if (!count && !changes?.tag && !changes?.note) return;
  const after = await undoStatus().catch(() => null);
  if (!after?.undo) return;
  return async () => {
    const now = await undoStatus();
    if (now.undo !== after.undo || now.lastStep !== after.lastStep) return false;
    await undo();
    return true;
  };
}
