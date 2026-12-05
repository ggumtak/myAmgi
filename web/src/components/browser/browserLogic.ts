/**
 * Keeps only the selected ids that are still in the current results. Returns `prev`
 * itself when nothing was removed, so React can skip the re-render.
 */
export function pruneSelection(prev: Set<number>, resultIds: readonly number[]): Set<number> {
  if (prev.size === 0) return prev;
  const visible = new Set(resultIds);
  let removed = false;
  const next = new Set<number>();
  for (const id of prev) {
    if (visible.has(id)) next.add(id);
    else removed = true;
  }
  return removed ? next : prev;
}

/**
 * Synchronous equivalent of `anki.buildSearchString({ note: name })` for one exact
 * note type name, mirroring `anki.buildSearchTerm` escaping and quoting rules.
 */
export function buildNoteSearchTerm(name: string): string {
  const escaped = name.replace(/[\\*_"]/g, (c) => `\\${c}`);
  const term = `note:${escaped}`;
  return /[^\S\t]|[()]/.test(term) ? `"${term}"` : term;
}

/** Returns true when pointer travel exceeds the long-press cancellation threshold. */
export function exceededLongPressSlop(
  startX: number,
  startY: number,
  curX: number,
  curY: number,
  slopPx = 10
): boolean {
  const dx = curX - startX;
  const dy = curY - startY;
  return dx * dx + dy * dy > slopPx * slopPx;
}

/** Appends a tag token to a whitespace-delimited tag string without duplicating existing tokens. */
export function appendTagToken(current: string, tag: string): string {
  const cleanTag = tag.trim();
  if (!cleanTag) return current;
  const existing = current
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (existing.includes(cleanTag)) {
    return existing.join(' ');
  }
  return existing.length > 0 ? `${existing.join(' ')} ${cleanTag}` : cleanTag;
}

/** Concise deck label for narrow mobile rows (keeps the leaf + immediate parent). */
export function formatShortDeckLabel(fullDeckName: string): string {
  const trimmed = fullDeckName.trim();
  if (!trimmed) return '';
  const parts = trimmed.split('::').filter(Boolean);
  if (parts.length <= 2) return parts.join(' › ');
  return parts.slice(-2).join(' › ');
}
