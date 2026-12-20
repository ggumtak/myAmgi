import * as anki from '../../anki';

/** One deck of the deck tree, flattened (shared by the home list and the deck menu). */
export interface FlatDeckRow {
  deckId: number;
  shortName: string;
  fullName: string;
  depth: number;
  hasChildren: boolean;
  collapsed: boolean;
  newCount: number;
  learnCount: number;
  reviewCount: number;
  totalInDeck: number;
  totalIncludingChildren: number;
  filtered: boolean;
}

/** What the deck action menu needs to know about its deck. */
export type DeckMenuTarget = Pick<
  FlatDeckRow,
  'deckId' | 'shortName' | 'fullName' | 'collapsed' | 'totalIncludingChildren' | 'filtered'
>;

export function flattenDeckTree(
  node: anki.DeckTreeNode,
  depth = 0,
  parentFullName = '',
  out: FlatDeckRow[] = [],
  includeCollapsed = false,
  onUnsupported?: () => void
): FlatDeckRow[] {
  const children = (node.children ?? []) as anki.DeckTreeNode[];
  for (const child of children) {
    const id = anki.toNumber(child.deckId);
    const shortName = child.name ?? '';
    const fullName = parentFullName ? `${parentFullName}::${shortName}` : shortName;
    // The existing deck actions use a numeric route. Never pass a rounded
    // id to them. Descendants with usable ids can still be opened by name.
    if (!Number.isSafeInteger(id) || id <= 0) {
      onUnsupported?.();
      flattenDeckTree(child, depth, fullName, out, includeCollapsed, onUnsupported);
      continue;
    }
    const grandChildren = (child.children ?? []) as anki.DeckTreeNode[];
    const hasChildren = grandChildren.length > 0;
    const collapsed = Boolean(child.collapsed);

    out.push({
      deckId: id,
      shortName,
      fullName,
      depth,
      hasChildren,
      collapsed,
      newCount: child.newCount ?? 0,
      learnCount: child.learnCount ?? 0,
      reviewCount: child.reviewCount ?? 0,
      totalInDeck: child.totalInDeck ?? 0,
      totalIncludingChildren: child.totalIncludingChildren ?? 0,
      filtered: Boolean(child.filtered),
    });

    if (hasChildren && (includeCollapsed || !collapsed)) {
      flattenDeckTree(child, depth + 1, fullName, out, includeCollapsed, onUnsupported);
    }
  }
  return out;
}

// Search includes collapsed branches. Reuse the same rows for the visible list.
export function homeDeckRows(root: anki.DeckTreeNode | null) {
  let unsupported = false;
  const allRows = root ? flattenDeckTree(root, 0, '', [], true, () => { unsupported = true; }) : [];
  let collapsedDepth = Infinity;
  const rows = allRows.filter(row => {
    if (row.depth > collapsedDepth) return false;
    collapsedDepth = row.collapsed ? row.depth : Infinity;
    return true;
  });
  return { allRows, rows, unsupported };
}
