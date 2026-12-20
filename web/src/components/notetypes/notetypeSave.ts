import { getNotetype, notetypeKey, notetypeLong, updateNotetype } from '../../anki/notetypes';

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
