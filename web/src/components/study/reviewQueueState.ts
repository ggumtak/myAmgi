export function prunePrepared<T>(cache: Map<number, T>, liveIds: Set<number>) {
  for (const id of cache.keys()) if (!liveIds.has(id)) cache.delete(id);
}
