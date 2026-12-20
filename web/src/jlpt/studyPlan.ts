import { coreKinds, type ReviewKind, type ReviewStep, type checklist } from './plan';

type Plan = ReturnType<typeof checklist>;
export const reviewOrder: ReviewKind[] = [...coreKinds, 'grammar'];
export const courses = ['kanji', 'words', 'grammar'] as const;
export type Course = typeof courses[number];
export type Stage = {
  course: 'review' | Course;
  deckId: number;
  label: string;
  greens: number;
  reds: Map<number, number>;
  slots: number;
};

export function stepCount(step: ReviewStep) {
  return step.reds ? step.greens! + step.reds.length : step.due + (step.later ?? 0);
}

export function reviewCount({ rows }: Plan['reviews']) {
  return reviewOrder.reduce((sum, kind) => {
    const row = rows[kind];
    return sum + (row?.steps?.reduce((n, step) => n + stepCount(step), 0) ?? ((row?.due ?? 0) + (row?.later ?? 0)));
  }, 0);
}

export function studyPlan(plan: Plan) {
  const reviews = new Map<number, Stage>();
  const blocked = new Set<number>();
  let started = false;
  for (const kind of reviewOrder) {
    const row = plan.reviews.rows[kind];
    if (row?.reviewed || row?.finished) started = true;
    for (const step of row?.steps ?? []) {
      const { deckId, label } = step;
      if (!deckId) continue;
      if (step.blocked) blocked.add(deckId);
      if (!stepCount(step)) continue;
      const stage = reviews.get(deckId) ?? { course: 'review', deckId, label, greens: 0, reds: new Map(), slots: 0 };
      stage.greens += step.greens ?? step.due;
      for (const [id, due] of step.reds ?? []) stage.reds.set(id, due);
      reviews.set(deckId, stage);
    }
  }
  const stages = [...reviews.values()];
  const limits = [];
  for (const course of courses) {
    const day = plan[course];
    if (!day) continue;
    if (day.introduced) started = true;
    if (day.done || !day.remaining || !day.target) continue;
    let left = day.remaining;
    for (const target of day.targets ?? [day.target]) {
      const { deckId, label, newCount } = target;
      const available = 'available' in target ? Number(target.available) : day.available ?? target.uncapped;
      const slots = Math.min(left, newCount, available);
      if (slots > 0) stages.push({ course, deckId, label, greens: 0, reds: new Map(), slots });
      left -= slots;
      if (!left) break;
      if (available > newCount) limits.push(target);
    }
  }
  return { stages, started, limits, blocked };
}

export function remaining(stages: Stage[]) {
  let reviews = 0, fresh = 0, learning = 0;
  for (const stage of stages) {
    reviews += stage.greens;
    if (stage.course === 'review') reviews += stage.reds.size;
    else learning += stage.reds.size;
    fresh += stage.slots;
  }
  return { reviews, fresh, learning, total: reviews + fresh + learning };
}
