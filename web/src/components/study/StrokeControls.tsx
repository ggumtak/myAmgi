import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../../context/AppContext';
import { useFigureMotion } from './FriendArt';
import { watchStrokeObject } from './strokeObject';
import { mayHaveStrokes, strokePlayer, strokeRate, type StrokePlayer } from './strokePlayback';

export function useStrokeControls(deckId: number) {
  const [player, setPlayer] = useState<StrokePlayer | null>(null);
  const stopWatching = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => () => stopWatching.current?.(), []);
  const inspectStrokes = useCallback((html: string) => {
    stopWatching.current?.();
    stopWatching.current = undefined;
    setPlayer(null);
    // A card with scripts can only qualify via the local AnimCJK object.
    if (/<object\b/i.test(html) && html.includes('stroke-svg')) {
      return (qa: HTMLElement) => { stopWatching.current = watchStrokeObject(qa, setPlayer); };
    }
    if (mayHaveStrokes(html)) return (qa: HTMLElement) => setPlayer(strokePlayer(qa));
  }, []);
  const controls = player && <StrokeControls player={player} deckId={deckId} />;
  return { inspectStrokes, controls };
}

function StrokeControls({ player, deckId }: { player: StrokePlayer; deckId: number }) {
  const { info, prefs, resolvedTheme, setPref } = useApp();
  const motion = useFigureMotion(resolvedTheme) && !info?.eink;
  const key = 'study.strokeSpeed.' + deckId;
  const speed = strokeRate(prefs[key]);

  const shown = useRef<StrokePlayer | null>(null);
  useLayoutEffect(() => {
    // Leave the card's own first 1× playback running. Restarting here can
    // delay the first stroke by a frame, especially after a slow reveal.
    const first = shown.current !== player;
    shown.current = player;
    if (first && speed === 1 && motion) return;
    if (player.svg.isConnected) player.play(speed, !motion);
  }, [player, speed, motion]);

  // Keep the buttons beside the diagram as the answer scrolls. Card scripts
  // get no command to write preferences or invoke a host action.
  const anchor = player.replay ?? player.svg;
  const slot = useMemo(() => anchor.ownerDocument.createElement('span'), [anchor]);
  useLayoutEffect(() => {
    if (!motion) return;
    slot.className = 'amgi-stroke-controls tappable';
    anchor.after(slot);
    return () => slot.remove();
  }, [anchor, slot, motion]);

  if (!motion) return null;
  return createPortal(
    <>
      {!player.replay && (
        <button type="button" onClick={() => player.play(speed, false)}>획순 재생</button>
      )}
      <span role="group" aria-label="획순 배속">
        {[1, 2, 3].map(rate => (
          <button
            type="button"
            key={rate}
            aria-pressed={speed === rate}
            onClick={event => {
              if (event.isTrusted && rate !== speed) void setPref(key, rate === 1 ? null : rate);
            }}
          >
            {rate}×
          </button>
        ))}
      </span>
    </>, slot
  );
}
