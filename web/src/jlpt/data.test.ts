import { duringRefresh } from './optionalRead';
import { completeHistory } from './milestoneLogic';
import type { Plan } from './usePlan';

it('does not blank an active form on refresh or carry it over to another collection', () => {
  const last = { stamp: 'one', value: { draft: true } };
  expect(duringRefresh(undefined, true, 'one', last)).toBe(last.value);
  expect(duringRefresh(undefined, true, 'two', last)).toBeUndefined();
  expect(duringRefresh(undefined, false, 'one', last)).toBeUndefined();
});

it('defers the first visit until all sources are available', () => {
  const ok = { questions: {}, mock: {}, practice: {}, reviews: { rows: {} } } as Plan;
  expect(completeHistory(ok)).toBe(true);
  for (const patch of [{ historyPending: true }, { questions: { partial: true } }, { mock: undefined }, { practice: undefined },
    { kanjiError: 'x' }, { failedCourses: new Set(['words']) }, { reviews: { rows: { basic: { pending: true } } } }]) {
    expect(completeHistory({ ...ok, ...patch } as Plan)).toBe(false);
  }
});

import { expect, it } from 'vitest';
import type { DeckTreeNode } from '../anki/decks';
import { deckTarget } from './data';
import { beforeNew, reviewRows, type Bucket } from './reviewQueue';
import { optionalKinds, reviewOrder, reviewPlan, type ReviewKind } from './plan';
import { optionalRead } from './optionalRead';

function deck(deckId: number, reviewCount: number, children: DeckTreeNode[] = [], newCount = 0) {
  return { deckId, name: 'Deck ' + deckId, level: children.length ? 1 : 2, reviewCount, newCount,
    learnCount: 0, intradayLearning: 0, children } as unknown as DeckTreeNode;
}

it('uses the prefix the engine offers before the first new card', () => {
  expect(beforeNew(9,10,0)).toBe(0);
  expect(beforeNew(10,10,0)).toBe(1);
  expect(beforeNew(9,10,1)).toBe(9);
  expect(beforeNew(9,10,2)).toBe(0);
  expect(beforeNew(9,0,2)).toBe(9);
});

it('collects learning totals once per active deck even with many parent recommendations', () => {
  const cards: Bucket[] = [];
  let reads = 0;
  function branch(id: number): DeckTreeNode {
    const node = deck(id, 2, id < 20 ? [branch(id + 1)] : []);
    Object.defineProperty(node, 'intradayLearning', { get: () => { reads++; return 1; } });
    cards.push([id, 'words', id === 20 ? 'N4' : 'N5', 1, 1, 0, 0, 0]);
    return node;
  }
  const tree = branch(1);
  const result = reviewRows(tree, cards, 'N3', () => 1).words!;
  expect(result.due).toBe(20);
  expect(result.steps?.find(s => s.deckId === 1)).toMatchObject({ mixed: true, due: 22 });
  expect(result.steps?.find(s => s.deckId === 20)).toMatchObject({ mixed: false, due: 1 });
  expect(reads).toBe(20);
});

it('mixes different graded levels but keeps ungraded tiers together across levels', () => {
  const root = deck(1, 3, [deck(2, 1), deck(3, 1)]);
  const buckets: Bucket[] = [[1, 'audio', 'N3', 1, 0, 0, 0, 0], [2, 'audio', 'N5', 1, 0, 0, 0, 0],
    [3, 'basic', '', 0, 0, 1, 0, 0]];
  expect(reviewRows(root, buckets, 'N3', () => 1).audio?.steps?.find(s => s.deckId === 1)?.mixed).toBe(false);
  buckets[2][3] = 1;
  expect(reviewRows(root, buckets, 'N3', () => 1).audio?.steps?.find(s => s.deckId === 1)?.mixed).toBe(true);
});

it('splits pure children before mixed parents, isolates other tiers and skips unavailable cards', () => {
  const tree = deck(1,18,[deck(2,4),deck(3,3),deck(4,9),deck(5,1)]);
  const cards: Bucket[] = [
    [1,'words','N5',1,0,0,0,0], [2,'words','N5',5,0,2,1,0], [3,'words','N5',3,0,0,0,0],
    [4,'words','N4',9,0,0,0,0], [5,'questions','N5',1,0,0,0,0],
  ];
  const read = () => reviewRows(tree,cards,'N3',()=>1);
  expect(read().words?.steps).toMatchObject([
    {deckId:2, due:4, later:2, tomorrow:2, mixed:false}, {deckId:3,due:3,mixed:false},
    {deckId:1,due:18,mixed:true}, {deckId:4,due:9},
  ]);
  for (const i of [1,2,0]) {
    cards[i][7]=cards[i][3];
    cards[i][3]=0;
  }
  expect(reviewPlan(read()).target).toMatchObject({deckId:4,label:'N4 어휘',due:9});
  expect(read().words?.steps?.some(s=>s.label.includes('N3'))).toBe(false);
});

it('skips a capped deck and retains the earliest learning time', () => {
  const rows = reviewRows(deck(1,2,[deck(2,0),deck(3,2)]),
    [[2,'words','N5',3,1,1,0,0,200],[3,'words','N4',2,0,0,0,0]],'N3',()=>1);
  expect(rows.words?.steps?.[0]).toMatchObject({ due: 0, limited: 4 });
  expect(rows.words?.readyAt).toBe(200000);
  expect(reviewPlan(rows).target?.deckId).toBe(3);
});

it('keeps an unreadable preset local to the row that needs it', () => {
  const tree = deck(1, 3, [deck(2, 1, [], 3), deck(3, 2)]);
  const rows = reviewRows(tree, [[2,'words','N5',1,0,0,0,0], [3,'book','',2,0,0,0,0]], 'N3', () => undefined);
  expect(rows.words?.failed).toBe(true);
  expect(rows.book?.target?.deckId).toBe(3);
});

it('never opens a rounded deck or combines adjacent large decks in JLPT suggestions', () => {
  const a = '9007199254740992', b = '9007199254740993';
  const child = (id: string) => ({ ...deck(0, 2, [], 1), deckId: id } as unknown as DeckTreeNode);
  const tree = deck(1, 5, [child(a), child(b), deck(3, 1)]);
  expect(deckTarget(tree, Number(b), 'A')).toBeUndefined();
  const rows = reviewRows(tree, [[a,'words','N5',2,0,0,0,0], [b,'grammar','N5',2,0,0,0,0],
    [3,'book','',1,0,0,0,0]], 'N3', () => 1);
  expect(rows.words).toEqual({ due: 0, failed: true });
  expect(rows.grammar).toEqual({ due: 0, failed: true });
  expect(reviewPlan(rows).target?.deckId).toBe(3);
});

it('never counts a stop or a learning step as an order obstruction', () => {
  const root = deck(1, 4, [], 2);
  root.learnCount = 2;
  root.intradayLearning = 1;
  const cards: Bucket[] = [[1,'words','N5',5,1,2,0,0,123,0,1]];
  for (const [mix, blocked] of [[1,0], [0,3], [2,4]]) {
    const rows = reviewRows(root, cards, 'N3', () => mix, 1);
    expect(rows.words?.steps?.[0]).toMatchObject({ due: 0, blocked });
    expect(rows.words?.readyAt).toBe(123000);
    expect(reviewRows(root, cards, 'N3', () => mix).words?.due).toBe(6 - blocked);
  }
});

it('puts only the core kinds before NEW when the engine serves reviews first', () => {
  const root = deck(1, 4, [], 2);
  const due = (kind: ReviewKind, first: boolean) =>
    reviewRows(root, [[1, kind, 'N5', 4, 0, 0, 0, 0]], 'N3', () => 2, undefined, first)[kind]?.due;
  expect(reviewOrder.map(kind => due(kind, false))).toEqual([0, 0, 0, 0]);
  expect(reviewOrder.map(kind => due(kind, true))).toEqual([4, 4, 4, 4]);
  expect(optionalKinds.map(kind => due(kind, true))).toEqual(optionalKinds.map(kind => due(kind, false)));
  expect(optionalKinds.map(kind => due(kind, true))).toEqual([0, 0, 0, 0]);
});

it('cancels pending work on release and never publishes an obsolete result', async () => {
  let first: AbortSignal | undefined;
  let finish!: (value: number) => void;
  const pending = optionalRead(async signal => {
    if (first) return 2;
    first = signal;
    return new Promise<number>(resolve => { finish = resolve; });
  });
  const old = pending.load();
  pending.cancel();
  expect(first?.aborted).toBe(true);
  await pending.load();
  finish(1);
  await old;
  expect(pending.get().value).toBe(2);
});
