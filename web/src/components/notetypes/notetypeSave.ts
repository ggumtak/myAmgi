import { getNotetype, notetypeKey, notetypeLong, updateNotetype } from '../../anki/notetypes';

// Back can leave during readback. Until the engine accepts a write the draft
// must survive a rejection, and a discard dialog cannot cancel a submitted edit.
export function editorBack(dirty: boolean, saving: boolean, confirmDiscard: () => void) {
  if (!dirty) return false;
  if (!saving) confirmDiscard();
  return true;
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
