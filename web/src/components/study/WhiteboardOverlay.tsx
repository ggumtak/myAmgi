import React, { useCallback, useEffect, useRef, useState } from 'react';
import { IconClose, IconEraser, IconPen, IconTrash, IconUndo } from '../../ui';

export interface WhiteboardOverlayProps {
  open: boolean;
  cardKey: number | string;
  theme: 'light' | 'dark' | 'eink';
  onClose: () => void;
}

interface Stroke {
  points: Array<{ x: number; y: number; pressure: number }>;
  color: string;
  width: number;
  eraser: boolean;
}

/** Pen colours are the app's theme tokens, resolved when the palette is built. */
const PEN_TOKENS = [
  { id: 'ink', label: '기본', token: '--text' },
  { id: 'blue', label: '파랑', token: '--blue' },
  { id: 'red', label: '빨강', token: '--red' },
  { id: 'green', label: '초록', token: '--green' },
] as const;

/** The e-ink theme's ink colour (`--text`), refreshed whenever the overlay renders in e-ink. */
let einkInk = '';

function readToken(name: string): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  } catch {
    return '';
  }
}

const WIDTH_PRESETS = [
  { id: 'thin', label: '얇게', px: 2.5 },
  { id: 'med', label: '보통', px: 4.5 },
  { id: 'thick', label: '굵게', px: 8 },
];

function applyStrokeStyle(ctx: CanvasRenderingContext2D, s: Stroke, isEink: boolean) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (s.eraser) {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.fillStyle = 'rgba(0,0,0,1)';
  } else {
    ctx.globalCompositeOperation = 'source-over';
    // E-ink draws every stroke in its single ink colour, even ones drawn before the switch.
    const color = isEink && einkInk ? einkInk : s.color;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
  }
}

/** Draws the segment ending at point `i` (i >= 1). */
function drawSegment(ctx: CanvasRenderingContext2D, s: Stroke, i: number, isEink: boolean) {
  if (i < 1 || i >= s.points.length) return;
  const prev = s.points[i - 1];
  const curr = s.points[i];
  const pressure = (prev.pressure + curr.pressure) / 2;
  ctx.save();
  applyStrokeStyle(ctx, s, isEink);
  ctx.lineWidth = s.eraser
    ? s.width * 3.2
    : Math.max(1.2, s.width * (0.65 + pressure * 0.75));
  ctx.beginPath();
  ctx.moveTo(prev.x, prev.y);
  ctx.lineTo(curr.x, curr.y);
  ctx.stroke();
  ctx.restore();
}

function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke, isEink: boolean) {
  if (s.points.length === 0) return;
  if (s.points.length === 1) {
    const p = s.points[0];
    const r = Math.max(1, (s.width * (0.65 + p.pressure * 0.7)) / 2);
    ctx.save();
    applyStrokeStyle(ctx, s, isEink);
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  for (let i = 1; i < s.points.length; i++) {
    drawSegment(ctx, s, i, isEink);
  }
}

export const WhiteboardOverlay: React.FC<WhiteboardOverlayProps> = ({
  open,
  cardKey,
  theme,
  onClose,
}) => {
  const isEink = theme === 'eink';
  if (isEink) einkInk = readToken('--text');
  // E-ink tokens are all black, so it gets the one ink pen.
  const palette = (isEink ? PEN_TOKENS.slice(0, 1) : PEN_TOKENS).map((p) => ({
    id: p.id,
    label: p.label,
    hex: readToken(p.token) || 'currentColor',
  }));

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  const [colorIdx, setColorIdx] = useState(0);
  const [widthIdx, setWidthIdx] = useState(1);
  const [eraserMode, setEraserMode] = useState(false);
  const [strokeCount, setStrokeCount] = useState(0);

  const currentColor = palette[Math.min(colorIdx, palette.length - 1)]?.hex ?? readToken('--text');
  const currentWidth = WIDTH_PRESETS[widthIdx]?.px ?? 4.5;

  /** Sizes the canvas to its box and returns a context in CSS pixels. */
  const getContext = useCallback((): { ctx: CanvasRenderingContext2D; rect: DOMRect } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const targetW = Math.max(1, Math.round(rect.width * dpr));
    const targetH = Math.max(1, Math.round(rect.height * dpr));
    let resized = false;
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      resized = true;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return resized ? null : { ctx, rect };
  }, []);

  const redrawAll = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    getContext();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    for (const s of strokesRef.current) {
      drawStroke(ctx, s, isEink);
    }
    if (activeStrokeRef.current) {
      drawStroke(ctx, activeStrokeRef.current, isEink);
    }
  }, [getContext, isEink]);

  const resetActiveStroke = useCallback(() => {
    activePointerIdRef.current = null;
    activeStrokeRef.current = null;
  }, []);

  // Auto-clear canvas whenever card changes (standard AnkiDroid behavior)
  useEffect(() => {
    strokesRef.current = [];
    resetActiveStroke();
    setStrokeCount(0);
    redrawAll();
  }, [cardKey, redrawAll, resetActiveStroke]);

  // Resize canvas cleanly when opened or resized; a stroke never survives close/unmount.
  useEffect(() => {
    if (!open) return;
    resetActiveStroke();
    redrawAll();
    const onResize = () => redrawAll();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      resetActiveStroke();
    };
  }, [open, redrawAll, resetActiveStroke]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== null) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Pointer already gone
    }
    activePointerIdRef.current = e.pointerId;
    const rect = canvas.getBoundingClientRect();
    const pressure =
      e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5;
    activeStrokeRef.current = {
      points: [{ x: e.clientX - rect.left, y: e.clientY - rect.top, pressure }],
      color: currentColor,
      width: currentWidth,
      eraser: eraserMode,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const stroke = activeStrokeRef.current;
    if (activePointerIdRef.current !== e.pointerId || !stroke) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const pressure =
      e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5;
    stroke.points.push({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure,
    });
    // Draw only the new segment; a full redraw per move is too slow on long sessions.
    const got = getContext();
    if (got) {
      drawSegment(got.ctx, stroke, stroke.points.length - 1, isEink);
    } else {
      redrawAll();
    }
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    const stroke = activeStrokeRef.current;
    activeStrokeRef.current = null;
    if (stroke) {
      strokesRef.current.push(stroke);
      setStrokeCount(strokesRef.current.length);
      if (stroke.points.length === 1) {
        const got = getContext();
        if (got) drawStroke(got.ctx, stroke, isEink);
        else redrawAll();
      }
    }
  };

  const handleUndoStroke = () => {
    if (strokesRef.current.length === 0) return;
    strokesRef.current.pop();
    setStrokeCount(strokesRef.current.length);
    redrawAll();
  };

  const handleClear = () => {
    strokesRef.current = [];
    activeStrokeRef.current = null;
    setStrokeCount(0);
    redrawAll();
  };

  if (!open) return null;

  return (
    <div className="amgi-wb-layer" aria-label="필기장">
      <canvas
        ref={canvasRef}
        className="amgi-wb-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
        onLostPointerCapture={finishStroke}
      />

      <div className="amgi-wb-toolbar" role="toolbar" aria-label="필기장 도구">
        {!isEink && (
          <div className="amgi-wb-colors" role="group" aria-label="펜 색상">
            {palette.map((c, idx) => (
              <button
                key={c.id}
                type="button"
                className={`amgi-wb-swatch compact ${!eraserMode && colorIdx === idx ? 'active' : ''}`}
                data-compact="true"
                aria-label={`${c.label} 펜`}
                onClick={() => {
                  setColorIdx(idx);
                  setEraserMode(false);
                }}
              >
                <span className="amgi-wb-swatch-dot" style={{ background: c.hex }} />
              </button>
            ))}
          </div>
        )}

        <button
          type="button"
          className={`amgi-wb-btn compact ${!eraserMode ? 'active' : ''}`}
          data-compact="true"
          aria-label="펜 굵기 변경"
          title={`펜 굵기: ${WIDTH_PRESETS[widthIdx].label}`}
          onClick={() => {
            if (eraserMode) {
              setEraserMode(false);
            } else {
              setWidthIdx((i) => (i + 1) % WIDTH_PRESETS.length);
            }
          }}
        >
          <IconPen size={16} />
          <span className="amgi-wb-size-tag">{WIDTH_PRESETS[widthIdx].label}</span>
        </button>

        <button
          type="button"
          className={`amgi-wb-btn compact ${eraserMode ? 'active' : ''}`}
          data-compact="true"
          aria-label="지우개"
          onClick={() => setEraserMode((v) => !v)}
        >
          <IconEraser size={16} />
        </button>

        <button
          type="button"
          className="amgi-wb-btn compact"
          data-compact="true"
          aria-label="획 되돌리기"
          disabled={strokeCount === 0}
          onClick={handleUndoStroke}
        >
          <IconUndo size={16} />
        </button>

        <button
          type="button"
          className="amgi-wb-btn compact"
          data-compact="true"
          aria-label="전체 지우기"
          disabled={strokeCount === 0}
          onClick={handleClear}
        >
          <IconTrash size={16} />
        </button>

        <button
          type="button"
          className="amgi-wb-btn compact"
          data-compact="true"
          aria-label="필기장 닫기"
          onClick={onClose}
        >
          <IconClose size={16} />
        </button>
      </div>
    </div>
  );
};

export default WhiteboardOverlay;
