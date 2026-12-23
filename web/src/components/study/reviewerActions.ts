import { SETTLE_MS } from '../../ui/useSteadyTaps';

/** A tap grades only if the finger went down on the grade buttons after they had settled.
 *  No press (keyboard, screen reader) always counts. Times are on the page clock. */
export const aimedAtGrade = (pressedAt: number | null, shownAt: number) =>
  pressedAt === null || pressedAt - shownAt >= SETTLE_MS;

// Keys and taps can arrive in the same tick, before React publishes busy state.
// Daily study only knows how to undo verified grades. Regular study delegates
// history to Anki and allows independent edits as before.
export function reviewerActions(daily: boolean, loading: boolean, busy: { current: boolean },
  setBusy: (value: boolean) => void) {
  function begin() {
    if (busy.current || (daily && loading)) return false;
    busy.current = true;
    setBusy(true);
    return true;
  }

  function end() {
    busy.current = false;
    setBusy(false);
  }

  return {
    begin, end,
    beginHistory: (available: boolean) => (!daily || available) && begin(),
    hideUndo: (undo: () => Promise<void>) => daily ? undefined : { label: '되돌리기', onClick: undo },
    async edit(run: () => Promise<void>) {
      if (!daily) return run();
      if (!begin()) return;
      try { await run(); } finally { end(); }
    },
  };
}
