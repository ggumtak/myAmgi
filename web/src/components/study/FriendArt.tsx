import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FRIEND_DATA, type Friend, type Outfit } from './friends';
import type { Companion } from './hatching';
import './figures.css';

type Species = typeof FRIEND_DATA[Friend]['file'];
type FigureName = Species | `${Species}-star` | 'reader' | 'cheer';

export function figureName({ friend, crowned, outfit }: Companion): FigureName {
  const file = FRIEND_DATA[friend].file;
  return crowned && !outfit ? `${file}-star` : file;
}

const motion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: no-preference)');
function listen(fn: () => void) {
  if (!motion) return () => {};
  motion.addEventListener('change', fn);
  return () => motion.removeEventListener('change', fn);
}

export function useFigureMotion(theme: string) {
  const enabled = useSyncExternalStore(listen, () => !!motion && motion.matches, () => false);
  return enabled && theme !== 'eink';
}

export function artUrl(name: string) {
  return `${import.meta.env.BASE_URL}friends/${name}.webp`;
}

/** The still stays visible until the 5 × 4 Cycles atlas loads. Unmount the atlas after one play. */
export function AnimationStrip({ name }: { name: FigureName | 'split' }) {
  const [state, setState] = useState<'pending' | 'playing' | 'done'>('pending');
  if (state === 'done') return null;
  return (
    <img aria-hidden="true" alt="" draggable={false} src={artUrl(name + '-wave')}
      className={`amgi-toy-strip ${state === 'playing' ? 'is-playing' : ''}`}
      onLoad={() => setState('playing')} onError={() => setState('done')}
      onAnimationEnd={() => setState('done')} />
  );
}

export function Figure({ name, play = false, lazy }: { name: FigureName; play?: boolean; lazy?: boolean }) {
  return (
    <span className="amgi-toy" aria-hidden="true">
      {play && <AnimationStrip key={name} name={name} />}
      <img className="amgi-toy-still" src={artUrl(name)} alt="" draggable={false} loading={lazy ? 'lazy' : 'eager'} />
    </span>
  );
}

function DressedFigure({ name, wear, wave, lazy }: {
  name: Species; wear: Outfit; wave?: number; lazy?: boolean;
}) {
  const [loaded, setLoaded] = useState(0);
  const [played, setPlayed] = useState<number>();
  const ready = () => setLoaded(n => n + 1);
  const loading = lazy ? 'lazy' : 'eager';
  const waving = wave !== undefined && wave !== played;
  return <span className={`amgi-toy amgi-dressed ${loaded < 2 ? 'is-loading' : waving ? 'is-waving' : ''}`}
    aria-hidden="true" onAnimationEnd={() => setPlayed(wave)}>
    <img className="amgi-toy-still" alt="" src={artUrl(name)} draggable={false} loading={loading} onLoad={ready} />
    <img className="amgi-toy-wear" alt="" src={artUrl(`${name}-wear-${wear}`)} draggable={false}
      loading={loading} onLoad={ready} onError={ready} />
  </span>;
}

export function FriendArt({ friend, crowned = false, outfit, play = false, greeting = 0, lazy }: {
  friend: Friend; crowned?: boolean; outfit?: Outfit; play?: boolean; greeting?: number; lazy?: boolean;
}) {
  if (outfit) return <DressedFigure key={friend + outfit} name={FRIEND_DATA[friend].file}
    wear={outfit} wave={play ? greeting : undefined} lazy={lazy} />;
  return <Figure name={figureName({ friend, crowned })} play={play} lazy={lazy} />;
}

/** Browser lazy-load margins can cover all 60 layers in a full collection. Use the sheet as the viewport. */
export function FriendThumbnail(props: Companion) {
  const placeholder = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const node = placeholder.current;
    const root = node?.closest('.amgi-sheet-body');
    if (!node || !root || !window.IntersectionObserver) {
      setNear(true);
      return;
    }
    const box = node.getBoundingClientRect();
    const view = root.getBoundingClientRect();
    if (box.bottom >= view.top - 100 && box.top <= view.bottom + 100) {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      setNear(true);
      observer.disconnect();
    }, { root, rootMargin: '100px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return near ? <FriendArt {...props} lazy /> : <span ref={placeholder} className="amgi-toy" aria-hidden="true" />;
}

export function Egg({ cracked = false }: { cracked?: boolean }) {
  return <img className="amgi-toy" src={artUrl(cracked ? 'cracked' : 'egg')} alt="" draggable={false} />;
}
