import { ReadTimeoutError } from '../../anki/readDeadline';
import { observeOperation } from '../../pendingOperations';
import { getNotetype, notetypeKey, notetypeLong, updateNotetype } from '../../anki/notetypes';

// Back can leave during readback. Until the engine accepts a write the draft
// must survive a rejection, and a discard dialog cannot cancel a submitted edit.
export function editorBack(dirty: boolean, saving: boolean, confirmDiscard: () => void) {
  if (!dirty) return false;
  if (!saving) confirmDiscard();
  return true;
}

// A save waits for an engine that is busy with a sync, however long. So does the read before it:
// giving up there would drop the save of someone who has already left the editor.
// It counts as a pending save, so an app update does not reload the page meanwhile.
export function readForSave(id: Parameters<typeof getNotetype>[0]) {
  return observeOperation((async () => {
    for (;;) {
      try {
        return await getNotetype(id);
      } catch (error) {
        if (!(error instanceof ReadTimeoutError)) throw error;
      }
    }
  })());
}

// A successful structural update consumes the original ordinals. Never
// offer that payload again if reading the newly assigned ordinals fails.
export async function saveAndReadBack(payload: Parameters<typeof updateNotetype>[0],
  accepted: () => void, signal: AbortSignal) {
  const id = notetypeLong(notetypeKey(payload.id));
  await updateNotetype(payload);
  accepted();
  if (signal.aborted) return null;
  return getNotetype(id, signal).catch(() => null);
}
