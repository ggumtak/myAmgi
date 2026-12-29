import { Reader } from 'protobufjs/light.js';
import anki from '../anki/generated';
import { callRaw } from '../anki/rpc';
import type { DeckTreeNode } from '../anki/decks';
import { rows } from '../anki/noteFields';
import { reviewLabels, reviewOrder, type ReviewKind, type ReviewRow, type ReviewStep } from './plan';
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

function digit(code: number) {
  if (code >= 48 && code <= 57) return code - 48; // 0–9
  if (code >= 65 && code <= 70) return code - 55; // A–F
  if (code >= 97 && code <= 102) return code - 87; // a–f
  throw new Error('Invalid hex digit');
}

// Decode SQLite hex directly. A description can be hundreds of KB, so
// materializing a separate two-character string for each byte is expensive.
function bytes(hex: string) {
  if (hex.length % 2) throw new Error('Incomplete hex byte');
  const result = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    result[i / 2] = digit(hex.charCodeAt(i)) * 16 + digit(hex.charCodeAt(i + 1));
  }
  return result;
}

// Only a deck with both new and due cards can have its review prefix cut
// short by the preset. A parent's limits need not apply to a child opened
// directly. Skip the virtual root, and stay below older SQLite bind limits.
function orderDecks(root: DeckTreeNode) {
  const ids: string[] = [];
  function visit(node: DeckTreeNode) {
    if (node.newCount && (node.reviewCount || node.learnCount)) {
      const id = String(node.deckId);
      if (id !== '0') ids.push(id);
    }
    for (const child of node.children) visit(child as DeckTreeNode);
  }
  visit(root);
  return ids;
}

// Deck.KindContainer also includes the deck description. Avoid transmitting
// unrelated blobs and never select a deck to read its preset (clears undo).
export async function readOrder(signal?: AbortSignal, root?: DeckTreeNode, query = rows, needed?: Set<string>) {
  const ids = root && orderDecks(root).filter(id => !needed || needed.has(id));
  if (ids?.length === 0) return () => undefined;
  const data: [string, string, string][] = [];
  for (let i = 0; i < (ids?.length ?? 1); i += 900) {
    const batch = ids?.slice(i, i + 900);
    const filter = batch ? ' where id in (' + batch.map(() => '?').join(',') + ')' : '';
    const presets = i || needed ? '' : "select cast(id as text),'preset',hex(config) from deck_config union all ";
    // Normal.config_id precedes the potentially very large description.
    data.push(...await query<[string, string, string]>(presets +
      "select cast(id as text),case when length(kind)>32 then 'prefix' else 'deck' end,hex(substr(kind,1,32)) from decks" + filter,
      batch ?? [], signal));
  }
  const presets = new Map<string, number>();
  const decks = new Map<string, string>();
  for (const [id, kind, hex] of data) {
    try {
      if (kind === 'preset') presets.set(id, anki.deck_config.DeckConfig.Config.decode(bytes(hex)).newMix);
      else {
        const reader = Reader.create(bytes(hex));
        if (reader.uint32() !== 10) continue;
        if (kind === 'prefix') {
          reader.uint32(); // length of the embedded normal deck
          if (reader.uint32() === 8) decks.set(id, reader.int64().toString());
          continue;
        }
        const normal = anki.decks.Deck.Normal.decode(reader.bytes());
        decks.set(id, normal.configId.toString());
      }
    } catch { /* A malformed preset must not hide unrelated decks. */ }
  }
  // Reconciliation already knows the relevant decks. Read just their
  // distinct presets, even in collections with many unrelated presets.
  if (needed) {
    const configIds = [...new Set(decks.values())];
    for (let i = 0; i < configIds.length; i += 900) {
      const batch = configIds.slice(i, i + 900);
      const configs = await query<[string, string]>(
        'select cast(id as text),hex(config) from deck_config where id in (' + batch.map(() => '?').join(',') + ')',
        batch, signal);
      for (const [id, hex] of configs) presets.set(id, anki.deck_config.DeckConfig.Config.decode(bytes(hex)).newMix);
    }
  }
  return (did: number | string) => typeof did === 'number' && !Number.isSafeInteger(did)
    ? undefined : presets.get(decks.get(String(did)) ?? '');
}

export type Bucket = [deck: string | number, kind: ReviewKind | '', level: string, review: number,
  learning: number, later: number, buried: number, finished: number, readyAt?: number | null, rated?: number,
  dayLearning?: number, intraday?: string | null, carried?: number];

export function beforeNew(reviews: number, fresh: number, mix: number) {
  if (!fresh || mix === 1) return reviews;
  if (mix === 2) return 0;
  return Math.floor((reviews + 1) / (fresh + 1));
}

// undefined means no active cards, null means more than one review tier.
type Tier = string | null | undefined;
type ReviewDeck = { node: DeckTreeNode; cards: Bucket[]; tier: Tier; intraday: number; learning: number };
const tier = (kind: Bucket[1], level: string) =>
  kind === 'words' || kind === 'grammar' ? kind + '/' + level : kind;

function combine(a: Tier, b: Tier): Tier {
  if (a === undefined) return b;
  if (b === undefined || a === b) return a;
  return null;
}

// Keep tree order for ties. Each deck contributes its own cards once, then
// passes the learning counts and mix of the whole subtree to its parent.
function reviewDecks(root: DeckTreeNode, buckets: Bucket[]) {
  const byId = new Map<string, Bucket[]>();
  for (const row of buckets) {
    const id = String(row[0]);
    const cards = byId.get(id);
    if (cards) cards.push(row);
    else byId.set(id, [row]);
  }
  const decks = new Map<string, ReviewDeck>();
  function visit(node: DeckTreeNode): ReviewDeck {
    const id = String(node.deckId);
    const cards = byId.get(id) ?? [];
    const deck: ReviewDeck = { node, cards, tier: undefined, intraday: 0, learning: 0 };
    if (cards.length) decks.set(id, deck);
    for (const row of cards) {
      if (!row[3] && !row[4]) continue;
      deck.tier = combine(deck.tier, tier(row[1], row[2]));
      deck.learning += row[4];
    }
    deck.intraday = node.intradayLearning;
    for (const child of node.children) {
      const group = visit(child as DeckTreeNode);
      deck.intraday += group.intraday;
      deck.learning += group.learning;
      deck.tier = combine(deck.tier, group.tier);
    }
    return deck;
  }
  visit(root);
  return decks;
}

// Today asks the engine for its core reviews before NEW, whatever the preset says.
// Optional kinds start as ordinary study and keep the preset's order.
export function reviewRows(root: DeckTreeNode, buckets: Bucket[], goal: Level,
  order: (id: number) => number | undefined, stopped?: number, reviewsFirst = false) {
  const levels = levelsThrough(goal);
  const decks = reviewDecks(root, buckets);
  const result: Partial<Record<ReviewKind, ReviewRow>> = {};
  for (const kind of Object.keys(reviewLabels) as ReviewKind[]) {
    const steps: ReviewStep[] = [];
    let dueTotal = 0, readyAt = Infinity, reviewed = false;
    const graded = kind === 'words' || kind === 'grammar';
    for (const level of graded ? levels : ['']) {
      const group: ReviewStep[] = [];
      for (const [id, deck] of decks) {
        const local = deck.cards.filter(b => b[1] === kind && (graded ? b[2] === level : kind === 'basic' || kind === 'book' || levels.includes(b[2] as Level)));
        if (!local.length) continue;
        // Navigation and custom study still require a safe numeric deck id.
        const did = Number(id);
        if (!Number.isSafeInteger(did)) {
          result[kind] = { due: 0, failed: true };
          continue;
        }
        const { node } = deck;
        const sum = (index: 3 | 4 | 5 | 6 | 7) => local.reduce((n, b) => n + b[index], 0);
        for (const row of local) {
          if (row[8]) readyAt = Math.min(readyAt, row[8] * 1000);
          if (row[9]) reviewed = true;
        }
        const own = sum(3), learn = Math.min(node.learnCount, sum(4));
        const all = node.reviewCount + Math.max(0, node.learnCount - deck.intraday);
        const available = Math.min(own, all);
        // Intraday steps are reachable independently of Anki's time window.
        const limited = own - available + (local.some(b => b[11]) ? 0 : sum(4) - learn);
        const tomorrow = sum(6) + limited;
        const mix = reviewsFirst && reviewOrder.includes(kind) ? 1 : order(did);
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
        const reds = local.flatMap(b => b[11]?.split(',').map(pair => {
          const [id, due] = pair.split(':');
          return [Number(id), Number(due)] as [number, number];
        }) ?? []);
        const ownReady = did === stopped ? 0 : accessible + learn;
        dueTotal += ownReady;
        // A mixed session will also serve other due cards. Count those on the
        // button, but never charge them to this tier's checklist a second time.
        const mixed = deck.tier !== undefined && deck.tier !== tier(kind, level);
        const due = ownReady && mixed ? prefix + deck.learning : ownReady;
        const label = (level + ' ' + reviewLabels[kind]).trim();
        if (own || learn || tomorrow || sum(5) || sum(7) || reds.length) group.push({
          greens: accessible, reds,
          deckId: did, label, level, due, mixed, tomorrow, finished: sum(7), later: sum(5),
          rated: local.reduce((n, b) => n + (b[9] ?? 0) - (b[12] ?? 0), 0) || undefined, limited, blocked,
        });
      }
      // A parent may contain cards of its own. Drain leaf decks first.
      group.sort((a,b) => Number(a.mixed) - Number(b.mixed) ||
        decks.get(String(b.deckId))!.node.level - decks.get(String(a.deckId))!.node.level);
      if (group.length > 1) for (const step of group) step.label += ' · ' + decks.get(String(step.deckId))!.node.name;
      steps.push(...group);
    }
    const first = steps.find(s => s.due);
    const sum = (key: 'later' | 'finished') => steps.reduce((n,s) => n + (s[key] ?? 0), 0);
    result[kind] ??= { steps, reviewed, readyAt, due: dueTotal, later: sum('later'), finished: sum('finished'),
      target: first && { ...first, deckId: first.deckId!, mixed: !!first.mixed } };
  }
  return result;
}
