import type { PreviewFace } from '../shared/cardPreview';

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

/** The side the preview opens on: the tab she used last, both sides until she picks one. */
export function resolvePreviewFace(saved: unknown): PreviewFace {
  return saved === 'question' || saved === 'answer' ? saved : 'both';
}

/** Where the list was when the screen closed. `row` counts rows, since row heights differ by layout. */
export interface BrowserPlace {
  key: string;
  row: number;
  activeId: number | null;
}

/** Scroll offset for a reopened list. Zero when the search, mode or sort is no longer the same. */
export function restoredScrollTop(
  place: BrowserPlace | null,
  key: string,
  count: number,
  rowHeight: number,
  viewportHeight: number
): number {
  if (!place || place.key !== key || !(place.row > 0)) return 0;
  return Math.min(place.row * rowHeight, Math.max(0, count * rowHeight - viewportHeight));
}

/** Whether a search text leaves a quote or a bracket open, which the engine rejects. */
export function hasUnclosedMark(query: string): boolean {
  let inQuotes = false;
  let depth = 0;
  for (let i = 0; i < query.length; i++) {
    const ch = query[i];
    if (ch === '\\') i++;
    else if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch === '(') depth++;
    else if (!inQuotes && ch === ')' && --depth < 0) return true;
  }
  return inQuotes || depth > 0;
}
