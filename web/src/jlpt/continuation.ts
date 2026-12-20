import { getSessionProgress } from '../components/study/sessionProgress';
import { studyPath } from '../components/study/studyPath';
import type { checklist } from './plan';

export type NewWork = { course: 'kanji' | 'words' | 'grammar'; deckId: number; cap: number; cutoff: number };

export function plannedNew(plan: ReturnType<typeof checklist>, cutoff: number): NewWork | undefined {
  if (plan.reviews.target || plan.reviews.incomplete || plan.reviews.rows.grammar?.pending ||
      plan.reviews.rows.grammar?.retry) return;
  for (const course of ['kanji', 'words', 'grammar'] as const) {
    const day = plan[course];
    if (day?.reds && (!day.remaining || !day.target?.newCount || day.target.deckId !== day.reds.deckId)) {
      return { course, deckId: day.reds.deckId, cap: 0, cutoff };
    }
    if (!day?.remaining || !day.target?.newCount) continue;
    const { deckId, leaf, newCount, uncapped } = day.target;
    // The tree counts all new siblings. The course reader counts only the
    // selected level/source. A match is meaningful only on a normal leaf.
    if (!leaf || !Number.isSafeInteger(deckId) || deckId <= 0 || uncapped !== day.available ||
        !Number.isSafeInteger(uncapped) || newCount > uncapped) return;
    const cap = Math.min(day.remaining, newCount);
    if (!Number.isSafeInteger(cap) || cap <= 0 || !Number.isFinite(cutoff)) return;
    return { course, deckId, cap, cutoff };
  }
}

// The marker makes a reload fail closed. Only the in-memory session grants slots.
export function plannedPath(work: NewWork, version: number) {
  getSessionProgress(work.deckId).startNew(work.cap, work.cutoff, version);
  return studyPath(work.deckId, 'jlpt') + '&loop=1';
}
