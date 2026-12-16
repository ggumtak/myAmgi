import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { preload } from 'react-dom';
import { FRIEND_DATA, type Friend, type Outfit } from './friends';
import type { Companion } from './hatching';
import './figures.css';

type Species = typeof FRIEND_DATA[Friend]['file'];
type FigureName = Species | `${Species}-star` | 'reader' | 'cheer';

export function figureName({ friend, crowned, outfit }: Companion): FigureName {
  const file = FRIEND_DATA[friend].file;
  return crowned && !outfit ? `${file}-star` : file;
}

export { useMotion as useFigureMotion } from '../../ui/useMotion';

export function artUrl(name: string) {
  return `${import.meta.env.BASE_URL}friends/${name}.webp`;
}

/** Only the still layers for the next reveal. The greeting strip waits for landing. */
export function preloadFriend(look: Companion) {
  const name = figureName(look);
  preload(artUrl(name), { as: 'image' });
  if (look.outfit) preload(artUrl(`${name}-wear-${look.outfit}`), { as: 'image' });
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

type Display = { play?: boolean; lazy?: boolean; onReady?: () => void };

export function Figure({ name, play = false, lazy, onReady }: Display & { name: FigureName }) {
  return (
    <span className="amgi-toy" aria-hidden="true">
      {play && <AnimationStrip key={name} name={name} />}
      <img className="amgi-toy-still" src={artUrl(name)} alt="" draggable={false}
        loading={lazy ? 'lazy' : 'eager'} onLoad={onReady} />
    </span>
  );
}

function DressedFigure({ name, wear, wave, lazy, onReady }: {
  name: Species; wear: Outfit; wave?: number; lazy?: boolean; onReady?: () => void;
}) {
  const [loaded, setLoaded] = useState(0);
  const [played, setPlayed] = useState<number>();
  const ready = () => setLoaded(n => n + 1);
  useLayoutEffect(() => {
    if (loaded >= 2) onReady?.();
  }, [loaded, onReady]);
  const loading = lazy ? 'lazy' : 'eager';
  const waving = wave !== undefined && wave !== played;
  return <span className={`amgi-toy amgi-dressed ${loaded < 2 ? 'is-loading' : waving ? 'is-waving' : ''}`}
    aria-hidden="true" onAnimationEnd={() => setPlayed(wave)}>
    <img className="amgi-toy-still" alt="" src={artUrl(name)} draggable={false} loading={loading} onLoad={ready} />
    <img className="amgi-toy-wear" alt="" src={artUrl(`${name}-wear-${wear}`)} draggable={false}
      loading={loading} onLoad={ready} onError={ready} />
  </span>;
}

export function FriendArt({ friend, crowned = false, outfit, play = false, greeting = 0, ...display }: Display & {
  friend: Friend; crowned?: boolean; outfit?: Outfit; greeting?: number;
}) {
  if (outfit) return <DressedFigure key={friend + outfit} name={FRIEND_DATA[friend].file}
    wear={outfit} wave={play ? greeting : undefined} {...display} />;
  return <Figure name={figureName({ friend, crowned })} play={play} {...display} />;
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
