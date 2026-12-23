import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  IconClose,
  IconEraser,
  IconEye,
  IconGrid,
  IconPen,
  IconRedo,
  IconTrash,
  IconUndo,
  hasOpenModal,
} from '../../ui';

export interface WhiteboardOverlayHandle {
  undo: () => void;
  redo: () => void;
}

export interface WhiteboardOverlayProps {
  open: boolean;
  cardKey: number | string;
  theme: 'light' | 'dark' | 'eink';
  penOnly?: boolean;
  onPenOnlyChange?: (next: boolean) => void;
  showGrid?: boolean;
  onShowGridChange?: (next: boolean) => void;
  onClose: () => void;
}

type PenTokenId = 'ink' | 'blue' | 'red' | 'green';
type ResolvedColorMap = Record<PenTokenId, string>;

interface StrokePoint {
  x: number;
  y: number;
  pressure: number;
}

interface Stroke {
  points: StrokePoint[];
  /** Semantic token ID so strokes stay crisp and visible across light / dark / e-ink switches. */
  colorId: PenTokenId;
  width: number;
  eraser: boolean;
}

/** Pen colours map to semantic CSS theme tokens, resolved dynamically at draw time. */
const PEN_TOKENS: ReadonlyArray<{ id: PenTokenId; label: string; token: string }> = [
  { id: 'ink', label: '기본', token: '--text' },
  { id: 'blue', label: '파랑', token: '--blue' },
  { id: 'red', label: '빨강', token: '--red' },
  { id: 'green', label: '초록', token: '--green' },
];

const PEN_TOKEN_VAR: Record<PenTokenId, string> = {
  ink: '--text',
  blue: '--blue',
  red: '--red',
  green: '--green',
};

function readToken(name: string): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  } catch {
    return '';
  }
}

function resolveColorMap(isEink: boolean): ResolvedColorMap {
  if (isEink) {
    const ink = readToken('--text') || '#000000';
    return { ink, blue: ink, red: ink, green: ink };
  }
  const fallback = readToken('--text') || '#3C3C3C';
  return {
    ink: fallback,
    blue: readToken(PEN_TOKEN_VAR.blue) || fallback,
    red: readToken(PEN_TOKEN_VAR.red) || fallback,
    green: readToken(PEN_TOKEN_VAR.green) || fallback,
  };
}

const WIDTH_PRESETS = [
  { id: 'thin', label: '얇게', px: 2.5 },
  { id: 'med', label: '보통', px: 4.5 },
  { id: 'thick', label: '굵게', px: 8 },
] as const;

function midpoint(a: StrokePoint, b: StrokePoint): { x: number; y: number } {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function strokeWidthForPressure(s: Stroke, pressure: number): number {
  return s.eraser
    ? s.width * 3.2
    : Math.max(1.2, s.width * (0.65 + pressure * 0.75));
}

function applyStrokeStyle(
  ctx: CanvasRenderingContext2D,
  s: Stroke,
  colors: ResolvedColorMap
) {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (s.eraser) {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.fillStyle = 'rgba(0,0,0,1)';
  } else {
    ctx.globalCompositeOperation = 'source-over';
    const color = colors[s.colorId] || colors.ink;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
  }
}

/**
 * Draws the newly appended smoothed segment ending at point index `lastIdx`.
 * Uses quadratic Bezier curves through consecutive midpoints for C1-smooth handwriting.
 */
function drawIncrementalSegment(
  ctx: CanvasRenderingContext2D,
  s: Stroke,
  lastIdx: number,
  colors: ResolvedColorMap
) {
  const pts = s.points;
  if (lastIdx < 1 || lastIdx >= pts.length) return;
  ctx.save();
  applyStrokeStyle(ctx, s, colors);

  if (lastIdx === 1) {
    const p0 = pts[0];
    const p1 = pts[1];
    const m = midpoint(p0, p1);
    ctx.lineWidth = strokeWidthForPressure(s, (p0.pressure + p1.pressure) / 2);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(m.x, m.y);
    ctx.stroke();
  } else {
    const pPrev = pts[lastIdx - 2];
    const pCtrl = pts[lastIdx - 1];
    const pCurr = pts[lastIdx];
    const mStart = midpoint(pPrev, pCtrl);
    const mEnd = midpoint(pCtrl, pCurr);
    ctx.lineWidth = strokeWidthForPressure(s, (pCtrl.pressure + pCurr.pressure) / 2);
    ctx.beginPath();
    ctx.moveTo(mStart.x, mStart.y);
    ctx.quadraticCurveTo(pCtrl.x, pCtrl.y, mEnd.x, mEnd.y);
    ctx.stroke();
  }

  ctx.restore();
}

/** Draws the final half-segment tail when a stroke finishes. */
function drawTailSegment(
  ctx: CanvasRenderingContext2D,
  s: Stroke,
  colors: ResolvedColorMap
) {
  const pts = s.points;
  if (pts.length < 2) return;
  const pPrev = pts[pts.length - 2];
  const pLast = pts[pts.length - 1];
  const m = midpoint(pPrev, pLast);
  ctx.save();
  applyStrokeStyle(ctx, s, colors);
  ctx.lineWidth = strokeWidthForPressure(s, pLast.pressure);
  ctx.beginPath();
  ctx.moveTo(m.x, m.y);
  ctx.lineTo(pLast.x, pLast.y);
  ctx.stroke();
  ctx.restore();
}

function drawStroke(
  ctx: CanvasRenderingContext2D,
  s: Stroke,
  colors: ResolvedColorMap
) {
  const pts = s.points;
  if (pts.length === 0) return;
  if (pts.length === 1) {
    const p = pts[0];
    const r = Math.max(1, strokeWidthForPressure(s, p.pressure) / 2);
    ctx.save();
    applyStrokeStyle(ctx, s, colors);
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  for (let i = 1; i < pts.length; i++) {
    drawIncrementalSegment(ctx, s, i, colors);
  }
  drawTailSegment(ctx, s, colors);
}

export const WhiteboardOverlay = React.memo(
  forwardRef<WhiteboardOverlayHandle, WhiteboardOverlayProps>(function WhiteboardOverlay(
    {
      open,
      cardKey,
      theme,
      penOnly: penOnlyProp,
      onPenOnlyChange,
      showGrid: showGridProp,
      onShowGridChange,
      onClose,
    },
    ref
  ) {
    const isEink = theme === 'eink';
    // E-ink tokens are all black, so it gets the one ink pen.
    const palette = isEink ? PEN_TOKENS.slice(0, 1) : PEN_TOKENS;

    const layerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const canvasRectRef = useRef<DOMRect | null>(null);
    const colorCacheRef = useRef<{
      theme: WhiteboardOverlayProps['theme'];
      map: ResolvedColorMap;
    } | null>(null);
    const openRef = useRef(open);
    openRef.current = open;
    const strokesRef = useRef<Stroke[]>([]);
    const redoStrokesRef = useRef<Stroke[]>([]);
    const activeStrokeRef = useRef<Stroke | null>(null);
    const activePointerIdRef = useRef<number | null>(null);

    const [colorId, setColorId] = useState<PenTokenId>('ink');
    const [widthIdx, setWidthIdx] = useState(1);
    const [eraserMode, setEraserMode] = useState(false);
    const [hideStrokes, setHideStrokes] = useState(false);
    const [localPenOnly, setLocalPenOnly] = useState(false);
    const [localShowGrid, setLocalShowGrid] = useState(false);
    const [strokeCount, setStrokeCount] = useState(0);
    const [redoCount, setRedoCount] = useState(0);

    const penOnly = penOnlyProp ?? localPenOnly;
    const showGrid = showGridProp ?? localShowGrid;

    const togglePenOnly = () => {
      const next = !penOnly;
      if (onPenOnlyChange) onPenOnlyChange(next);
      else setLocalPenOnly(next);
    };

    const toggleShowGrid = () => {
      const next = !showGrid;
      if (onShowGridChange) onShowGridChange(next);
      else setLocalShowGrid(next);
    };

    const activeColorId: PenTokenId = isEink ? 'ink' : colorId;
    const currentWidth = WIDTH_PRESETS[widthIdx]?.px ?? 4.5;

    const getColorMap = useCallback((): ResolvedColorMap => {
      const cached = colorCacheRef.current;
      if (cached && cached.theme === theme) {
        return cached.map;
      }
      const map = resolveColorMap(isEink);
      colorCacheRef.current = { theme, map };
      return map;
    }, [theme, isEink]);

    /** Sizes the canvas to its box, caches its DOMRect, and returns a context in CSS pixels. */
    const syncCanvasSize = useCallback((): {
      ctx: CanvasRenderingContext2D;
      rect: DOMRect;
      resized: boolean;
    } | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      canvasRectRef.current = rect;
      const targetW = Math.max(1, Math.round(rect.width * dpr));
      const targetH = Math.max(1, Math.round(rect.height * dpr));
      let resized = false;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        resized = true;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { ctx, rect, resized };
    }, []);

    const redrawAll = useCallback(() => {
      const synced = syncCanvasSize();
      if (!synced) return;
      const { ctx, rect } = synced;
      const colors = getColorMap();
      ctx.clearRect(0, 0, rect.width, rect.height);
      for (const s of strokesRef.current) {
        drawStroke(ctx, s, colors);
      }
      if (activeStrokeRef.current) {
        drawStroke(ctx, activeStrokeRef.current, colors);
      }
    }, [syncCanvasSize, getColorMap]);

    const resetActiveStroke = useCallback(() => {
      activePointerIdRef.current = null;
      activeStrokeRef.current = null;
    }, []);

    const handleUndoStroke = useCallback(() => {
      if (strokesRef.current.length === 0) return;
      const popped = strokesRef.current.pop();
      if (popped) {
        redoStrokesRef.current.push(popped);
      }
      setStrokeCount(strokesRef.current.length);
      setRedoCount(redoStrokesRef.current.length);
      redrawAll();
    }, [redrawAll]);

    const handleRedoStroke = useCallback(() => {
      if (redoStrokesRef.current.length === 0) return;
      const restored = redoStrokesRef.current.pop();
      if (restored) {
        strokesRef.current.push(restored);
      }
      setStrokeCount(strokesRef.current.length);
      setRedoCount(redoStrokesRef.current.length);
      redrawAll();
    }, [redrawAll]);

    const handleClear = useCallback(() => {
      strokesRef.current = [];
      redoStrokesRef.current = [];
      activeStrokeRef.current = null;
      setStrokeCount(0);
      setRedoCount(0);
      redrawAll();
    }, [redrawAll]);

    useImperativeHandle(
      ref,
      () => ({
        undo: handleUndoStroke,
        redo: handleRedoStroke,
      }),
      [handleUndoStroke, handleRedoStroke]
    );

    // Move keyboard focus out of the card iframe onto the whiteboard container when opened.
    useEffect(() => {
      if (!open) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== layerRef.current) {
        try {
          active.blur();
        } catch {
          // Ignore blur errors
        }
      }
      try {
        layerRef.current?.focus({ preventScroll: true });
      } catch {
        layerRef.current?.focus();
      }
    }, [open]);

    // Auto-clear canvas whenever card changes (standard AnkiDroid behavior)
    useEffect(() => {
      if (
        !openRef.current &&
        strokesRef.current.length === 0 &&
        redoStrokesRef.current.length === 0 &&
        activeStrokeRef.current === null
      ) {
        return;
      }
      strokesRef.current = [];
      redoStrokesRef.current = [];
      resetActiveStroke();
      setStrokeCount(0);
      setRedoCount(0);
      if (openRef.current) {
        redrawAll();
      }
    }, [cardKey, redrawAll, resetActiveStroke]);

    // Resize canvas cleanly when opened, resized, or theme changes (re-resolving semantic tokens).
    useEffect(() => {
      colorCacheRef.current = null;
      if (!open) {
        canvasRectRef.current = null;
        return;
      }
      resetActiveStroke();
      redrawAll();
      const raf =
        typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame(() => {
              colorCacheRef.current = null;
              redrawAll();
            })
          : 0;
      const onResize = () => redrawAll();
      window.addEventListener('resize', onResize);
      return () => {
        if (raf && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(raf);
        }
        window.removeEventListener('resize', onResize);
        resetActiveStroke();
      };
    }, [open, theme, redrawAll, resetActiveStroke]);

    // Capture-phase shortcuts while whiteboard is open:
    // Ctrl/Cmd+Z undoes a stroke BEFORE StudyView's Anki review undo; Escape closes whiteboard.
    useEffect(() => {
      if (!open) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.isComposing) return;
        if (hasOpenModal()) return;
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
        ) {
          return;
        }

        if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
          e.preventDefault();
          e.stopImmediatePropagation();
          onClose();
          return;
        }

        if ((e.ctrlKey || e.metaKey) && !e.altKey) {
          const lower = e.key.toLowerCase();
          if (lower === 'z') {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (e.shiftKey) {
              handleRedoStroke();
            } else {
              handleUndoStroke();
            }
            return;
          }
          if (lower === 'y' && !e.shiftKey) {
            e.preventDefault();
            e.stopImmediatePropagation();
            handleRedoStroke();
          }
        }
      };
      window.addEventListener('keydown', onKeyDown, true);
      return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [open, onClose, handleUndoStroke, handleRedoStroke]);

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (hideStrokes) return;
      if (penOnly && e.pointerType !== 'pen') return;
      if (activePointerIdRef.current !== null) return;
      // Ensure focus leaves the card iframe if the user interacted with it while strokes were hidden
      if (document.activeElement?.tagName === 'IFRAME') {
        try {
          (document.activeElement as HTMLElement).blur();
          layerRef.current?.focus({ preventScroll: true });
        } catch {
          // Ignore focus errors
        }
      }
      // Allow primary button (0) or stylus barrel eraser button (5 / buttons bit 32)
      const isBarrelEraser =
        e.pointerType === 'pen' && ((e.buttons & 32) !== 0 || e.button === 5);
      if (e.button !== 0 && !isBarrelEraser) return;

      const canvas = canvasRef.current;
      if (!canvas) return;
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Pointer already gone
      }
      activePointerIdRef.current = e.pointerId;
      const synced = syncCanvasSize();
      if (!synced) return;
      if (synced.resized) {
        redrawAll();
      }
      const { rect } = synced;
      const pressure =
        e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5;
      activeStrokeRef.current = {
        points: [{ x: e.clientX - rect.left, y: e.clientY - rect.top, pressure }],
        colorId: activeColorId,
        width: currentWidth,
        eraser: eraserMode || isBarrelEraser,
      };
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const stroke = activeStrokeRef.current;
      if (activePointerIdRef.current !== e.pointerId || !stroke) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvasRectRef.current ?? syncCanvasSize()?.rect;
      if (!rect) return;
      const pressure =
        e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5;
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const prev = stroke.points[stroke.points.length - 1];
      // Skip duplicate micro-jitter samples to keep Bezier curves clean
      if (prev && Math.hypot(x - prev.x, y - prev.y) < 1.2) return;

      stroke.points.push({ x, y, pressure });
      const ctx = canvas.getContext('2d');
      if (ctx) {
        drawIncrementalSegment(ctx, stroke, stroke.points.length - 1, getColorMap());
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
        redoStrokesRef.current = [];
        setStrokeCount(strokesRef.current.length);
        setRedoCount(0);
        const ctx = canvasRef.current?.getContext('2d');
        if (ctx && canvasRectRef.current) {
          const colors = getColorMap();
          if (stroke.points.length === 1) {
            drawStroke(ctx, stroke, colors);
          } else {
            drawTailSegment(ctx, stroke, colors);
          }
        } else {
          redrawAll();
        }
      }
    };

    if (!open) return null;

    return (
      <div
        ref={layerRef}
        tabIndex={-1}
        className={`amgi-wb-layer ${hideStrokes ? 'is-passthrough' : ''}`}
        aria-label="필기장"
      >
        {showGrid && !hideStrokes && (
          <div className="amgi-wb-grid" aria-hidden="true">
            <div className="amgi-wb-grid-box" />
          </div>
        )}

        <canvas
          ref={canvasRef}
          className={`amgi-wb-canvas ${hideStrokes ? 'is-hidden' : ''}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          onLostPointerCapture={finishStroke}
        />

        <div className="amgi-wb-toolbar" role="toolbar" aria-label="필기장 도구">
          <div className="amgi-wb-row">
            {!isEink && (
              <div className="amgi-wb-colors" role="group" aria-label="펜 색상">
                {palette.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`amgi-wb-swatch ${!eraserMode && !hideStrokes && colorId === p.id ? 'active' : ''}`}
                    aria-label={`${p.label} 펜`}
                    aria-pressed={!eraserMode && !hideStrokes && colorId === p.id}
                    onClick={() => {
                      setColorId(p.id);
                      setEraserMode(false);
                      setHideStrokes(false);
                    }}
                  >
                    <span className="amgi-wb-swatch-dot" style={{ background: `var(${p.token})` }} />
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              className={`amgi-wb-btn ${!eraserMode && !hideStrokes ? 'active' : ''}`}
              aria-label={`펜 굵기 변경 (${WIDTH_PRESETS[widthIdx].label})`}
              title={`펜 굵기: ${WIDTH_PRESETS[widthIdx].label}`}
              onClick={() => {
                if (eraserMode || hideStrokes) {
                  setEraserMode(false);
                  setHideStrokes(false);
                } else {
                  setWidthIdx((i) => (i + 1) % WIDTH_PRESETS.length);
                }
              }}
            >
              <IconPen size={18} />
              <span className="amgi-wb-size-tag">{WIDTH_PRESETS[widthIdx].label}</span>
            </button>

            <button
              type="button"
              className={`amgi-wb-btn ${eraserMode && !hideStrokes ? 'active' : ''}`}
              aria-label="지우개"
              aria-pressed={eraserMode && !hideStrokes}
              title="지우개 (S펜 버튼 지원)"
              onClick={() => {
                setHideStrokes(false);
                setEraserMode((v) => !v);
              }}
            >
              <IconEraser size={18} />
            </button>

            <button
              type="button"
              className="amgi-wb-btn amgi-wb-close"
              aria-label="필기장 닫기"
              title="필기장 닫기 (Esc)"
              onClick={onClose}
            >
              <IconClose size={18} />
            </button>
          </div>

          <div className="amgi-wb-row">
            <button
              type="button"
              className={`amgi-wb-btn ${penOnly ? 'active' : ''}`}
              aria-label="S펜 전용 (손바닥 무시)"
              aria-pressed={penOnly}
              title={penOnly ? 'S펜 전용 켜짐 (손 터치 무시)' : 'S펜 전용 (손바닥 무시)'}
              onClick={togglePenOnly}
            >
              <span className="amgi-wb-text-tag">펜전용</span>
            </button>

            <button
              type="button"
              className={`amgi-wb-btn ${showGrid ? 'active' : ''}`}
              aria-label="한자 글씨 격자"
              aria-pressed={showGrid}
              title="한자·글씨 연습 격자 (田)"
              onClick={toggleShowGrid}
            >
              <IconGrid size={18} />
            </button>

            <button
              type="button"
              className={`amgi-wb-btn ${hideStrokes ? 'active' : ''}`}
              aria-label={hideStrokes ? '필기 다시 보기' : '획 숨기기 (카드 스크롤)'}
              aria-pressed={hideStrokes}
              title={hideStrokes ? '필기 다시 보기' : '획 숨기고 카드 스크롤'}
              onClick={() => setHideStrokes((v) => !v)}
            >
              <IconEye size={18} />
            </button>

            <button
              type="button"
              className="amgi-wb-btn"
              aria-label="획 되돌리기"
              title="획 되돌리기 (Ctrl+Z)"
              disabled={strokeCount === 0}
              onClick={handleUndoStroke}
            >
              <IconUndo size={18} />
            </button>

            <button
              type="button"
              className="amgi-wb-btn"
              aria-label="획 다시 실행"
              title="획 다시 실행 (Ctrl+Shift+Z)"
              disabled={redoCount === 0}
              onClick={handleRedoStroke}
            >
              <IconRedo size={18} />
            </button>

            <button
              type="button"
              className="amgi-wb-btn"
              aria-label="전체 지우기"
              title="전체 지우기"
              disabled={strokeCount === 0}
              onClick={handleClear}
            >
              <IconTrash size={18} />
            </button>
          </div>
        </div>
      </div>
    );
  })
);

export default WhiteboardOverlay;
