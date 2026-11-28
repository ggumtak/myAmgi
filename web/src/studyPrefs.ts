/**
 * Shared study preference resolution so Settings and the reviewer agree on defaults.
 */

/**
 * Whether the reviewer shows two answer buttons (Again / Good) instead of four.
 *
 * Order: `study.twoButton` (current key) → legacy `study.twoButtonMode` → device default.
 * Device default: on for the e-ink (Comet) build, off elsewhere — what the reviewer has always
 * shown, so an update never changes the owner's study buttons by itself.
 */
export function resolveTwoButtonMode(
  prefs: Record<string, unknown>,
  info?: { eink?: boolean } | null
): boolean {
  const current = prefs['study.twoButton'];
  if (typeof current === 'boolean') return current;
  const legacy = prefs['study.twoButtonMode'];
  if (typeof legacy === 'boolean') return legacy;
  return Boolean(info?.eink);
}
