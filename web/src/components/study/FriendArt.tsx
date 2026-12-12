import { useState, useSyncExternalStore } from 'react';
import type { Companion, Friend } from './hatching';
import './figures.css';

const animals = {
  토끼: 'bunny', 곰: 'bear', 고양이: 'cat', 개구리: 'frog', 여우: 'fox', 펭귄: 'penguin',
} as const;
type Species = typeof animals[Friend];
type FigureName = Species | `${Species}-star` | 'reader' | 'cheer';

export function figureName({ friend, crowned }: Companion): FigureName {
  return crowned ? `${animals[friend]}-star` : animals[friend];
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

export function Figure({ name, play = false }: { name: FigureName; play?: boolean }) {
  return (
    <span className="amgi-toy" aria-hidden="true">
      {play && <AnimationStrip key={name} name={name} />}
      <img className="amgi-toy-still" src={artUrl(name)} alt="" draggable={false} />
    </span>
  );
}

export function FriendArt({ friend, crowned = false, play = false }: {
  friend: Friend; crowned?: boolean; play?: boolean;
}) {
  return <Figure name={figureName({ friend, crowned })} play={play} />;
}

export function Egg({ cracked = false }: { cracked?: boolean }) {
  return <img className="amgi-toy" src={artUrl(cracked ? 'cracked' : 'egg')} alt="" draggable={false} />;
}
