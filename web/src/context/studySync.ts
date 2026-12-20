export type HideDecision = 'ignore' | 'defer' | 'run';

export function decideHidden(eligible: boolean, hash: string, defer: boolean): HideDecision {
  if (!eligible) return 'ignore';
  if (defer === true) {
    // The router accepts both #path and #/path.
    const path = hash.trim().replace(/^#\/?/, '');
    if (/^(?:note|notetype|deck-options|change-notetype|image-occlusion)(?:[/?]|$)/.test(path)) return 'ignore';
    if (/^(?:study\/\d+\/?|jlpt\/questions)(?:\?.*)?$/.test(path)) return 'defer';
  }
  return 'run';
}

export function shouldFlush(pending: boolean, visible: boolean, safeScreen: boolean, eligible: boolean): boolean {
  return pending && visible && safeScreen && eligible;
}
