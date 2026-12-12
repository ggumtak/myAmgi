import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../../context/AppContext';
import { SheetOrDialog } from '../../ui/SheetOrDialog';
import { useFigureMotion } from './FriendArt';
import { watchStrokeObject } from './strokeObject';
import { mayHaveStrokes, parseStrokeRate, strokePlayer, strokeRate, type StrokePlayer } from './strokePlayback';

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
  const controls = player && <StrokeControls key={deckId} player={player} deckId={deckId} />;
  return { inspectStrokes, controls };
}

function StrokeControls({ player, deckId }: { player: StrokePlayer; deckId: number }) {
  const { info, prefs, resolvedTheme, setPref } = useApp();
  const motion = useFigureMotion(resolvedTheme) && !info?.eink;
  const key = 'study.strokeSpeed.' + deckId;
  const speed = strokeRate(prefs[key]);
  const [customOpen, setCustomOpen] = useState(false);
  const saveRate = (rate: number) => {
    if (rate !== speed) void setPref(key, rate === 1 ? null : rate);
  };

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
  return <>
    {createPortal(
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
                if (event.isTrusted) saveRate(rate);
              }}
            >
              {rate}×
            </button>
          ))}
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label="획순 배속 직접 입력"
            aria-pressed={![1, 2, 3].includes(speed)}
            onClick={event => {
              if (event.isTrusted) setCustomOpen(true);
            }}
          >
            {[1, 2, 3].includes(speed) ? '직접 입력' : speed + '×'}
          </button>
        </span>
      </>, slot)}
    {customOpen && createPortal(<CustomStrokeRate
      speed={speed}
      close={() => setCustomOpen(false)}
      apply={rate => { saveRate(rate); setCustomOpen(false); }}
    />, document.body)}
  </>;
}

function CustomStrokeRate({ speed, close, apply }: {
  speed: number; close: () => void; apply: (rate: number) => void;
}) {
  const inputId = useId();
  const [text, setText] = useState(String(speed));
  const [invalid, setInvalid] = useState(false);

  return <SheetOrDialog open onClose={close} title="획순 배속 직접 입력"
    subtitle="이 덱에만 적용돼요." maxWidth={420}>
    <form className="amgi-modal-form" onSubmit={event => {
      event.preventDefault();
      const rate = parseStrokeRate(text);
      if (rate === null) { setInvalid(true); return; }
      apply(rate);
    }}>
      <div className="amgi-field-group">
        <label className="amgi-field-label" htmlFor={inputId}>배속</label>
        <input className="amgi-input tabular" id={inputId} type="text" inputMode="decimal"
          autoComplete="off" maxLength={12} value={text}
          aria-invalid={invalid} aria-describedby={inputId + '-hint'}
          onChange={event => { setText(event.target.value); setInvalid(false); }} />
        <p className="amgi-field-hint" id={inputId + '-hint'} role={invalid ? 'alert' : undefined}>
          {invalid ? '0.25~10 사이의 숫자를 소수점 둘째 자리까지 입력해 주세요.' :
            '0.25~10배 · 예: 1.25, 2.7'}
        </p>
      </div>
      <button type="submit" className="amgi-btn amgi-btn-primary amgi-btn-block">적용</button>
    </form>
  </SheetOrDialog>;
}
