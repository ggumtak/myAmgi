// A new card can mask a scheduled learning step. Poll if the engine omits its due time.
export function learningWait(learning: number, nextSeconds: number) {
  return learning > 0 ? nextSeconds || 60 : 0;
}

export function prunePrepared<T>(cache: Map<number, T>, liveIds: Set<number>) {
  for (const id of cache.keys()) if (!liveIds.has(id)) cache.delete(id);
}
