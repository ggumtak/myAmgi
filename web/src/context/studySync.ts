export type HideDecision = 'ignore' | 'defer' | 'run';

export function decideHidden(eligible: boolean, hash: string, defer: boolean): HideDecision {
  if (!eligible) return 'ignore';
  if (defer === true && /^#\/(?:study\/\d+\/?|jlpt\/questions)(?:\?.*)?$/.test(hash)) return 'defer';
  return 'run';
}

export function shouldFlush(pending: boolean, visible: boolean, safeScreen: boolean, eligible: boolean): boolean {
  return pending && visible && safeScreen && eligible;
}
