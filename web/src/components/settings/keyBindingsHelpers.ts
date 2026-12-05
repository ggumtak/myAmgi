import {
  DEFAULT_BINDINGS,
  STUDY_ACTION_IDS,
  STUDY_ACTION_LABELS,
  ownerOf,
  studyActionFullLabel,
  tokenLabel,
  type KeyBindings,
  type StudyActionId,
} from '../../keybindings';

/** True when a single action currently matches its default bindings exactly. */
export function isActionDefault(bindings: KeyBindings, actionId: StudyActionId): boolean {
  const current = bindings[actionId] ?? [];
  const defaults = DEFAULT_BINDINGS[actionId];
  return current.length === defaults.length && current.every((t, i) => t === defaults[i]);
}

/**
 * Resets one action back to `DEFAULT_BINDINGS[actionId]`.
 * Because each key token belongs to at most one action, any default token currently assigned
 * to another action is cleanly moved back to `actionId` and reported in `movedFrom`.
 */
export function resetActionToDefault(
  bindings: KeyBindings,
  actionId: StudyActionId
): { bindings: KeyBindings; movedFrom: StudyActionId[] } {
  if (isActionDefault(bindings, actionId)) {
    return { bindings, movedFrom: [] };
  }
  const defaults = [...DEFAULT_BINDINGS[actionId]];
  const next: KeyBindings = { ...bindings };
  const movedSet = new Set<StudyActionId>();

  for (const token of defaults) {
    const prevOwner = ownerOf(next, token);
    if (prevOwner && prevOwner !== actionId) {
      next[prevOwner] = (next[prevOwner] ?? []).filter((t) => t !== token);
      movedSet.add(prevOwner);
    }
  }
  next[actionId] = defaults;

  // Keep movedFrom in deterministic display order.
  const movedFrom = STUDY_ACTION_IDS.filter((id) => movedSet.has(id));
  return { bindings: next, movedFrom };
}

/** Case-insensitive match across action label, group name, and bound key labels/tokens. */
export function matchesKeyBindingQuery(
  actionId: StudyActionId,
  groupLabel: string,
  keys: readonly string[],
  query: string
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (studyActionFullLabel(actionId).toLowerCase().includes(q)) return true;
  if (STUDY_ACTION_LABELS[actionId].toLowerCase().includes(q)) return true;
  if (groupLabel.toLowerCase().includes(q)) return true;
  for (const token of keys) {
    if (token.toLowerCase().includes(q)) return true;
    if (tokenLabel(token).toLowerCase().includes(q)) return true;
  }
  return false;
}

/** Grouped remote/special key chips for KeyCaptureSheet's remote picker tab. */
export const REMOTE_KEY_GROUPS: ReadonlyArray<{
  id: string;
  label: string;
  tokens: readonly string[];
}> = [
  {
    id: 'volume-page',
    label: '볼륨 · 페이지 넘김',
    tokens: ['VolumeUp', 'VolumeDown', 'PageUp', 'PageDown'],
  },
  {
    id: 'dpad',
    label: '리모컨 방향키',
    tokens: ['DpadLeft', 'DpadRight', 'DpadUp', 'DpadDown'],
  },
  {
    id: 'media',
    label: '미디어 버튼',
    tokens: ['MediaPlayPause', 'MediaTrackNext', 'MediaTrackPrevious', 'MediaStop'],
  },
];
