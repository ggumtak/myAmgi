import { useLayoutEffect, useMemo, useRef, useState, type FocusEvent } from 'react';
import { advance, copy, GRID, max, UNIT, type Mill } from '../work';
import { goal, market, offer, type Offer } from '../offers';
import { balanceText, walletText } from '../numbers';

const ceil = (a: bigint, b: bigint) => (a + b - 1n) / b;

/** Next visible discontinuity. All buttons are paid against a fresh host snapshot. */
export function boundary(s: Mill, five: boolean, extra?: Offer | null) {
  if (!s.weight) return 0;
  const base = s.weight * s.power;
  const f = BigInt(11 * s.tap[2] - 10);
  let limit = Math.min(60000, s.tap[3] || Infinity,
    (1 + s.exp.findIndex(w => w > 0n)) * GRID - s.phase);
  if (s.ink) limit = Math.min(limit, Number(ceil(s.ink, base * f)));
  const list = market(s);
  if (five) for (const op of list.slice()) {
    if (op.kind === 'T' || op.kind === 'A') list.push(offer(s, op.kind, op.index, op.from + 5n)!);
  }
  if (extra) list.push(extra);
  list.push(goal(s));
  for (const op of list) {
    const missing = op.price * UNIT - s.bal;
    if (missing <= 0n) continue;
    const when = max(ceil(missing, base * (10n + f)), ceil(max(0n, missing - s.ink), base * 10n));
    limit = Math.min(limit, Number(when));
  }
  return limit;
}

export function project(record: Mill, anchor: number, time=performance.now()) {
  const live=copy(record);
  advance(live,Math.max(0,Math.floor(time-anchor)));
  return live;
}

let supported:boolean|undefined;
function supportsText(node: HTMLElement) {
  try {
    if (supported!==undefined) return supported;
    const test=node.animate([{content:'"probe"'},{content:'"probe"'}],
      {pseudoElement:'::before',duration:1,fill:'both'});
    test.pause();
    test.currentTime=0;
    supported=getComputedStyle(node,'::before').content==='"probe"';
    test.cancel();
    return supported;
  } catch { return false; }
}

/** Zero-duration discrete changes. Only the last animation has a completion callback.
 * The scene has no subscription to this clock. No callbacks at all while resting or hidden. */
export function useCounter(record: Mill, anchor: number, five = false, panel = '', extra?: Offer | null) {
  const bar = useRef<HTMLSpanElement>(null);
  const node = useRef<HTMLSpanElement>(null);
  const lastInput = useRef(0);
  const [turn, refresh] = useState(0);
  const { live, time } = useMemo(() => {
    const time=performance.now();
    return {live:project(record,anchor,time),time};
  }, [record, anchor, turn, five, panel, extra?.price]);

  useLayoutEffect(() => {
    const el = node.current;
    if (!el) return;
    el.dataset.value = walletText(live);
    const meter=bar.current, price=goal(live).price*UNIT;
    const fill=(s:Mill)=>s.bal>=price ? 1 : Number(s.bal*300n/price)/300;
    let filled=fill(live);
    if (meter) meter.style.transform='scaleX('+filled+')';
    if (!live.weight) return;
    function resume() {
      lastInput.current = performance.now();
      refresh(i => i + 1);
    }
    if (document.hidden) {
      document.addEventListener('visibilitychange', resume, { once: true });
      return () => document.removeEventListener('visibilitychange', resume);
    }
    // Coalesce pairs of repaints after an untouched minute. Affordability and work
    // boundaries stay exact. The next gesture immediately restores one-second updates.
    const untilQuiet = Math.ceil(Math.max(lastInput.current, anchor) + 60000 - time);
    const quiet = untilQuiet <= 0;
    const stepMs = quiet ? 2000 : 1000;
    const pseudo = supportsText(el);
    const span = Math.min(boundary(live, five, extra), pseudo ? 60000 : 15000,
      quiet ? Infinity : untilQuiet);
    const effects: Animation[] = [];
    // The document timeline has the performance time origin. Its sampled currentTime
    // can lag by a frame, which would make the last callback fire too early.
    const start = time;
    let closed = false;
    const draft = copy(live);
    let previous = 0;
    function schedule(target: HTMLElement, keyframe: Keyframe, delay: number, text = false) {
      const anim = target.animate([keyframe, keyframe],
        { duration: 0, fill: 'forwards', delay, ...(text ? { pseudoElement: '::before' } : {}) });
      anim.startTime = start;
      effects.push(anim);
    }
    const first = stepMs - Math.floor(Math.max(0, time - anchor)) % stepMs;
    for (let delay = first; delay <= span; delay += stepMs) {
      advance(draft, delay - previous);
      previous = delay;
      const value = walletText(draft);
      if (meter && filled!==fill(draft)) {
        filled=fill(draft);
        schedule(meter,{transform:'scaleX('+filled+')'},delay);
      }
      if (pseudo) schedule(el, { content: JSON.stringify(value) }, delay, true);
      else {
        const step = document.createElement('span');
        step.textContent = value;
        el.append(step);
        schedule(step, { visibility: 'visible' }, delay);
      }
    }
    if (previous !== span) schedule(el, {}, span);
    effects.at(-1)!.finished.then(() => {
      if (!closed && !document.hidden) refresh(i => i + 1);
    }, () => {});
    function stop() {
      closed = true;
      effects.forEach(a => a.cancel());
      el!.replaceChildren();
    }
    function visibility() {
      if (document.hidden) stop();
      else resume();
    }
    function attend() {
      lastInput.current = performance.now();
      if (quiet && !closed && !document.hidden) refresh(i => i + 1);
    }
    const gestures = ['pointerdown', 'keydown', 'wheel'];
    for (const name of gestures) document.addEventListener(name, attend, { passive: true });
    document.addEventListener('visibilitychange', visibility);
    return () => {
      for (const name of gestures) document.removeEventListener(name, attend);
      document.removeEventListener('visibilitychange', visibility);
      stop();
    };
  }, [live, time, anchor, five]);
  // Read the exact balance on demand. The visual ticks are silent.
  const label = (s: Mill) => '새김콩 내역 · ' + balanceText(s);
  const balance = {
    'aria-haspopup': 'dialog' as const,
    'aria-label': label(live),
    onFocus({ currentTarget }: FocusEvent<HTMLButtonElement>) {
      currentTarget.setAttribute('aria-label', label(project(record, anchor)));
    },
  };
  return { node, live, bar, balance };
}
