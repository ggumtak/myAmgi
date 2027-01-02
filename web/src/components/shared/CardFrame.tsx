import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type CSSProperties,
} from 'react';
import { timings } from '../../phoneTimings';
import type { ResolvedTheme } from '../../context/AppContext';

/** Theme token values (without the `--` prefix) handed to the frame as `--amgi-<name>`. */
export type FrameThemeColors = Record<string, string>;

/** App tokens the card frame paints with (docs/UI_SPEC.md §6). */
const FRAME_COLOR_TOKENS = [
  'surface',
  'surface-2',
  'text',
  'text-2',
  'line',
  'blue',
  'blue-text',
  'blue-soft',
  'green-soft',
  'red-soft',
] as const;

let frameColorsCache: { theme: ResolvedTheme; colors: FrameThemeColors } | null = null;

/**
 * Reads the resolved theme tokens from the app's root element.
 */
function readFrameColors(): FrameThemeColors {
  const out: FrameThemeColors = {};
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') return out;
  const cs = getComputedStyle(document.documentElement);
  for (const token of FRAME_COLOR_TOKENS) {
    const value = cs.getPropertyValue(`--${token}`).trim();
    if (value) out[token] = value;
  }
  return out;
}

/**
 * Cached theme tokens keyed by `theme`; refreshed on theme changes inside a single rAF
 * after the app has applied `data-theme`.
 */
function getFrameColors(theme: ResolvedTheme, forceRefresh = false): FrameThemeColors {
  if (!forceRefresh && frameColorsCache && frameColorsCache.theme === theme) {
    return frameColorsCache.colors;
  }
  const colors = readFrameColors();
  frameColorsCache = { theme, colors };
  return colors;
}

let fontFaceCssCache: string | null = null;

/**
 * The app's bundled @font-face rules (Pretendard) with absolute URLs, so the card frame, a
 * separate document under /media/, renders cards in the same typeface as the UI.
 */
function collectFontFaceCss(): string {
  if (fontFaceCssCache !== null) return fontFaceCssCache;
  const parts: string[] = [];
  try {
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      const base = sheet.href ?? document.baseURI;
      for (const rule of Array.from(rules)) {
        if (rule.type !== CSSRule.FONT_FACE_RULE) continue;
        const text = rule.cssText;
        if (!/pretendard/i.test(text)) continue;
        parts.push(
          text.replace(/url\((['"]?)([^'")]+)\1\)/g, (_m, _q: string, url: string) => {
            try {
              return `url("${new URL(url, base).href}")`;
            } catch {
              return `url("${url}")`;
            }
          })
        );
      }
    }
  } catch {
    // No stylesheet access (tests, very old WebView): the frame falls back to system fonts.
  }
  fontFaceCssCache = parts.join('\n');
  return fontFaceCssCache;
}

export interface CardRenderPayload {
  side: 'question' | 'answer';
  html: string;
  css?: string;
  bodyClass?: string;
  preloadAnswerHtml?: string;
  theme?: ResolvedTheme;
  fontScale?: number;
  lineHeight?: number;
  tapToFlip?: boolean;
  hanjaEnabled?: boolean;
  swipeEnabled?: boolean;
  bottomInset?: number;
}

export interface CardFrameProps {
  className?: string;
  style?: CSSProperties;
  theme?: ResolvedTheme;
  fontScale?: number;
  lineHeight?: number;
  tapToFlip?: boolean;
  hanjaEnabled?: boolean;
  swipeEnabled?: boolean;
  bottomInset?: number;
  title?: string;
  measureStudy?: boolean;
  onFrameReady?: () => void;
  onRendered?: (side: 'question' | 'answer') => void;
  onCardTap?: () => void;
  onPlaySound?: (tag: string) => void;
  onTypeAnsSubmit?: (value: string) => void;
  onHanjaLookup?: (text: string, sentence?: string) => void;
  onBridgeCommand?: (cmd: string) => void;
  /** A keydown inside the card outside its inputs (the frame forwards it). */
  onKey?: (ev: CardFrameKeyEvent) => boolean;
  /** An input / textarea / contenteditable inside the card gained or lost focus. */
  onInputFocusChange?: (focused: boolean) => void;
  /** Whether the card content overflows below the visible fold. */
  onScrollStateChange?: (canScrollDown: boolean) => void;
  /** Live horizontal drag offset (px) while swiping an answer card. */
  onSwipeProgress?: (dx: number) => void;
  /** Committed horizontal swipe direction on an answer card. */
  onSwipe?: (dir: 'left' | 'right') => void;
}

export interface CardFrameKeyEvent {
  key: string;
  code: string;
  shift: boolean;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  repeat: boolean;
  /** False when a script in the card made the key press. */
  trusted?: boolean;
}

export interface CardFrameHandle {
  render: (payload: CardRenderPayload, onContent?: (qa: HTMLElement) => void) => void;
  setTheme: (theme: ResolvedTheme) => void;
  setFontScale: (fontScale: number) => void;
  setLineHeight: (lineHeight: number) => void;
  scrollCard: (direction: 'up' | 'down', repeat: boolean) => void;
  hanjaKey: (action: 'open' | 'next' | 'prev') => void;
  getTypedAnswer: () => Promise<string>;
  /** What the type-answer box holds right now, read before the frame is replaced. */
  typedText: () => string;
}

type FrameOutboundMessage =
  | ({ type: 'render'; colors: FrameThemeColors; contentId?: number } & CardRenderPayload)
  | { type: 'setFontFaces'; css: string }
  | { type: 'setTheme'; theme: ResolvedTheme; colors: FrameThemeColors }
  | { type: 'setFontScale'; fontScale: number }
  | { type: 'setLineHeight'; lineHeight: number }
  | { type: 'setTapToFlip'; tapToFlip: boolean }
  | { type: 'setHanjaEnabled'; hanjaEnabled: boolean }
  | { type: 'setSwipeEnabled'; swipeEnabled: boolean }
  | { type: 'setBottomInset'; bottomInset: number }
  | { type: 'scroll'; direction: 'up' | 'down'; repeat: boolean }
  | { type: 'hanjaKey'; action: 'open' | 'next' | 'prev' }
  | { type: 'getTypedAnswer' };

export const CardFrame = memo(
  forwardRef<CardFrameHandle, CardFrameProps>(function CardFrame(
    {
      className,
      style,
      theme = 'light',
      fontScale,
      lineHeight,
      tapToFlip,
      hanjaEnabled,
      swipeEnabled,
      bottomInset,
      title = '카드 영역',
      measureStudy,
      onFrameReady,
      onRendered,
      onCardTap,
      onPlaySound,
      onTypeAnsSubmit,
      onHanjaLookup,
      onBridgeCommand,
      onKey,
      onInputFocusChange,
      onScrollStateChange,
      onSwipeProgress,
      onSwipe,
    },
    ref
  ) {
    const renderId = useRef(0);
    const measured = useRef<((at?: number) => void) | undefined>(undefined);
    const contentReady = useRef<((qa: HTMLElement) => void) | undefined>(undefined);
    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const loadedRef = useRef(false);
    const readyRef = useRef<Document | null>(null);
    const queueRef = useRef<FrameOutboundMessage[]>([]);
    const typedAnswerResolversRef = useRef<Array<(val: string) => void>>([]);
    const lastSentRef = useRef<{
      theme?: ResolvedTheme;
      fontScale?: number;
      lineHeight?: number;
      tapToFlip?: boolean;
      hanjaEnabled?: boolean;
      swipeEnabled?: boolean;
      bottomInset?: number;
    }>({});

    const callbacksRef = useRef({
      onFrameReady,
      onRendered,
      onCardTap,
      onPlaySound,
      onTypeAnsSubmit,
      onHanjaLookup,
      onBridgeCommand,
      onKey,
      onInputFocusChange,
      onScrollStateChange,
      onSwipeProgress,
      onSwipe,
    });
    callbacksRef.current = {
      onFrameReady,
      onRendered,
      onCardTap,
      onPlaySound,
      onTypeAnsSubmit,
      onHanjaLookup,
      onBridgeCommand,
      onKey,
      onInputFocusChange,
      onScrollStateChange,
      onSwipeProgress,
      onSwipe,
    };

    const defaultsRef = useRef({
      theme,
      fontScale,
      lineHeight,
      tapToFlip,
      hanjaEnabled,
      swipeEnabled,
      bottomInset,
    });
    defaultsRef.current = {
      theme,
      fontScale,
      lineHeight,
      tapToFlip,
      hanjaEnabled,
      swipeEnabled,
      bottomInset,
    };

    const flushQueue = useCallback(() => {
      const win = iframeRef.current?.contentWindow;
      if (!win || (!loadedRef.current && !readyRef.current)) return;
      const queued = queueRef.current;
      if (queued.length === 0) return;
      queueRef.current = [];
      for (const msg of queued) {
        win.postMessage(msg, window.location.origin);
      }
    }, []);

    const postToFrame = useCallback(
      (msg: FrameOutboundMessage) => {
        const win = iframeRef.current?.contentWindow;
        if (win && (loadedRef.current || readyRef.current)) {
          flushQueue();
          win.postMessage(msg, window.location.origin);
        } else {
          queueRef.current.push(msg);
        }
      },
      [flushQueue]
    );

    // Listen before a cached frame can announce itself, even on a busy page.
    useLayoutEffect(() => {
      const onMessage = (event: MessageEvent) => {
        const win = iframeRef.current?.contentWindow;
        if (!win || event.source !== win) return;
        // The frame is served by the same host (/media/__amgi_frame.html).
        if (event.origin !== window.location.origin) return;
        const data = event.data as Record<string, unknown> | null;
        if (!data || typeof data !== 'object') return;

        switch (data.type) {
          case 'frameReady': {
            const doc = iframeRef.current?.contentDocument;
            if (!doc || readyRef.current === doc) break;
            readyRef.current = doc;
            const fontFaces = collectFontFaceCss();
            if (fontFaces) {
              win.postMessage({ type: 'setFontFaces', css: fontFaces }, window.location.origin);
            }
            flushQueue();
            callbacksRef.current.onFrameReady?.();
            break;
          }
          case 'contentReady': {
            if (data.id !== renderId.current || !contentReady.current) break;
            const inspect = contentReady.current;
            const complete = measured.current;
            const at = complete && timings.stamp();
            measured.current = undefined;
            contentReady.current = undefined;
            const qa = iframeRef.current?.contentDocument?.getElementById('qa');
            if (qa) inspect(qa);
            complete?.(at);
            break;
          }
          case 'rendered':
            callbacksRef.current.onRendered?.(
              data.side === 'answer' ? 'answer' : 'question'
            );
            break;
          case 'cardTap':
            callbacksRef.current.onCardTap?.();
            break;
          case 'playSound':
            if (typeof data.tag === 'string') {
              callbacksRef.current.onPlaySound?.(data.tag);
            }
            break;
          case 'typeAnsSubmit':
            callbacksRef.current.onTypeAnsSubmit?.(
              typeof data.value === 'string' ? data.value : ''
            );
            break;
          case 'hanjaLookup':
            if (
              defaultsRef.current.hanjaEnabled !== false &&
              typeof data.text === 'string' &&
              data.text.length > 0
            ) {
              callbacksRef.current.onHanjaLookup?.(
                data.text,
                typeof data.sentence === 'string' && data.sentence.length > 0
                  ? data.sentence
                  : undefined
              );
            }
            break;
          case 'typedAnswer': {
            const val = typeof data.value === 'string' ? data.value : '';
            const resolvers = typedAnswerResolversRef.current.splice(0);
            for (const resolve of resolvers) {
              resolve(val);
            }
            break;
          }
          case 'bridgeCommand':
            if (typeof data.cmd === 'string') {
              callbacksRef.current.onBridgeCommand?.(data.cmd);
            }
            break;
          case 'key':
            if (typeof data.key === 'string' && data.key.length > 0) {
              callbacksRef.current.onKey?.({
                key: data.key,
                code: typeof data.code === 'string' ? data.code : '',
                shift: data.shift === true,
                ctrl: data.ctrl === true,
                meta: data.meta === true,
                alt: data.alt === true,
                repeat: data.repeat === true,
                trusted: data.trusted !== false,
              });
            }
            break;
          case 'inputFocus':
            callbacksRef.current.onInputFocusChange?.(data.focused === true);
            break;
          case 'scrollState':
            callbacksRef.current.onScrollStateChange?.(data.canScrollDown === true);
            break;
          case 'cardSwipeProgress':
            if (typeof data.dx === 'number' && Number.isFinite(data.dx)) {
              callbacksRef.current.onSwipeProgress?.(data.dx);
            }
            break;
          case 'cardSwipe':
            if (data.dir === 'left' || data.dir === 'right') {
              callbacksRef.current.onSwipe?.(data.dir);
            }
            break;
          default:
            break;
        }
      };

      const frame = iframeRef.current;
      const onFrameKey = (event: Event) => {
        if (callbacksRef.current.onKey?.((event as CustomEvent<CardFrameKeyEvent>).detail)) {
          event.preventDefault();
        }
      };
      frame?.addEventListener('amgi-card-key', onFrameKey);
      window.addEventListener('message', onMessage);
      return () => {
        contentReady.current = undefined;
        measured.current = undefined;
        frame?.removeEventListener('amgi-card-key', onFrameKey);
        window.removeEventListener('message', onMessage);
        // The frame is going away with whatever had focus inside it.
        callbacksRef.current.onInputFocusChange?.(false);
        const pending = typedAnswerResolversRef.current.splice(0);
        for (const resolve of pending) {
          resolve('');
        }
      };
    }, [flushQueue]);

    // Sync theme dynamically. The app sets `data-theme` on the root in an effect that runs
    // after this one, so refresh the cached token colours once on the next animation frame.
    useEffect(() => {
      if (typeof requestAnimationFrame !== 'function') {
        const colors = getFrameColors(theme, true);
        lastSentRef.current.theme = theme;
        postToFrame({ type: 'setTheme', theme, colors });
        return;
      }
      const raf = requestAnimationFrame(() => {
        const colors = getFrameColors(theme, true);
        lastSentRef.current.theme = theme;
        postToFrame({ type: 'setTheme', theme, colors });
      });
      return () => cancelAnimationFrame(raf);
    }, [theme, postToFrame]);

    useEffect(() => {
      if (fontScale !== undefined && lastSentRef.current.fontScale !== fontScale) {
        lastSentRef.current.fontScale = fontScale;
        postToFrame({ type: 'setFontScale', fontScale });
      }
    }, [fontScale, postToFrame]);

    useEffect(() => {
      if (lineHeight !== undefined && lastSentRef.current.lineHeight !== lineHeight) {
        lastSentRef.current.lineHeight = lineHeight;
        postToFrame({ type: 'setLineHeight', lineHeight });
      }
    }, [lineHeight, postToFrame]);

    useEffect(() => {
      if (tapToFlip !== undefined && lastSentRef.current.tapToFlip !== tapToFlip) {
        lastSentRef.current.tapToFlip = tapToFlip;
        postToFrame({ type: 'setTapToFlip', tapToFlip });
      }
    }, [tapToFlip, postToFrame]);

    useEffect(() => {
      if (hanjaEnabled !== undefined && lastSentRef.current.hanjaEnabled !== hanjaEnabled) {
        lastSentRef.current.hanjaEnabled = hanjaEnabled;
        postToFrame({ type: 'setHanjaEnabled', hanjaEnabled });
      }
    }, [hanjaEnabled, postToFrame]);

    useEffect(() => {
      if (swipeEnabled !== undefined && lastSentRef.current.swipeEnabled !== swipeEnabled) {
        lastSentRef.current.swipeEnabled = swipeEnabled;
        postToFrame({ type: 'setSwipeEnabled', swipeEnabled });
      }
    }, [swipeEnabled, postToFrame]);

    useEffect(() => {
      if (bottomInset !== undefined && lastSentRef.current.bottomInset !== bottomInset) {
        lastSentRef.current.bottomInset = bottomInset;
        postToFrame({ type: 'setBottomInset', bottomInset });
      }
    }, [bottomInset, postToFrame]);

    useImperativeHandle(
      ref,
      () => ({
        render(payload: CardRenderPayload, onContent?: (qa: HTMLElement) => void) {
          contentReady.current = onContent;
          const contentId = onContent ? ++renderId.current : undefined;
          const defs = defaultsRef.current;
          const nextTheme = payload.theme ?? defs.theme;
          const nextFontScale = payload.fontScale ?? defs.fontScale;
          const nextLineHeight = payload.lineHeight ?? defs.lineHeight;
          const nextTapToFlip = payload.tapToFlip ?? defs.tapToFlip;
          const nextHanjaEnabled = payload.hanjaEnabled ?? defs.hanjaEnabled;
          const nextSwipeEnabled = payload.swipeEnabled ?? defs.swipeEnabled;
          const nextBottomInset = payload.bottomInset ?? defs.bottomInset;
          lastSentRef.current = {
            theme: nextTheme,
            fontScale: nextFontScale,
            lineHeight: nextLineHeight,
            tapToFlip: nextTapToFlip,
            hanjaEnabled: nextHanjaEnabled,
            swipeEnabled: nextSwipeEnabled,
            bottomInset: nextBottomInset,
          };
          postToFrame({
            type: 'render',
            contentId,
            colors: getFrameColors(nextTheme),
            ...payload,
            theme: nextTheme,
            fontScale: nextFontScale,
            lineHeight: nextLineHeight,
            tapToFlip: nextTapToFlip,
            hanjaEnabled: nextHanjaEnabled,
            swipeEnabled: nextSwipeEnabled,
            bottomInset: nextBottomInset,
          });
          if (measureStudy) measured.current = timings.sent(payload.side, onContent ? undefined : iframeRef.current);
        },
        setTheme(nextTheme: ResolvedTheme) {
          lastSentRef.current.theme = nextTheme;
          postToFrame({ type: 'setTheme', theme: nextTheme, colors: getFrameColors(nextTheme, true) });
        },
        setFontScale(nextScale: number) {
          lastSentRef.current.fontScale = nextScale;
          postToFrame({ type: 'setFontScale', fontScale: nextScale });
        },
        setLineHeight(nextLineHeight: number) {
          lastSentRef.current.lineHeight = nextLineHeight;
          postToFrame({ type: 'setLineHeight', lineHeight: nextLineHeight });
        },
        scrollCard(direction, repeat) {
          postToFrame({ type: 'scroll', direction, repeat });
        },
        hanjaKey(action: 'open' | 'next' | 'prev') {
          if (defaultsRef.current.hanjaEnabled === false) return;
          postToFrame({ type: 'hanjaKey', action });
        },
        typedText() {
          try {
            const box = iframeRef.current?.contentDocument?.getElementById('typeans');
            return box && 'value' in box ? String(box.value || '') : '';
          } catch {
            return ''; // An error page in the frame is another origin.
          }
        },
        getTypedAnswer(): Promise<string> {
          return new Promise<string>((resolve) => {
            let settled = false;
            const done = (val: string) => {
              if (settled) return;
              settled = true;
              window.clearTimeout(timer);
              resolve(val);
            };
            const timer = window.setTimeout(() => {
              const idx = typedAnswerResolversRef.current.indexOf(done);
              if (idx >= 0) typedAnswerResolversRef.current.splice(idx, 1);
              done('');
            }, 600);
            typedAnswerResolversRef.current.push(done);
            postToFrame({ type: 'getTypedAnswer' });
          });
        },
      }),
      [postToFrame, measureStudy]
    );

    const handleIframeLoad = useCallback(() => {
      loadedRef.current = true;
      flushQueue();
    }, [flushQueue]);

    return (
      <iframe
        ref={iframeRef}
        src="/media/__amgi_frame.html"
        title={title}
        className={className}
        onLoad={handleIframeLoad}
        style={{
          width: '100%',
          height: '100%',
          border: 'none',
          display: 'block',
          background: 'var(--surface)',
          ...style,
        }}
      />
    );
  })
);

export default CardFrame;
