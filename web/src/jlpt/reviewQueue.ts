import { Reader } from 'protobufjs/light.js';
import anki from '../anki/generated';
import { callRaw, toNumber } from '../anki/rpc';
import type { DeckTreeNode } from '../anki/decks';
import { rows } from '../anki/noteFields';
import { reviewLabels, type ReviewKind, type ReviewRow, type ReviewStep } from './plan';
import { levelsThrough } from './scope';
import type { Level } from './settings';

// SchedTimingToday isn't in the web descriptor subset. Use the engine's day,
// including timezone changes, rather than deriving elapsed days from col.crt.
export async function timing(signal?: AbortSignal) {
  const reader = Reader.create(await callRaw('schedTimingToday', new Uint8Array(), signal));
  let today = 0, cutoff = 0;
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    if (tag === 8) today = reader.uint32();
    else if (tag === 16) cutoff = reader.uint32();
    else reader.skipType(tag & 7);
  }
  if (!cutoff) throw Error('Missing study day');
  const start = new Date(cutoff * 1000);
  start.setDate(start.getDate() - 1);
  return { today, cutoff, start: start.getTime() };
}

function bytes(hex: string) {
  return Uint8Array.from(hex.match(/../g) ?? [], x => parseInt(x, 16));
}

// Deck.KindContainer wraps the same Normal message used by getDeck. Reading
// all presets together avoids selecting decks (which changes undo history).
export async function readOrder(signal?: AbortSignal) {
  const data = await rows<[number, string, string]>(
    "select id,'preset',hex(config) from deck_config union all select id,'deck',hex(kind) from decks", [], signal);
  const presets = new Map<number, number>();
  const decks = new Map<number, number>();
  for (const [id, kind, hex] of data) {
    try {
      if (kind === 'preset') presets.set(id, anki.deck_config.DeckConfig.Config.decode(bytes(hex)).newMix);
      else {
        const reader = Reader.create(bytes(hex));
        if (reader.uint32() !== 10) continue;
        const normal = anki.decks.Deck.Normal.decode(reader.bytes());
        decks.set(id, toNumber(normal.configId));
      }
    } catch { /* A malformed preset must not hide unrelated decks. */ }
  }
  return (did: number) => presets.get(decks.get(did) ?? -1);
}

export type Bucket = [deck: number, kind: ReviewKind | '', level: string, review: number,
  learning: number, later: number, buried: number, finished: number, readyAt?: number | null, rated?: number,
  dayLearning?: number];

export function beforeNew(reviews: number, fresh: number, mix: number) {
  if (!fresh || mix === 1) return reviews;
  if (mix === 2) return 0;
  return Math.floor((reviews + 1) / (fresh + 1));
}

export function reviewRows(root: DeckTreeNode, buckets: Bucket[], goal: Level,
  order: (id: number) => number | undefined, stopped?: number) {
  const levels = levelsThrough(goal);
  const decks = new Map<number, { node: DeckTreeNode; path: string; cards: Bucket[] }>();
  function visit(node: DeckTreeNode, path: string) {
    decks.set(toNumber(node.deckId), { node, path, cards: [] });
    for (const child of node.children) visit(child as DeckTreeNode, path + '/' + child.deckId + '/');
  }
  visit(root, '/');
  for (const item of buckets) {
    const deck = decks.get(item[0]);
    if (!deck) continue;
    deck.cards.push(item);
  }
  const active = [...decks.values()].filter(d => d.cards.some(b => b[3] || b[4]));
  const result: Partial<Record<ReviewKind, ReviewRow>> = {};
  for (const kind of Object.keys(reviewLabels) as ReviewKind[]) {
    const steps: ReviewStep[] = [];
    let dueTotal = 0, readyAt = Infinity, reviewed = false;
    const graded = kind === 'words' || kind === 'grammar';
    for (const level of graded ? levels : ['']) {
      const group: ReviewStep[] = [];
      for (const [did, deck] of decks) {
        const local = deck.cards.filter(b => b[1] === kind && (graded ? b[2] === level : kind === 'basic' || kind === 'book' || levels.includes(b[2] as Level)));
        if (!local.length) continue;
        const { node } = deck;
        const sum = (index: 3 | 4 | 5 | 6 | 7) => local.reduce((n, b) => n + b[index], 0);
        for (const row of local) {
          if (row[8]) readyAt = Math.min(readyAt, row[8] * 1000);
          if (row[9]) reviewed = true;
        }
        const own = sum(3), learn = Math.min(node.learnCount, sum(4));
        const children = active.filter(d => d.path.startsWith(deck.path));
        const intraday = children.reduce((n,d) => n + d.node.intradayLearning, 0);
        const all = node.reviewCount + Math.max(0, node.learnCount - intraday);
        const available = Math.min(own, all);
        const limited = own - available + sum(4) - learn;
        const tomorrow = sum(6) + limited;
        const mix = order(did);
        // Day learning shares the review limit, but neither learning queue
        // can be blocked by the new/review order.
        const day = Math.min(available, local.reduce((n, b) => n + (b[10] ?? 0), 0));
        if (mix !== 0 && mix !== 1 && mix !== 2 && available > day && node.newCount) {
          result[kind] = { due: 0, failed: true };
          continue;
        }
        const prefix = day + beforeNew(all - day, node.newCount, mix ?? 0);
        const accessible = Math.min(available, prefix);
        const blocked = mix === 1 ? 0 : available - accessible;
        const ownReady = did === stopped ? 0 : accessible + learn;
        dueTotal += ownReady;
        // A mixed session will also serve other due cards. Count those on the
        // button, but never charge them to this tier's checklist a second time.
        const mixed = children.some(d => d.cards.some(b =>
          (b[3] || b[4]) && (b[1] !== kind || (graded && b[2] !== level))));
        const learning = children.reduce((n,d) => n + d.cards.reduce((m,b) => m+b[4],0),0);
        const due = ownReady && mixed ? prefix + learning : ownReady;
        const label = (level + ' ' + reviewLabels[kind]).trim();
        if (own || learn || tomorrow || sum(5) || sum(7)) group.push({
          deckId: did, label, level, due, mixed, tomorrow, finished: sum(7), later: sum(5),
          limited, blocked,
        });
      }
      // A parent may contain cards of its own. Drain leaf decks first.
      group.sort((a,b) => Number(a.mixed) - Number(b.mixed) ||
        decks.get(b.deckId!)!.node.level - decks.get(a.deckId!)!.node.level);
      if (group.length > 1) for (const step of group) step.label += ' · ' + decks.get(step.deckId!)!.node.name;
      steps.push(...group);
    }
    const first = steps.find(s => s.due);
    const sum = (key: 'later' | 'finished') => steps.reduce((n,s) => n + (s[key] ?? 0), 0);
    result[kind] ??= { steps, reviewed, readyAt, due: dueTotal, later: sum('later'), finished: sum('finished'),
      target: first && { ...first, deckId: first.deckId!, mixed: !!first.mixed } };
  }
  return result;
}
