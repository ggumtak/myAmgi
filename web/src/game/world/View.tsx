import { useEffect, useLayoutEffect, useReducer, useRef, useState,
  type PointerEvent, type ReactNode } from 'react';
import { IconBook, IconImage, IconSpark } from '../../ui/Icons';
import { useMotion } from '../../ui/useMotion';
import { apply, occupied, type Command } from './commands';
import { nearest, selectAt, stops, width, type Hit, type Spot } from './placement';
import { initialWorld, type Look } from './state';
import { mount, type Report, type Status } from './visual/lifecycle';
import './world.css';

type Props = {
  theme: 'light' | 'dark' | 'eink';
  illustrated?: boolean;
  constrained?: boolean;
  toolbar?: ReactNode;
  report?: (event: Report) => void;
};

const clothes: [Look, string][] = [
  ['base','기본'], ['top','왕관'], ['wrap','목도리'], ['pair','날개'],
];
const messages = {
  p0: '잘 어울려?', p1: '한 번 더 쓰다듬어 줘!', p2: '책을 가져다 놓았어!', p3: '어때, 예쁘지?',
};
type Drag = { id: number; hit: Hit; start: Spot; angle: number; moved: boolean };

function spot(e: PointerEvent): Spot {
  const box = e.currentTarget.getBoundingClientRect();
  return { u: (e.clientX-box.left)/box.width, v: (e.clientY-box.top)/box.height };
}

function Turn({ right = false }) {
  return <svg className={right ? 'aw-reverse' : ''} width="23" height="23" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 11c1-3.8 5.6-5 10-5 4.6 0 8.5 2.4 8.5 6s-4 6-9.5 6M3.5 5.5 3 11l5.5.5" />
  </svg>;
}

function Heart() {
  return <svg width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.25"
    strokeLinejoin="round" fill="none" aria-hidden="true">
    <path d="M12 21C8 18 2 14 2 8.7 2 2.4 9 1.5 12 6c3-4.5 10-3.6 10 2.7C22 14 16 18 12 21Z" />
  </svg>;
}

export default function View({ theme, illustrated = false, constrained, toolbar, report }: Props) {
  const [world, dispatch] = useReducer(apply, undefined, initialWorld);
  const [status,setStatus] = useState<Status>('loading');
  const [message, say] = useState('어떤 책을 같이 읽을까?');
  const [retry, setRetry] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<ReturnType<typeof mount> | null>(null);
  const drag = useRef<Drag | null>(null);
  const night = theme === 'dark', still = !useMotion(theme);
  const busy = occupied(world);
  const loading = status === 'loading' || status === 'error';
  const flat = status === 'flat' || status === 'fallback';

  useLayoutEffect(() => {
    const surface = mount(host.current!, {
      world, night, still, illustrated, constrained, status: setStatus,
      done: () => dispatch({ type: 'finish' }), report,
    });
    engine.current = surface;
    return () => { engine.current = null; surface.dispose(); };
  }, [retry, illustrated, constrained, report]);
  useLayoutEffect(() => engine.current?.update(world,night,still),[world, night, still]);
  useEffect(() => {
    const clear = () => {
      const active = drag.current;
      if (!active) return;
      drag.current = null;
      if (host.current?.hasPointerCapture(active.id)) host.current.releasePointerCapture(active.id);
      engine.current?.move();
      engine.current?.turn();
    };
    document.addEventListener('visibilitychange',clear);
    window.addEventListener('pagehide',clear);
    return () => {
      document.removeEventListener('visibilitychange',clear);
      window.removeEventListener('pagehide',clear);
    };
  }, []);

  function send(cmd: Command) {
    if (loading || (busy && cmd.type !== 'place')) return;
    dispatch(cmd);
    if (cmd.type === 'place') say(cmd.side === 1 ? '조명을 오른쪽에 놓았어.' : '조명을 왼쪽에 놓았어.');
    if (cmd.type === 'wear') say(messages.p0);
    if (cmd.type === 'perform') {
      if (cmd.clip === 'p2' && !still) say('내가 가져다줄게!');
      else if (cmd.clip === 'p3' && still) say('책에서 금빛 종이가 반짝였어!');
      else say(messages[cmd.clip]);
    }
  }
  const previous = useRef(world.motion);
  useEffect(() => {
    if (!world.motion && previous.current === 'p2') say(messages.p2);
    previous.current = world.motion;
  },[world.motion]);

  function start(e: PointerEvent) {
    if (loading || !e.isPrimary || e.button !== 0) return;
    const p = spot(e);
    const hit = engine.current?.hit(p) ?? selectAt(p,world.lamp,world.book);
    if (!hit || (busy && hit !== 'stand')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, hit, start: p, angle: world.yaw, moved: false };
  }
  function move(e: PointerEvent) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const {u} = spot(e);
    if (!d.moved && Math.abs(u-d.start.u) < .022) return;
    if (d.hit === 'friend' && !d.moved && world.motion) send({ type: 'face', angle: d.angle });
    d.moved = true;
    if (d.hit === 'stand') engine.current?.move((u-.5)*width);
    if (d.hit === 'friend') engine.current?.turn(d.angle+3.6*(u-d.start.u));
  }
  function end(e: PointerEvent, cancel = false) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    engine.current?.move();
    engine.current?.turn();
    const p = spot(e);
    if (cancel || p.v < 0 || p.u < 0 || p.u > 1 || p.v > 1) return;
    if (d.hit === 'stand') {
      send({ type: 'place', side: d.moved ? (p.u < .5 ? -1 : 1) : world.lamp === 1 ? -1 : 1 });
    } else if (d.hit === 'friend' && d.moved) {
      send({ type: 'face', angle: nearest(d.angle+3.6*(p.u-d.start.u)) });
    } else {
      send({ type: 'perform', clip: d.hit === 'friend' ? 'p1' : 'p2' });
    }
  }
  const facing = nearest(world.yaw);
  const direction = facing < 0 ? '왼쪽' : facing > 0 ? '오른쪽' : '정면';
  const appearance = clothes.find(([id]) => id === world.look)![1];
  const modeLabel = status === 'fallback' ? '입체 화면 다시 시도' : flat ? '입체 보기' : '그림 보기';
  const nextLamp = world.lamp === 1 ? '왼쪽' : '오른쪽';

  return <section className="amgi-world" data-renderer={status} data-motion={world.motion ?? 'none'}
    data-look={world.look} data-lamp={world.lamp} data-book={world.book} data-angle={world.yaw}>
    <header>
      <h1><IconBook size={25} />창가 책방</h1>
      <button type="button" className="amgi-btn amgi-btn-ghost aw-mode" aria-label={modeLabel}
        onClick={() => engine.current?.use3d(flat)} disabled={loading}>
        {flat ? <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeLinejoin="round" strokeWidth="2.3">
          <path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10" />
        </svg> : <IconImage size={19}/>}
        {modeLabel}
      </button>
      {toolbar}
    </header>
    <div className="aw-stage">
      <div className="aw-scene" ref={host} role="img"
        aria-label={'창가 책방의 아기용, '+appearance+' 모습, '+direction+'을 보고 있어요. 조명은 '+
          (world.lamp === 1 ? '오른쪽' : '왼쪽')+', 책은 '+(world.book === 1 ? '오른쪽' : '왼쪽')+
          (world.motion === 'p2' ? '으로 옮기는 중이에요.' : '에 있어요.')}
        onPointerDown={start} onPointerMove={move} onPointerUp={e => end(e)}
        onPointerCancel={e => end(e,true)} onLostPointerCapture={e => end(e,true)} />
      {loading && <div className="aw-load" role="status">{status === 'error'
        ? <><p>책방을 열지 못했어요.</p>
            <button className="amgi-btn" onClick={() => { setStatus('loading'); setRetry(value=>value+1); }}>다시 시도</button></>
        : '책방을 여는 중…'}</div>}
    </div>
    <div className="aw-actions">
      <div className="aw-caption">
        <strong>아기용</strong>
        <span role="status" aria-atomic="true"><span className="amgi-sr-only">{appearance} 모습, {direction}. </span>{message}</span>
      </div>
      <div className="aw-touch" role="group" aria-label="아기용과 놀기">
        <button className="amgi-btn" aria-label="왼쪽으로 돌리기" disabled={loading} aria-disabled={busy || facing === stops[0]}
          onClick={() => facing !== stops[0] && send({ type: 'face', angle: facing > 0 ? 0 : stops[0] })}><Turn /></button>
        <button className="amgi-btn" disabled={loading} aria-disabled={busy}
          onClick={() => send({ type: 'perform', clip: 'p1' })}><Heart />쓰다듬기</button>
        <button className="amgi-btn" disabled={loading} aria-disabled={busy}
          onClick={() => send({ type: 'perform', clip: 'p3' })}><IconSpark size={21}/>재주 보기</button>
        <button className="amgi-btn" aria-label="오른쪽으로 돌리기" disabled={loading} aria-disabled={busy || facing === stops[2]}
          onClick={() => facing !== stops[2] && send({ type: 'face', angle: facing < 0 ? 0 : stops[2] })}><Turn right /></button>
      </div>
      <div className="aw-looks" role="group" aria-label="모습 고르기">
        {clothes.map(([look,name],i) => <button key={look} className="amgi-btn" disabled={loading} aria-disabled={busy}
          aria-pressed={world.look===look} onClick={() => send({ type: 'wear', look })}>
          <span aria-hidden="true" style={{ backgroundPosition: (i*100/3)+'% center' }}/>
          {name}
        </button>)}
      </div>
      <div className="aw-main">
        <button className="amgi-btn amgi-btn-lg" disabled={loading} aria-label={'조명 옮기기 · '+nextLamp+'에 놓기'}
          onClick={() => send({ type: 'place', side: world.lamp === 1 ? -1 : 1 })}>
          <svg width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.25"
            strokeLinecap="round" strokeLinejoin="round" fill="none" aria-hidden="true">
            <path d="M4 13 7 3h10l3 10zM12 13v8m-4 0h8m1-8v3" />
          </svg>조명 옮기기
        </button>
        <button className="amgi-btn amgi-btn-lg amgi-btn-primary" disabled={loading} aria-disabled={busy}
          onClick={() => send({ type: 'perform', clip: 'p2' })}><IconBook size={23} />책 보내기</button>
      </div>
      <p className="aw-hint">{status === 'fallback'
        ? '그림으로 보고 있어요. 모든 버튼을 그대로 쓸 수 있어요.'
        : '아기용을 쓸어 돌리거나 조명을 끌어 옮겨 보세요.'}</p>
    </div>
  </section>;
}
