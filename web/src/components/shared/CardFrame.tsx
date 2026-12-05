import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  type CSSProperties,
} from 'react';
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

/**
 * Reads the resolved theme tokens from the app's root element. Called when a message is sent,
 * after the app has applied `data-theme`, so the frame always gets the current palette.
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
}

export interface CardFrameHandle {
  render: (payload: CardRenderPayload) => void;
  setTheme: (theme: ResolvedTheme) => void;
  setFontScale: (fontScale: number) => void;
  setLineHeight: (lineHeight: number) => void;
  scrollCard: (direction: 'up' | 'down', repeat: boolean) => void;
  hanjaKey: (action: 'open' | 'next' | 'prev') => void;
  getTypedAnswer: () => Promise<string>;
}

type FrameOutboundMessage =
  | ({ type: 'render'; colors: FrameThemeColors; fontFaces: string } & CardRenderPayload)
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

export const CardFrame = forwardRef<CardFrameHandle, CardFrameProps>(
  function CardFrame(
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
    const iframeRef = useRef<HTMLIFrameElement | null>(null);
    const loadedRef = useRef(false);
    const readyRef = useRef(false);
    const queueRef = useRef<FrameOutboundMessage[]>([]);
    const typedAnswerResolversRef = useRef<Array<(val: string) => void>>([]);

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

    // Listen for messages coming from this iframe instance
    useEffect(() => {
      const onMessage = (event: MessageEvent) => {
        const win = iframeRef.current?.contentWindow;
        if (!win || event.source !== win) return;
        // The frame is served by the same host (/media/__amgi_frame.html).
        if (event.origin !== window.location.origin) return;
        const data = event.data as Record<string, unknown> | null;
        if (!data || typeof data !== 'object') return;

        switch (data.type) {
          case 'frameReady':
            readyRef.current = true;
            flushQueue();
            callbacksRef.current.onFrameReady?.();
            break;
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

    // Sync theme/fontScale/lineHeight/interaction props dynamically. The app sets `data-theme`
    // on the root in an effect that runs after this one, so read the token colours on the next frame.
    useEffect(() => {
      postToFrame({ type: 'setTheme', theme, colors: readFrameColors() });
      if (typeof requestAnimationFrame !== 'function') return;
      const raf = requestAnimationFrame(() => {
        postToFrame({ type: 'setTheme', theme, colors: readFrameColors() });
      });
      return () => cancelAnimationFrame(raf);
    }, [theme, postToFrame]);

    useEffect(() => {
      if (fontScale !== undefined) {
        postToFrame({ type: 'setFontScale', fontScale });
      }
    }, [fontScale, postToFrame]);

    useEffect(() => {
      if (lineHeight !== undefined) {
        postToFrame({ type: 'setLineHeight', lineHeight });
      }
    }, [lineHeight, postToFrame]);

    useEffect(() => {
      if (tapToFlip !== undefined) {
        postToFrame({ type: 'setTapToFlip', tapToFlip });
      }
    }, [tapToFlip, postToFrame]);

    useEffect(() => {
      if (hanjaEnabled !== undefined) {
        postToFrame({ type: 'setHanjaEnabled', hanjaEnabled });
      }
    }, [hanjaEnabled, postToFrame]);

    useEffect(() => {
      if (swipeEnabled !== undefined) {
        postToFrame({ type: 'setSwipeEnabled', swipeEnabled });
      }
    }, [swipeEnabled, postToFrame]);

    useEffect(() => {
      if (bottomInset !== undefined) {
        postToFrame({ type: 'setBottomInset', bottomInset });
      }
    }, [bottomInset, postToFrame]);

    useImperativeHandle(
      ref,
      () => ({
        render(payload: CardRenderPayload) {
          const defs = defaultsRef.current;
          postToFrame({
            type: 'render',
            colors: readFrameColors(),
            fontFaces: collectFontFaceCss(),
            ...payload,
            theme: payload.theme ?? defs.theme,
            fontScale: payload.fontScale ?? defs.fontScale,
            lineHeight: payload.lineHeight ?? defs.lineHeight,
            tapToFlip: payload.tapToFlip ?? defs.tapToFlip,
            hanjaEnabled: payload.hanjaEnabled ?? defs.hanjaEnabled,
            swipeEnabled: payload.swipeEnabled ?? defs.swipeEnabled,
            bottomInset: payload.bottomInset ?? defs.bottomInset,
          });
        },
        setTheme(nextTheme: ResolvedTheme) {
          postToFrame({ type: 'setTheme', theme: nextTheme, colors: readFrameColors() });
        },
        setFontScale(nextScale: number) {
          postToFrame({ type: 'setFontScale', fontScale: nextScale });
        },
        setLineHeight(nextLineHeight: number) {
          postToFrame({ type: 'setLineHeight', lineHeight: nextLineHeight });
        },
        scrollCard(direction, repeat) {
          postToFrame({ type: 'scroll', direction, repeat });
        },
        hanjaKey(action: 'open' | 'next' | 'prev') {
          if (defaultsRef.current.hanjaEnabled === false) return;
          postToFrame({ type: 'hanjaKey', action });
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
      [postToFrame]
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
  }
);

export default CardFrame;
