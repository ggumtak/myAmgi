import type { DeckTreeNode } from '../anki/decks';
import { deckTarget } from './deckTarget';
import { reviewOrder, stepCount, type checklist, type DeckTarget } from './plan';

type Plan = ReturnType<typeof checklist>;
export const courses = ['kanji', 'words', 'grammar'] as const;
export type Course = typeof courses[number];
export type Stage = {
  course: 'review' | Course;
  deckId: number;
  label: string;
  greens: number;
  reds: Map<number, number>;
  slots: number;
  stock?: number;
  spare?: number;
  standby?: boolean;
};

export function reviewStages(rows: Plan['reviews']['rows']) {
  const reviews = new Map<number, Stage>();
  const blocked = new Set<number>();
  let started = false;
  for (const kind of reviewOrder) {
    const row = rows[kind];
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
  return { stages: [...reviews.values()], blocked, started };
}

// Several levels can share a deck. Its daily allowance applies only once.
function allocate(budget: Map<number, number>, target: DeckTarget, wanted: number, available: number) {
  const limit = budget.get(target.deckId) ?? target.newCount;
  const slots = Math.min(wanted, available, limit);
  budget.set(target.deckId, limit - slots);
  return slots;
}

export function studyPlan(plan: Plan) {
  const review = reviewStages(plan.reviews.rows);
  const { stages, blocked } = review;
  let started = review.started;
  const limits = [];
  const budget = new Map<number, number>();
  for (const course of courses) {
    const day = plan[course];
    if (!day) continue;
    if (day.introduced) started = true;
    if (day.done || !day.remaining || !day.target) continue;
    let left = day.remaining;
    for (const target of day.targets ?? [day.target]) {
      const { deckId, label, newCount } = target;
      const available = 'available' in target ? Number(target.available) : day.available ?? target.uncapped;
      const slots = allocate(budget, target, left, available);
      // Keep later eligible targets in course order without opening their decks.
      if (newCount && available) stages.push({ course, deckId, label, greens: 0, reds: new Map(),
        slots, stock: target.uncapped, spare: available - slots, standby: !slots });
      left -= slots;
      if (left && available > newCount) limits.push(target);
    }
  }
  return { stages, started, limits, blocked };
}

// A hidden NEW reduces supply, not the course quota. Only pass unfilled
// slots to later targets in the same course, including those starting at zero.
export function refill(stages: Stage[], root: DeckTreeNode) {
  const budget = new Map<number, number>();
  const left = new Map<Course, number>();
  for (const stage of stages) {
    if (stage.course === 'review') continue;
    const target = deckTarget(root, stage.deckId, stage.label)!;
    const wanted = stage.slots + (left.get(stage.course) ?? 0);
    const available = Math.min(target.uncapped, stage.slots + (stage.spare ?? 0));
    stage.slots = allocate(budget, target, wanted, available);
    stage.spare = available - stage.slots;
    stage.stock = target.uncapped;
    if (stage.slots) stage.standby = false;
    left.set(stage.course, wanted - stage.slots);
  }
  return [...left.values()].reduce((sum, missing) => sum + missing, 0);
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
