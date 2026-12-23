/**
 * Where the back key goes from the current history entry. Every tab press is an entry of its own, so
 * plain history would walk through all visited tabs before the app closes. An entry opened with a tab
 * button carries a mark and goes to 학습 instead. A page opened from another page keeps the real way back.
 */
const TAB_STATE_KEY = 'amgiTab';

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';

/** Call right after the tab's address was set. */
export function markTabEntry(hash: string): void {
  if (window.location.hash !== hash) return;
  try {
    const { state } = window.history;
    window.history.replaceState({ ...(record(state) && state), [TAB_STATE_KEY]: true }, '');
  } catch {
    // replaceState can throw in sandboxed frames; back then walks the history as before.
  }
}

export function backStep(root: boolean, { state, length }: Pick<History, 'state' | 'length'>): 'exit' | 'home' | 'history' | 'fallback' {
  if (root) return 'exit';
  if (record(state) && state[TAB_STATE_KEY] === true) return 'home';
  return length > 1 ? 'history' : 'fallback';
}
