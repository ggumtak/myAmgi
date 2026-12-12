import { useEffect, useRef } from 'react';
import { ankiToday } from './statsDates';

/** The reviewer, heatmap and home all follow Anki's local day boundary, including after sleep. */
export function useStudyRollover(hour: number | undefined, refresh: () => void) {
  const callback = useRef(refresh);
  callback.current = refresh;
  useEffect(() => {
    if (hour === undefined) return;
    let day = ankiToday(new Date(), hour).getTime();
    let timer: number;
    const check = () => {
      window.clearTimeout(timer);
      const now = new Date();
      const current = ankiToday(now, hour).getTime();
      if (current !== day) {
        day = current;
        callback.current();
      }
      const next = new Date(now);
      next.setHours(hour, 0, 0, 0);
      if (next <= now) next.setDate(next.getDate() + 1);
      timer = window.setTimeout(check, next.getTime() - now.getTime() + 500);
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [hour]);
}
