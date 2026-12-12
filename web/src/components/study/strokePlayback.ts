// Only the renderer's own declarative SVG timeline is controllable. Never run
// template code or infer a player from the deck name, button text or file name.
export function mayHaveStrokes(html: string) {
  return /<svg\b/i.test(html) && !/<script\b|[\s/]on\w+\s*=/i.test(html);
}

export function strokeRate(value: unknown) {
  return isStrokeRate(value) ? value : 1;
}

function isStrokeRate(value: unknown): value is number {
  return typeof value === 'number' && value >= 0.25 && value <= 10;
}

export function parseStrokeRate(text: string): number | null {
  const input = text.trim();
  // Accept comma keyboards too, but never coerce exponent notation or blanks.
  if (!/^(?:[0-9]{1,2}(?:[.,][0-9]{1,2})?|[.,][0-9]{1,2})$/.test(input)) return null;
  const value = Number(input.replace(',', '.'));
  return isStrokeRate(value) ? value : null;
}

function seconds(clock: string | null) {
  const match = /^(\d+(?:\.\d+)?|\.\d+)(ms|s)?$/.exec(clock?.trim() ?? '');
  return match ? Number(match[1]) / (match[2] === 'ms' ? 1000 : 1) : NaN;
}

// Accept only fixed clocks or the same clock repeated on a known SMIL button.
export function strokeTiming(begin: string | null, dur: string | null, buttonId?: string) {
  const starts = (begin ?? '0').split(';').map(s => s.trim());
  const delay = seconds(starts[0]);
  const duration = seconds(dur);
  if (!Number.isFinite(delay + duration) || duration <= 0) return null;
  if (buttonId) {
    const [trigger, offset = '0', extra] = (starts[1] ?? '').split('+');
    if (starts.length !== 2 || trigger !== buttonId + '.click' ||
        extra !== undefined || seconds(offset) !== delay) return null;
  } else if (starts.length !== 1) return null;
  return { delay, duration };
}

function hanzi(svg: SVGSVGElement) {
  return ['data-kanji', 'data-hanzi', 'data-char', 'aria-label', 'kvg:element']
    .some(key => /^\p{Script=Han}$/u.test(svg.getAttribute(key)?.trim() ?? '')) ||
    (/^z\d{4,6}$/.test(svg.id) && !!svg.querySelector('path[id^="' + svg.id + 'd"]')) ||
    !!svg.querySelector('[id^="kvg:StrokePaths_"]');
}

export interface StrokePlayer {
  svg: SVGSVGElement;
  replay: HTMLButtonElement | null;
  play: (speed: number, still: boolean) => void;
}

export function cssStrokePlayer(
  svg: SVGSVGElement, animations: Animation[], replay: HTMLButtonElement | null
): StrokePlayer | null {
  if (!animations.length) return null;
  const clipped = replay ? new Set(svg.querySelectorAll('path[clip-path]')) : null;
  for (const animation of animations) {
    const effect = animation.effect as KeyframeEffect;
    if (!('animationName' in animation) || effect?.target?.localName !== 'path' ||
        animation.playState === 'paused' || !(Number(effect.getTiming().duration) > 0)) return null;
    // An embedded AnimCJK document must have exactly one zk animation per
    // clipped path. Never change other CSS animations, including card chrome.
    const offsets = effect.getKeyframes().map(frame => frame.strokeDashoffset);
    if (clipped && (animation.animationName !== 'zk' || !clipped.delete(effect.target) ||
        !/^0(?:px)?$/.test(String(offsets[offsets.length - 1])) || effect.getTiming().iterations !== 1)) return null;
    if (new Set(offsets.filter(value => value !== undefined)).size < 2) return null;
  }
  if (clipped?.size) return null;
  const play = (speed: number, still: boolean) => {
    for (const animation of animations) {
      // playbackRate covers both the strokes and their staggered CSS delays.
      animation.playbackRate = speed;
      if (still) {
        const timing = animation.effect!.getTiming();
        animation.pause();
        animation.currentTime = (timing.delay ?? 0) + Number(timing.duration) - 0.001;
      } else {
        animation.currentTime = 0;
        animation.play();
      }
    }
  };
  return { svg, replay, play };
}

export function strokePlayer(qa: HTMLElement): StrokePlayer | null {
  const svgs = qa.querySelectorAll<SVGSVGElement>('svg:not(.replay-button svg)');
  const svg = svgs[0];
  if (svgs.length !== 1 || !hanzi(svg) || !svg.getAnimations ||
      svg.closest('a,button,[role=button],.replay-button') ||
      qa.querySelector('script,foreignObject,canvas,video,iframe,object') ||
      !svg.getClientRects().length) return null;

  const buttons = qa.querySelectorAll<HTMLButtonElement>('button:not(.replay-button)');
  const replay = buttons[0] ?? null;
  const animations = svg.getAnimations({ subtree: true });
  const nodes = svg.querySelectorAll('animate,animateTransform,animateMotion,set');
  if (!nodes.length) return replay ? null : cssStrokePlayer(svg, animations, null);

  // SMIL has no playbackRate. Keep original absolute clocks, including the
  // optional declarative button trigger, so repeated changes never compound.
  if (animations.length || !svg.setCurrentTime || buttons.length > 1) return null;
  if (replay && (!/^[a-zA-Z_][\w-]*$/.test(replay.id) || replay.disabled || !replay.getClientRects().length ||
      !/^획순\s*(리플레이|재생)$/.test(replay.textContent.trim()) ||
      replay.parentElement !== svg.parentElement)) return null;
  const strokes: { node: Element; delay: number; duration: number }[] = [];
  for (const node of nodes) {
    if (node.localName !== 'animate' || node.parentElement?.localName !== 'path' ||
        node.getAttribute('attributeName') !== 'stroke-dashoffset' ||
        node.getAttribute('fill') !== 'freeze' ||
        node.matches('[href],[end],[repeatCount],[repeatDur],[min],[max]') ||
        node.hasAttributeNS('http://www.w3.org/1999/xlink', 'href')) return null;
    const timing = strokeTiming(node.getAttribute('begin'), node.getAttribute('dur'), replay?.id);
    const offsets = node.getAttribute('values')?.split(';') ??
      [node.getAttribute('from'), node.getAttribute('to')];
    if (!timing || offsets.some(value => !value?.trim()) || new Set(offsets).size < 2) return null;
    strokes.push({ node, ...timing });
  }
  const play = (speed: number, still: boolean) => {
    // Rewind fixed clocks to clear frozen strokes. With a native button, keep
    // time monotonic so old click events cannot fire again during the replay.
    const now = replay ? svg.getCurrentTime() : 0;
    let end = 0;
    for (const { node, delay, duration } of strokes) {
      const start = (now + delay / speed) + 's';
      node.setAttribute('begin', replay ? start + ';' + replay.id + '.click+' + (delay / speed) + 's' : start);
      node.setAttribute('dur', duration / speed + 's');
      end = Math.max(end, (delay + duration) / speed);
    }
    if (replay) {
      replay.disabled = still;
      replay.hidden = still;
    }
    if (still) {
      svg.pauseAnimations();
      svg.setCurrentTime(now + end + 0.01);
    } else {
      if (!replay) svg.setCurrentTime(0);
      svg.unpauseAnimations();
    }
  };
  return { svg, replay, play };
}
