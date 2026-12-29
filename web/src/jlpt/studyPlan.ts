import type { DeckTreeNode } from '../anki/decks';
import { deckTarget, findDeck } from './deckTarget';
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
  row?: number;
  stock?: { remaining: number };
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
  const stocks = new Map<number, NonNullable<Stage['stock']>>();
  for (const course of courses) {
    const day = plan[course];
    if (!day) continue;
    if (day.introduced) started = true;
    // New words and grammar rest until the pile of reviews is down. New kanji keep their pace.
    if ((plan.portion && course !== 'kanji') || day.done || !day.remaining || !day.target) continue;
    let left = day.remaining;
    for (const target of day.targets ?? [day.target]) {
      const { deckId, label, newCount } = target;
      if (plan.portion?.held.includes(deckId)) continue;
      const available = 'available' in target ? Number(target.available) : day.available ?? target.uncapped;
      const slots = allocate(budget, target, left, available);
      // Keep later eligible targets in course order without opening their decks.
      if (newCount && available) {
        const stock = stocks.get(deckId) ?? { remaining: target.uncapped };
        stocks.set(deckId, stock);
        stages.push({ course, deckId, label, greens: 0, reds: new Map(), row: stages.length,
          slots, stock, spare: available - slots, standby: !slots });
      }
      left -= slots;
      if (left && available > newCount) limits.push({ ...target, course, spare: available - slots });
    }
  }
  return { stages, started, limits, blocked, ...(plan.portion && { portion: plan.portion }) };
}

/**
 * How many new cards of a course the session gives. It can be fewer than the day still asks for.
 * `limited` is then the first deck whose daily limit holds some back, and `more` how far to raise it.
 */
export function offer(plan: Plan, work: ReturnType<typeof studyPlan>, course: Course) {
  const given = work.stages.reduce((n, s) => s.course === course ? n + s.slots : n, 0);
  const missing = Math.max(0, (plan[course]?.remaining ?? 0) - given);
  const deck = missing ? work.limits.find(l => l.course === course) : undefined;
  return { given, missing, limited: deck && { deckId: deck.deckId, label: deck.label, more: Math.min(missing, deck.spare) } };
}

// A hidden NEW reduces supply, not the course quota. Only pass unfilled
// slots to later targets in the same course, including those starting at zero.
export function refill(stages: Stage[], root: DeckTreeNode,
  refresh?: { hidden?: [id: number, deckId: number, queue: number][] }) {
  const budget = new Map<number, number>();
  const targets = new Map<number, DeckTarget>();
  const losses = new Map<number, number>();
  const left = new Map<Course, number>();
  for (const stage of stages) {
    if (stage.course === 'review') continue;
    let target = targets.get(stage.deckId);
    if (!target) {
      target = deckTarget(root, stage.deckId, stage.label)!;
      targets.set(stage.deckId, target);
      if (stage.stock) {
        // Local grades already changed this shared balance. A hidden NEW
        // changes supply only. Spend independent losses once in plan order.
        if (refresh) {
          const deck = findDeck(root, stage.deckId)!;
          const hidden = refresh.hidden?.filter(([, did, queue]) => queue === 0 && findDeck(deck, did)).length ?? 0;
          losses.set(stage.deckId, Math.max(0, stage.stock.remaining - hidden - target.uncapped));
        }
        stage.stock.remaining = target.uncapped;
      }
    }
    const lost = losses.get(stage.deckId) ?? 0;
    const spent = Math.min(lost, stage.slots);
    stage.slots -= spent;
    losses.set(stage.deckId, lost - spent);
    const wanted = stage.slots + (left.get(stage.course) ?? 0);
    const available = Math.min(target.uncapped, stage.slots + (stage.spare ?? 0));
    stage.slots = allocate(budget, target, wanted, available);
    stage.spare = available - stage.slots;
    if (stage.slots) stage.standby = false;
    if (!refresh || refresh.hidden) left.set(stage.course, wanted - stage.slots);
  }
  return [...left.values()].reduce((sum, missing) => sum + missing, 0);
}

export function remaining(stages: Stage[]) {
  let reviews = 0, fresh = 0, learning = 0;
  for (const stage of stages) {
    reviews += stage.greens;
    learning += stage.reds.size;
    fresh += stage.slots;
  }
  return { reviews, fresh, learning, total: reviews + fresh + learning };
}

// A miss counts as an answer even when the card still needs another step.
export function todayProgress(answered: number, left: number) {
  return { done: answered, goal: answered + left };
}
