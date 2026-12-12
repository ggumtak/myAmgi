import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../../context/AppContext';
import { useFigureMotion } from './FriendArt';
import { mayHaveStrokes, strokePlayer, strokeRate, type StrokePlayer } from './strokePlayback';

export function useStrokeControls(deckId: number) {
  const [player, setPlayer] = useState<StrokePlayer | null>(null);
  const inspectStrokes = useCallback((html: string) => {
    setPlayer(null);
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

  useLayoutEffect(() => {
    if (player.svg.isConnected) player.play(speed, !motion);
  }, [player, speed, motion]);

  // Keep the buttons beside the diagram as the answer scrolls. Card scripts
  // get no command to write preferences or invoke a host action.
  const slot = useMemo(() => player.svg.ownerDocument.createElement('span'), [player]);
  useLayoutEffect(() => {
    if (!motion) return;
    slot.className = 'amgi-stroke-controls tappable';
    (player.replay ?? player.svg).after(slot);
    return () => slot.remove();
  }, [player, slot, motion]);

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
