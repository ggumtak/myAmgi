import { useSyncExternalStore } from 'react';

const motion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: no-preference)');
function listen(fn: () => void) {
  if (!motion) return () => {};
  motion.addEventListener('change', fn);
  return () => motion.removeEventListener('change', fn);
}

export function useMotion(theme: string) {
  const enabled = useSyncExternalStore(listen, () => !!motion && motion.matches, () => false);
  return enabled && theme !== 'eink';
}
