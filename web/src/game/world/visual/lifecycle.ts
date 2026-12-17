import { duration, hitTest, sample, type Frame, type Display, type Gesture } from '../paths';
import type { Spot } from '../placement';
import { accents, bookLight } from './accents';
import { contact, drawFlat, Pictures } from './FlatView';
import type { Stage } from './Stage';

export type Status = 'loading' | 'ready' | 'flat' | 'gl' | 'fallback' | 'error';
type Options = {
  display: Display;
  still: boolean;
  illustrated: boolean;
  status: (value: Status) => void;
  done: () => void;
  cue: (beat: 'step'|'seal'|'bell') => void;
};

export function weakDevice() {
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return (memory !== undefined && memory <= 4) || navigator.hardwareConcurrency <= 4;
}

export function backing(side: number, dpr: number, low: boolean) {
  return Math.max(1, Math.min(low ? 576 : 960, Math.round(side*Math.min(dpr,low ? 1 : 1.5))));
}

export function mount(host: HTMLElement, options: Options) {
  let { display, still } = options;
  let gesture: Gesture | undefined;
  let started: number | undefined;
  let finished: Display['motion'];
  let wanted = !options.illustrated;
  let blocked = false;
  let view: ReturnType<typeof session> | undefined;
  let status: Status = 'loading';
  function announce(value: Status) {
    if (status!==value) options.status(status=value);
  }

  function session() {
    const life = new AbortController();
    const low = weakDevice();
    const art = new Pictures(low);
    const flat = document.createElement('canvas');
    const overlay = document.createElement('canvas');
    const ctx = flat.getContext('2d')!;
    const fx = overlay.getContext('2d')!;
    const shade = contact();
    const gleam = bookLight();
    host.replaceChildren(flat,overlay);
    let size=0, raf=0, deferred=0, nextFrame=0, last=0, count=0;
    let refresh=0, tickTime=0;
    let pictures=false, models=false, visible=false, limited=false;
    let stage: Stage | undefined;
    let previous: Frame | undefined;
    let canvas: HTMLCanvasElement | undefined;
    let context: WebGL2RenderingContext | null = null;
    let pending: AbortController | undefined;

    function release() {
      pending?.abort();
      pending=undefined;
      models=false;
      canvas?.removeEventListener('webglcontextlost',lost);
      stage?.dispose();
      stage=undefined;
      if (context && !context.isContextLost()) context.getExtension('WEBGL_lose_context')?.loseContext();
      context=null;
      canvas?.remove();
      canvas=undefined;
      flat.hidden=false;
    }

    function fallback() {
      blocked=true;
      if (previous && flat.hidden && !pictures) {
        // 화면을 바꾸는 중이면 이미 내려놓은 그림 대신 현재 프레임을 다시 구성한다.
        try { drawFlat(ctx,previous,art,shade); } catch { previous=undefined; }
      }
      release();
      announce('fallback');
      invalidate();
    }

    function lost(event: Event) {
      event.preventDefault();
      fallback();
    }

    async function upgrade() {
      if (life.signal.aborted || !wanted || blocked || limited || pending || !visible) return;
      const task=pending=new AbortController();
      const target=canvas=document.createElement('canvas');
      target.addEventListener('webglcontextlost',lost);
      try {
        context=target.getContext('webgl2',{ antialias:!low, alpha:false, powerPreference:'low-power' });
        const debug=context?.getExtension('WEBGL_debug_renderer_info');
        const renderer=debug && context?.getParameter(debug.UNMASKED_RENDERER_WEBGL);
        if (!context || /swiftshader|llvmpipe|software|basic render driver/i.test(renderer || '')) {
          fallback();
          return;
        }
        const module=await import('./Stage');
        if (task.signal.aborted) return;
        stage=module.createStage({canvas:target,context},task.signal,art,shade,low);
        last=count=0;
        invalidate();
      } catch {
        if (!task.signal.aborted) fallback();
      }
    }

    function tick(now: number) {
      raf=0;
      const elapsed=now-tickTime;
      tickTime=now;
      if (elapsed>=3 && elapsed<=20) {
        if (!refresh) refresh=elapsed;
        else if (elapsed<refresh*1.5) refresh+=(elapsed-refresh)*.17;
      } else if (elapsed>100) refresh=0;
      if (now+2<nextFrame) {
        raf=requestAnimationFrame(tick);
        return;
      }
      draw(now);
    }

    function invalidate() {
      if (life.signal.aborted) return;
      raf ||= requestAnimationFrame(tick);
    }

    function solid(frame: Frame) {
      if (!stage || models) return false;
      const current=stage;
      try {
        const missing=stage.ensure(frame);
        if (missing) {
          models=true;
          missing.then(()=>{
            if (current!==stage) return;
            models=false;
            invalidate();
          },()=>{ if (current===stage) fallback(); });
          return false;
        }
        const stats=stage.draw(frame,size);
        if (!stats || stats.bytes>(low?20:32)*1024*1024) {
          release();
          limited=true;
          return false;
        }
        if (canvas && !canvas.isConnected) host.insertBefore(canvas,overlay);
        return true;
      } catch {
        fallback();
        return false;
      }
    }

    function draw(now: number) {
      if (life.signal.aborted || !size || pictures || document.hidden) return;
      const motion=display.motion;
      const moving=motion && motion!==finished && !still;
      const progress=moving?Math.min(1,(now-(started??now))/duration(motion)):1;
      const frame=sample(progress===1 && motion?{...display,motion:undefined}:display,progress,gesture);
      const need=art.ensure(frame,life.signal);
      if (need) {
        pictures=true;
        need.then(()=>{ pictures=false; invalidate(); },()=>{
          if (!life.signal.aborted) { release(); announce('error'); }
        });
        return;
      }
      if (moving) started??=now;
      if (flat.width!==size || flat.height!==Math.round(size*.75)) {
        flat.width=overlay.width=size;
        flat.height=overlay.height=Math.round(size*.75);
      }
      const complex=frame.actors.length>2 || frame.actors.filter(a=>a.look==='wings').length>1;
      if (low && complex && wanted && !blocked) {
        if (!limited) release();
        limited=true;
      } else if (wanted && limited && (frame.actors.length!==previous?.actors.length ||
        frame.actors.some((a,i)=>a.look!==previous?.actors[i]?.look || a.id!==previous?.actors[i]?.id) ||
        frame.display.portrait?.friend!==previous?.display.portrait?.friend ||
        frame.objects.length!==previous?.objects.length)) {
        limited=false;
        void upgrade();
      }
      const active=solid(frame);
      if (!active) drawFlat(ctx,frame,art,shade);
      flat.hidden=active;
      if (canvas) canvas.hidden=!active;
      accents(fx,frame,gleam);
      if (moving && motion.page) {
        const before=previous?.display.motion===motion ? previous : undefined;
        if (frame.stamped && !before?.stamped) options.cue('seal');
        if (frame.trail.length>(before?.trail.length??0)) options.cue('step');
        if (display.room.pieces.m07 && progress>=.8 && (before?.time??0)<.8) options.cue('bell');
      }
      previous=frame;
      announce(active?'gl':blocked?'fallback':limited||!wanted?'flat':'ready');
      if (!visible) {
        visible=true;
        if (wanted && !blocked) deferred=requestAnimationFrame(()=>void upgrade());
      }
      const step=1000/30;
      // 화면 주기와 거의 맞으면 같은 횟수의 새로고침마다 그려서 간격을 고르게 유지한다.
      const cadence=refresh && Math.round(step/refresh)*refresh;
      nextFrame=cadence>step-2 && cadence<step+.8 ? now+cadence
        : (moving && nextFrame && now-nextFrame<step*.66 ? nextFrame : now)+step;
      if (moving && progress<1) {
        if (active) {
          if (!last) { last=now; count=0; }
          else if (++count>=8 && now-last>=1000) {
            if (count*1000<24*(now-last)) { fallback(); return; }
            last=now;
            count=0;
          }
        }
        invalidate();
      } else if (motion && finished!==motion) {
        finished=motion;
        options.done();
      }
    }

    function resize() {
      const w=host.getBoundingClientRect().width;
      if (w<=0) return;
      const px=backing(w,window.devicePixelRatio,low);
      if (size!==px) { size=px; invalidate(); }
    }
    const observer=new ResizeObserver(resize);
    observer.observe(host);
    window.addEventListener('resize',resize);
    resize();
    return {
      update(reset: boolean) {
        if (reset) last=count=nextFrame=0;
        invalidate();
      },
      hit(p: Spot) {
        return (flat.hidden?stage?.hit(p):null) ?? (previous?hitTest(previous,p):null);
      },
      switchMode() {
        if (wanted) {
          limited=false;
          announce('ready');
          void upgrade();
        } else {
          release();
          draw(performance.now());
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
    view=undefined;
    // The released canvas is no longer a usable frame, even when the next session uses the same renderer.
    announce('loading');
    gesture=undefined;
    if (display.motion && display.motion!==finished) {
      finished=display.motion;
      options.done();
    }
  }
  function resume() {
    if (document.hidden) pause();
    else if (!view) view=session();
  }
  document.addEventListener('visibilitychange',resume);
  window.addEventListener('pagehide',pause);
  window.addEventListener('pageshow',resume);
  resume();
  return {
    update(next: Display, reduce: boolean) {
      if (next===display && still===reduce) return;
      const reset=display.motion!==next.motion;
      if (reset) started=undefined;
      display=next;
      still=reduce;
      view?.update(reset);
    },
    hit(p: Spot) { return view?.hit(p); },
    preview(value?: Gesture) { gesture=value; view?.update(false); },
    use3d(value: boolean) {
      blocked=false;
      wanted=value;
      view?.switchMode();
    },
    retry() {
      view?.dispose();
      view=undefined;
      announce('loading');
      resume();
    },
    dispose() {
      document.removeEventListener('visibilitychange',resume);
      window.removeEventListener('pagehide',pause);
      window.removeEventListener('pageshow',resume);
      view?.dispose();
    },
  };
}
