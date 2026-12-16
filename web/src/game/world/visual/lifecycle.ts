import { duration, sample, type Frame } from '../paths';
import { apply } from '../commands';
import type { World } from '../state';
import type { Spot } from '../placement';
import { accents, bookLight } from './accents';
import { contact, drawFlat, Pictures } from './FlatView';
import type { Stage } from './Stage';

export type Status = 'loading' | 'ready' | 'flat' | 'gl' | 'fallback' | 'error';
type Failure = 'unavailable' | 'lost' | 'slow' | 'load';
export type Report =
  | { type: 'paint'; at: number; size: number; pictures: number; moving: boolean; night: boolean;
      renderer: 'flat' | 'gl'; clip: World['motion']; stats?: ReturnType<Stage['draw']> }
  | { type: 'release'; memory?: { geometries: number; textures: number } }
  | { type: 'fallback'; reason: Failure };

type Options = {
  world: World;
  night: boolean;
  still: boolean;
  illustrated: boolean;
  constrained?: boolean;
  status: (value: Status) => void;
  done: () => void;
  report?: (event: Report) => void;
};

function weakDevice() {
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return (memory !== undefined && memory <= 4) || navigator.hardwareConcurrency <= 4;
}

export function backing(side: number, dpr: number, low: boolean) {
  return Math.max(1, Math.min(low ? 576 : 960, Math.round(side*Math.min(dpr,low ? 1 : 1.5))));
}

// The view owns the commands. A session only owns transient display resources.
export function mount(host: HTMLElement, options: Options) {
  let { world, night, still } = options;
  let draft: number | undefined;
  let angle: number | undefined;
  let started: number | undefined;
  let completed: World | undefined;
  let wanted = !options.illustrated;
  let blocked = false;
  let view: ReturnType<typeof session> | undefined;

  function session() {
    const life = new AbortController();
    const low = options.constrained ?? weakDevice();
    const art = new Pictures(low);
    const flat = document.createElement('canvas');
    const overlay = document.createElement('canvas');
    const ctx = flat.getContext('2d')!;
    const fx = overlay.getContext('2d')!;
    const shade = contact();
    const gleam = bookLight();
    host.replaceChildren(flat,overlay);
    let size = 0, raf = 0, deferred = 0, nextFrame = 0, last = 0, count = 0;
    let loading = false, visible = false, paintedFx = false;
    let stage: Stage | undefined;
    let previous: Frame | undefined;
    let canvas: HTMLCanvasElement | undefined;
    let context: WebGL2RenderingContext | null = null;
    let pending: AbortController | undefined;

    function release() {
      pending?.abort();
      pending = undefined;
      canvas?.removeEventListener('webglcontextlost', lost);
      const memory = stage?.dispose();
      stage = undefined;
      if (context && !context.isContextLost()) context.getExtension('WEBGL_lose_context')?.loseContext();
      context = null;
      canvas?.remove();
      canvas = undefined;
      flat.hidden = false;
      if (loading && previous && !life.signal.aborted) drawFlat(ctx,previous,art,shade);
      options.report?.({ type: 'release', memory });
    }

    function fallback(reason: Failure) {
      blocked = true;
      release();
      options.report?.({ type: 'fallback', reason });
      // Include an intermediate placement or motion in the replacement frame.
      draw(performance.now());
      options.status('fallback');
    }

    function lost(event: Event) {
      event.preventDefault();
      fallback('lost');
    }

    async function upgrade() {
      if (life.signal.aborted || !wanted || blocked || pending || !visible) return;
      const task = pending = new AbortController();
      const target = canvas = document.createElement('canvas');
      target.addEventListener('webglcontextlost',lost);
      try {
        context = target.getContext('webgl2', {
          antialias: !low, alpha: false, powerPreference: 'low-power',
        });
        const debug = context?.getExtension('WEBGL_debug_renderer_info');
        const renderer = debug && context?.getParameter(debug.UNMASKED_RENDERER_WEBGL);
        if (!context || /swiftshader|llvmpipe|software|basic render driver/i.test(renderer || '')) {
          fallback('unavailable');
          return;
        }
        const module = await import('./Stage');
        if (task.signal.aborted) return;
        const result = await module.createStage({ canvas: target, context }, task.signal, art, shade);
        if (task.signal.aborted) { result.dispose(); return; }
        stage = result;
        last = count = 0;
        invalidate();
      } catch {
        if (!task.signal.aborted) fallback('load');
      }
    }

    function tick(now: number) {
      raf = 0;
      if (now+1 < nextFrame) {
        raf = requestAnimationFrame(tick);
        return;
      }
      draw(now);
    }

    function invalidate() {
      if (life.signal.aborted) return;
      raf ||= requestAnimationFrame(tick);
    }

    function draw(now: number) {
      if (life.signal.aborted || !size || loading) return;
      const need = art.ensure(world,night,still,life.signal,draft !== undefined);
      if (need) {
        loading = true;
        need.then(() => { loading = false; invalidate(); }, () => {
          if (!life.signal.aborted) { release(); options.status('error'); }
        });
        return;
      }
      const moving = !!world.motion && !still;
      if (moving) started ??= now;
      const progress = moving ? Math.min(1, (now-started!)/duration[world.motion!]) : 1;
      const pose = angle === undefined ? world : apply(world, {type:'face',angle});
      const frame = sample(progress >= 1 && pose.motion ? { ...pose, motion: null } : pose,night,progress,draft);
      if (flat.width !== size || flat.height !== size) {
        flat.width = flat.height = size;
        overlay.width = overlay.height = size;
      }
      let data: ReturnType<Stage['draw']> | undefined;
      if (stage) {
        try {
          data = stage.draw(frame, size);
        } catch {
          fallback(context?.isContextLost() ? 'lost' : 'load');
          return;
        }
        if (canvas && !canvas.isConnected) {
          host.insertBefore(canvas,overlay);
          flat.hidden = true;
          options.status('gl');
        }
      } else {
        drawFlat(ctx,frame,art,shade);
      }
      previous = frame;
      const effects = draft !== undefined || frame.clip === 'p1' || frame.clip === 'p3';
      if (paintedFx || effects) {
        accents(fx,frame,gleam);
        paintedFx = effects;
      }
      options.report?.({ type: 'paint', at: performance.now(), size, night, renderer: stage ? 'gl' : 'flat',
        stats: data, pictures: art.bytes, moving: !!frame.clip, clip: frame.clip });
      if (!visible) {
        visible = true;
        options.status(blocked ? 'fallback' : wanted ? 'ready' : 'flat');
        if (wanted && !blocked) deferred = requestAnimationFrame(() => void upgrade());
      }
      // Cap both manipulation and playback. A deadline never requests work
      // on its own. Only an unfinished clip can schedule its next frame.
      const step = 1000/30;
      nextFrame = (now-nextFrame > step ? now : nextFrame) + step;
      if (frame.clip) {
        if (stage) {
          if (!last) { last = now; count = 0; }
          else if (++count >= 8 && now-last >= 1000) {
            if (count*1000 < 24*(now-last)) { fallback('slow'); return; }
            last = now;
            count = 0;
          }
        }
        raf ||= requestAnimationFrame(tick);
      } else if (world.motion) {
        completed = world;
        options.done();
      }
    }

    function resize() {
      const w = host.getBoundingClientRect().width;
      if (w <= 0) return;
      const px = backing(w,window.devicePixelRatio,low);
      if (size !== px) { size = px; invalidate(); }
    }
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    window.addEventListener('resize',resize);
    resize();

    return {
      update(reset: boolean) {
        if (reset) { last = count = nextFrame = 0; }
        invalidate();
      },
      hit(p: Spot) { return stage?.hit(p); },
      switchMode() {
        if (wanted) {
          options.status('ready');
          void upgrade();
        } else {
          release();
          draw(performance.now());
          options.status('flat');
        }
      },
      dispose() {
        life.abort();
        observer.disconnect();
        window.removeEventListener('resize',resize);
        if (raf) cancelAnimationFrame(raf);
        if (deferred) cancelAnimationFrame(deferred);
        release();
        art.dispose();
        host.replaceChildren();
      },
    };
  }

  function pause() {
    view?.dispose();
    view = undefined;
    draft = undefined;
    angle = undefined;
    if (world.motion) options.done();
  }
  function resume() {
    if (document.hidden) pause();
    else if (!view) view = session();
  }
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('pagehide',pause);
  window.addEventListener('pageshow',resume);
  resume();
  return {
    update(next: World, dark: boolean, reduce: boolean) {
      if (next === world && dark === night && still === reduce) return;
      const reset = world.motion !== next.motion;
      if (reset) started = undefined;
      const justFinished = completed === world && reset && !next.motion && next.yaw === world.yaw
        && next.lamp === world.lamp && next.look === world.look && dark === night && still === reduce;
      completed = undefined;
      world = next;
      night = dark;
      still = reduce;
      if (!justFinished) view?.update(reset);
    },
    hit(p: Spot) { return view?.hit(p); },
    // A drag previews a command at display cadence. Only the selected stop
    // is committed to React when the pointer is released.
    turn(yaw?: number) {
      const next = yaw === undefined ? undefined : apply(world, {type:'face',angle:yaw}).yaw;
      if (angle === next) return;
      angle = next;
      view?.update(false);
    },
    move(x?: number) {
      const socket = x === undefined ? undefined : x < 0 ? -1 : 1;
      if (draft === socket) return;
      draft = socket;
      view?.update(false);
    },
    use3d(value: boolean) {
      blocked = false;
      wanted = value;
      view?.switchMode();
    },
    dispose() {
      document.removeEventListener('visibilitychange',resume);
      window.removeEventListener('pagehide',pause);
      window.removeEventListener('pageshow',resume);
      view?.dispose();
    },
  };
}
