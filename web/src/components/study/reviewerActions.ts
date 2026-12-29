import { SETTLE_MS } from '../../ui/useSteadyTaps';

/** A finger cannot come back down on the same spot this soon after it left. The screen reported one touch twice. */
export const BOUNCE_MS = 25;
export const BOUNCE_PX = 24;

/** `on`: what the bar held where a finger went down, 정답 보기 or the row of grades. `gap`: how long after a finger
 *  had left that spot. `sinceAuto`: how long after an answer that opened by itself. */
export type BarPress = { on: Element | null; gap: number; sinceAuto: number };

/** A tap grades when it began on the grades, also when it slid a little to the next one, however soon after the answer came up.
 *  One touch can neither open the answer and grade, nor count twice. An answer that opened by itself may have come
 *  up under a finger on its way to 정답 보기. No press (keyboard, screen reader) always counts. */
export const ownPress = (press: BarPress | null, grades: Element | null) =>
  !press || (press.on === grades && press.gap >= BOUNCE_MS && press.sinceAuto >= SETTLE_MS);

// Keys and taps can arrive in the same tick, before React publishes busy state.
// Daily study only undoes what it recorded itself. Regular study delegates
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
    async edit(run: () => Promise<void>) {
      if (!daily) return run();
      if (!begin()) return;
      try { await run(); } finally { end(); }
    },
  };
}
