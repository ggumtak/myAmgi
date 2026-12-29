import { copy } from '../copy/remaining';
import * as anki from '../anki';
import * as today from '../anki/today';
import proto, { type AnkiTypes } from '../anki/generated';
import { rows } from '../anki/noteFields';
import { singleRead, studyRead } from '../anki/readScheduler';
import { SessionProgress } from '../components/study/sessionProgress';
import { isSameStudyCard, withRestoredTopCard } from '../components/study/shownCard';
import { studyPath } from '../components/study/studyPath';
import type { Level } from './settings';
import { findDeck, subtree } from './deckTarget';
import { dailyPortion, reviewOrder } from './plan';
import { refill, remaining, reviewStages, type Stage, type studyPlan } from './studyPlan';

type Work = ReturnType<typeof studyPlan>;
type Status = anki.UndoStatus | null;
type Card = NonNullable<anki.QueuedCard['card']>;
type HiddenCard = [id: number, deckId: number, queue: number];
type Hidden = { card: Card; cards: HiddenCard[] };
type Selection = { deckId: number; step: number; label: string };
type Change = {
  stage: Stage; card: Card; due?: number; step: number; label: string; switches: Selection[];
  introduced: number;
  offer?: { stage: Stage; card: Card; goalDelta: number };
};
// The counters as they stood with the edited card on screen. They only hold
// until a refresh replaces the plan, which `epoch` tells. Older entries share
// the stock objects, so those stay the same and only their numbers are kept.
type Saved = Pick<Work, 'stages' | 'blocked'> & {
  goal: number; lastCard?: number; sources: Map<number, number>; epoch: number;
  stocks: Map<NonNullable<Stage['stock']>, number>;
};
// A flag or a star moves no card, so it saves nothing.
type Edited = { edited: Card; step: number; label: string; switches: Selection[]; saved?: Saved };
type Entry = Change | Edited;

const isGrade = (entry: Entry): entry is Change => !('edited' in entry);

type Changes = AnkiTypes.collection.OpChanges;
export type EditResult = Changes | AnkiTypes.collection.OpChangesWithCount;

// Undo names of the edits the study screen makes. Any other name means
// something else wrote in between, and then nothing is offered.
export const EDITS = {
  flag: ['플래그 설정'], star: ['태그 업데이트', '태그 삭제'],
  hide: ['미루기', '일시중단'], due: ['만기 설정'], forget: ['초기화'], remove: ['노트 삭제'],
};

// A course may return to the same deck at a later level. Review rows are
// already grouped by deck, while NEW rows retain their original plan index.
function sameRow(a: Stage, b: Stage) {
  return a.deckId === b.deckId && a.course === b.course && a.row === b.row;
}

const queue = () => studyRead('getQueuedCards', () => anki.getQueuedCards(3));
const status = () => studyRead('getUndoStatus', anki.undoStatus);
const empty = () => proto.scheduler.QueuedCards.create({});

async function snapshot(level: Level, cutoff: number, first: boolean, signal: AbortSignal) {
  const [{ planQueries }, { timing, readOrder, reviewRows }, { readBuckets }] =
    await Promise.all([import('./data'), import('./reviewQueue'), import('./counts')]);
  const [root, clock] = await Promise.all([
    singleRead('deckTree', 'background', signal, s => anki.deckTree(undefined, s)),
    singleRead('schedTimingToday', 'background', signal, timing),
  ]);
  if (clock.cutoff * 1000 !== cutoff) return;
  const query = planQueries();
  const buckets = await readBuckets(clock, signal, query);
  const needed = new Set(buckets.filter(([, kind, , greens]) => kind && reviewOrder.includes(kind) && greens)
    .map(([id]) => String(id)));
  const rows = reviewRows(root, buckets, level, first ? () => 1 : await readOrder(signal, root, query, needed));
  if (reviewOrder.some(kind => rows[kind]?.failed)) throw Error(copy['loop.unknown']);
  return { root, rows };
}

function pendingSnapshot(level: Level, cutoff: number, version: number, first: boolean, retry = false) {
  const controller = new AbortController();
  const pending = {
    controller, version, level, ready: false, retry,
    read: snapshot(level, cutoff, first, controller.signal),
  };
  const finish = () => { pending.ready = true; };
  pending.read.then(finish, finish);
  return pending;
}

// Only an explicit absence confirms deletion. A transport failure leaves
// the step pending, including in localized desktop builds.
async function existingCard(id: number) {
  try { return await anki.getCard(id); }
  catch (error) {
    if (error instanceof anki.AnkiError && !(await anki.searchCards('cid:' + id)).length) return;
    throw error;
  }
}

export async function checkedStates(card: Card, version: () => number) {
  const expected = version();
  const id = anki.toNumber(card.id);
  if (!isSameStudyCard(card, await existingCard(id))) return;
  const states = await anki.getSchedulingStates(id);
  if (isSameStudyCard(card, await existingCard(id)) && version() === expected) return states;
}

export function nextRed(reds: Stage['reds'], last?: number, through = Infinity) {
  let earliest = Infinity, first: number | undefined;
  for (const [id, due] of reds) {
    if (id !== last && due <= through && due < earliest) { earliest = due; first = id; }
  }
  return first;
}

export function afterGrade(stage: Stage, id: number, queue: number, due?: number): Stage {
  const reds = new Map(stage.reds);
  reds.delete(id);
  if (due !== undefined) reds.set(id, due);
  return { ...stage, reds,
    slots: Math.max(0, stage.slots - Number(queue === 0)),
    greens: Math.max(0, stage.greens - Number(queue === 2 || queue === 3)) };
}

/** The step of a card just hidden outside Today, unless something else wrote in between. */
export async function hideStep(result: AnkiTypes.collection.OpChangesWithCount) {
  const s = result.count ? await status().catch(() => null) : null;
  return s && EDITS.hide.includes(s.undo ?? '') ? s.lastStep : undefined;
}

// A deck selection is an undoable operation. Only follow selections made
// by this controller, and never walk past the recorded answer into history.
export class TodayStudy {
  readonly progress = new SessionProgress();
  goal: number;
  private history: Entry[] = [];
  private undone: Change[] = [];
  deck?: anki.Deck;
  selectionStatus?: anki.UndoStatus;
  private lastStep?: number;
  private lastCard?: number;
  private restored?: Card;
  private redoOffer?: Change['offer'];
  private replay: Selection[] = [];
  private sources = new Map<number, number>();
  private children = new Set<number>();
  private pending?: ReturnType<typeof pendingSnapshot>;
  private hidden?: Hidden;
  private discardQueue = false;
  private epoch = 0;
  settled = false;
  notice = false;
  rollover = false;
  private session?: today.Session;
  private shown?: today.Session;
  private uncounted = false;
  private checked = false;
  // With `first` the engine serves every due review before NEW, in a session of its own.
  constructor(public work: Work, public cutoff: number, public version: number, readonly level?: Level,
    readonly first = false) {
    this.goal = this.counts.total;
  }

  expired() {
    if (Date.now() >= this.cutoff) this.rollover = true;
    return this.rollover;
  }

  private async begin() {
    const session = await studyRead('myamgiTodayBegin', today.begin);
    // The engine has just read its clock again, so its day wins over the plan's.
    if (session.cutoff !== this.cutoff) this.rollover = true;
    return this.session = session;
  }

  async fetch() {
    if (!this.first) return queue();
    for (let again = false;; again = true) {
      const session = this.session ?? await this.begin();
      if (this.rollover) return empty();
      try { return await studyRead('myamgiTodayQueue', () => today.queue(session, 3)); }
      catch (error) {
        // Something else studied, or the collection was reopened.
        // A screen already left must not end the session of the current one.
        if (again || !(error instanceof anki.AnkiError) || (active && active !== this)) throw error;
        if (this.session === session) this.session = undefined;
      }
    }
  }

  // One attempt with the session the card was shown in. Its answer must not
  // reach a later session, where the same card may be a different display.
  async answer(...card: Parameters<typeof anki.answerCard>): Promise<void> {
    if (!this.first) await anki.answerCard(...card);
    else await today.answer(this.shown!, ...card);
  }

  // A lost response leaves it unknown whether the grade was stored. Never
  // send it again. No card is offered until the collection was counted.
  recount() {
    if (!this.level || this.expired()) return;
    this.uncounted = true;
    this.pending?.controller.abort();
    this.pending = pendingSnapshot(this.level, this.cutoff, this.pending?.version ?? this.version, this.first);
    this.discardQueue = true;
    return this.pending.read;
  }

  // A quiet change may arrive even while the first question is rendering.
  // It must neither cancel that render nor mutate the displayed stage.
  prepareRefresh(version: number) {
    if (version <= (this.pending?.version ?? this.version) || !this.level || this.expired()) return;
    this.pending?.controller.abort();
    this.pending = pendingSnapshot(this.level, this.cutoff, version, this.first);
    this.discardQueue = true;
    return this.pending.read;
  }

  async quietRefresh(version: number) {
    this.prepareRefresh(version);
    // A sync can drop history without changing the shown card. Never select
    // a deck or advance the history baseline from this asynchronous read.
    const s = await status().catch(() => null);
    return { undo: this.canUndo(s), redo: this.canRedo(s) };
  }

  // The tree and grouped counts may straddle a write. Discard both together.
  // Allow one background retry per sync. If another grade overtakes that
  // read, keep the live counters and reconcile once at the stage boundary.
  invalidateSnapshot() {
    const pending = this.pending;
    if (!pending) return;
    pending.controller.abort();
    if (!pending.retry) this.pending = pendingSnapshot(pending.level, this.cutoff, pending.version, this.first, true);
  }

  // After the edit Anki's negative queues no longer identify which
  // siblings were available NEW. A sync may also have changed the head.
  private async affected(card: Card, note: boolean): Promise<HiddenCard[]> {
    const id = note ? card.noteId! : card.id!;
    return note || this.pending
      ? rows<HiddenCard>(`select id,did,queue from cards where ${note ? 'nid' : 'id'}=?`, [String(id)])
      : [[anki.toNumber(id), anki.toNumber(card.deckId), card.queue!]];
  }

  async hide(card: Card, note: boolean, mode: anki.BuryOrSuspendMode) {
    const cards = await this.affected(card, note);
    const result = await anki.buryOrSuspendCards(note ? [] : [card.id!], note ? [card.noteId!] : [], mode);
    this.hidden = { card, cards };
    this.invalidateSnapshot();
    return result;
  }

  // A deleted, reset or moved card leaves today's work like a hidden one,
  // unless it is still an ordinary review of today.
  private async leaves(card: Card) {
    const fresh = await existingCard(anki.toNumber(card.id));
    if (fresh?.queue !== 2) return true;
    const { timing } = await import('./reviewQueue');
    return fresh.due > (await timing()).today;
  }

  // A NEW card or a step was moved to today. A card of a child deck is
  // counted when the engine offers it.
  private becomeReview(card: Card) {
    for (const s of this.work.stages) s.reds.delete(anki.toNumber(card.id));
    if (anki.toNumber(card.deckId) !== this.stage.deckId) return;
    this.stage.greens++;
    if (card.queue === 0) this.goal++;
  }

  private save(): Saved {
    const stages = this.work.stages.map(s => ({ ...s, reds: new Map(s.reds) }));
    const stocks = new Map(stages.flatMap(s => s.stock ? [[s.stock, s.stock.remaining] as const] : []));
    return { stages, stocks, blocked: new Set(this.work.blocked), goal: this.goal, lastCard: this.lastCard,
      sources: new Map(this.sources), epoch: this.epoch };
  }

  // Runs one edit of the shown card and links it to Undo when it is certain
  // that nothing else was written meanwhile. Returns its step, if undoable.
  async edit(kind: keyof typeof EDITS, card: Card, run: () => Promise<EditResult>) {
    this.observeStatus(await status().catch(() => null));
    const base = this.lastStep;
    const moves = kind !== 'flag' && kind !== 'star';
    // Without `first` an undone edit leaves the ordinary queue dropped. A grade
    // given then and taken back can jam that queue, so such edits stay final.
    const certain = !moves || this.first;
    const saved = moves && certain ? this.save() : undefined;
    const cards = moves && kind !== 'hide' ? await this.affected(card, kind === 'remove') : undefined;
    let result;
    try { result = await run(); }
    catch (error) {
      // It may have been stored although its response was lost.
      this.observeStatus(await status().catch(() => null));
      throw error;
    }
    // Also when nothing changed: the response to an earlier try may have been lost.
    if (cards) {
      const leaves = await this.leaves(card).catch(() => true);
      if (leaves || card.queue === 0) this.hidden = { card, cards };
      if (!leaves && (card.queue === 0 || card.queue === 1)) this.becomeReview(card);
      this.invalidateSnapshot();
    }
    const s = await status().catch(() => null);
    // Anki counts a step even when nothing changed, but keeps no history
    // for it: Undo still means whatever it meant before.
    const changes = 'changes' in result ? result.changes : result as Changes;
    if (!changes?.card && !changes?.note && base !== undefined && s?.lastStep === base + 1) {
      this.undone = [];
      this.replay = [];
      this.redoOffer = undefined;
      this.lastStep = s.lastStep;
      return;
    }
    if (!certain || base === undefined || s?.lastStep !== base + 1 || !EDITS[kind].includes(s.undo ?? '')) {
      this.observeStatus(s);
      return;
    }
    this.undone = [];
    this.replay = [];
    this.redoOffer = undefined;
    this.push({ edited: card, step: s.lastStep, label: s.undo!, switches: [], saved });
    return this.lastStep = s.lastStep;
  }

  private push(entry: Entry) {
    this.history.push(entry);
    if (this.history.length > 30) this.history.shift();
  }

  private get stale() {
    const entry = this.history.at(-1);
    return !!entry && !isGrade(entry) && !!entry.saved && entry.saved.epoch !== this.epoch;
  }
  /** The step Undo would take back next. */
  get undoStep() { return this.stale ? undefined : this.history.at(-1)?.step; }
  /** Undoing a flag or a star leaves the card on screen as it is. */
  get undoKeepsCard() {
    const entry = this.history.at(-1);
    return !!entry && !isGrade(entry) && !entry.saved && !entry.switches.length;
  }
  /** A sync waits to be merged. The saved counters of an edit would not survive it. */
  get merging() { return !!this.pending; }

  private lastGrade() {
    for (let i = this.history.length; i--;) {
      const entry = this.history[i];
      if (isGrade(entry)) return entry;
    }
  }

  // A note can have siblings in several decks, including local learning
  // steps that the normal sync reconciliation deliberately preserves.
  private async reconcileHidden({ card, cards: hidden }: Hidden) {
    for (const stage of this.work.stages) {
      for (const [id] of hidden) stage.reds.delete(id);
    }
    if (this.pending) {
      // A newer version can supersede the read. Keep the edit until a
      // snapshot actually replaces the stock baseline.
      while (this.pending) await this.refresh(this.pending.version);
    } else {
      const root = await studyRead('deckTree', () => anki.deckTree());
      // The tree also counts greens still blocked behind NEW. Remove the
      // visible green from its serving stage before capping sibling counts.
      if ((card.queue === 2 || card.queue === 3) && this.stage.greens) this.stage.greens--;
      for (const stage of this.work.stages) {
        const deck = findDeck(root, stage.deckId);
        if (!deck || (stage !== this.stage && !hidden.some(([, did]) => findDeck(deck, did)))) continue;
        // Never import blocked greens.
        stage.greens = Math.min(stage.greens, deck.reviewCount + deck.interdayLearningUncapped);
      }
      this.goal -= refill(this.work.stages, root);
    }
    this.hidden = undefined;
  }

  async refresh(version: number) {
    this.prepareRefresh(version);
    if (this.pending?.controller.signal.aborted) {
      this.pending = pendingSnapshot(this.pending.level, this.cutoff, this.pending.version, this.first, true);
    }
    const pending = this.pending;
    if (!pending) return;
    let result;
    try { result = await pending.read; }
    catch (error) {
      if (pending !== this.pending) return;
      this.pending = undefined;
      throw error;
    }
    if (pending !== this.pending) return;
    this.pending = undefined;
    if (!result) { this.rollover = true; return; }
    const { root } = result;
    // Answers given on another device count toward the same portion.
    const portion = this.work.portion;
    const split = portion && dailyPortion(result.rows, portion.size, portion.goal - portion.size,
      this.work.stages.filter(s => s.course === 'kanji' && s.slots).flatMap(s => {
        const deck = findDeck(root, s.deckId);
        return deck ? subtree(deck).ids : [];
      }));
    if (portion) this.work.portion = split?.portion ?? { ...portion, rest: 0, held: [] };
    const { stages: reviews, blocked } = reviewStages(split?.rows ?? result.rows);
    const previous = this.stage;
    const fresh: Stage[] = [];
    for (const stage of this.work.stages) {
      if (stage.course === 'review') continue;
      if (findDeck(root, stage.deckId)) fresh.push({ ...stage, reds: new Map(), greens: 0 });
    }
    this.goal -= refill(fresh, root, { hidden: this.hidden?.cards });
    // Preserve local steps served by mixed decks even without a classified row.
    const stages = [...reviews, ...fresh];
    for (const old of this.work.stages) {
      if (!old.reds.size) continue;
      let original = stages.find(s => sameRow(s, old));
      for (const [id, due] of old.reds) {
        const owner = reviews.find(s => s.reds.has(id));
        let match = original;
        if (owner && owner.deckId !== (this.sources.get(id) ?? old.deckId)) {
          // A sync can change the physical deck, but not the origin.
          this.sources.set(id, owner.deckId);
          if (old.course === 'review') continue;
          match = stages.find(s => s.deckId === owner.deckId && s.course === old.course);
          if (!match) {
            match = { deckId: owner.deckId, label: owner.label, course: old.course,
              greens: 0, slots: 0, reds: new Map() };
            stages.push(match);
          }
        }
        if (!match) {
          if (!findDeck(root, old.deckId)) continue;
          original = match = { ...old, greens: 0, reds: new Map() };
          stages.push(match);
        }
        const scheduled = owner?.reds.get(id) ?? due;
        owner?.reds.delete(id);
        match.reds.set(id, scheduled);
      }
    }
    const current = previous && stages.find(s => sameRow(s, previous));
    if (current) {
      stages.splice(stages.indexOf(current), 1);
      stages.unshift(current);
    }
    this.work.stages = stages.filter(s => s === current || s.standby || s.slots || s.reds.size || s.greens);
    this.work.blocked = blocked;
    this.epoch++;
    this.version = pending.version;
    this.uncounted = false;
    this.discardQueue = true;
  }

  get stage() { return this.work.stages[0]; }
  get counts() { return remaining(this.work.stages); }
  get title() {
    if (!this.stage) return '';
    const label = { review: copy['jlpt.session.stageReview'], kanji: copy['jlpt.session.stageKanji'],
      words: copy['jlpt.session.stageWords'], grammar: copy['jlpt.session.stageGrammar'] };
    return label[this.stage.course](this.stage.label || this.deck?.name?.split('::').pop() || '');
  }

  canUndo(s: Status) {
    const change = this.history.at(-1);
    return !this.stale && !!s?.undo && s.lastStep === this.lastStep && s.undo === (change?.switches.at(-1)?.label ?? change?.label);
  }
  canRedo(s: Status) {
    return !!s?.redo && s.lastStep === this.lastStep && s.redo === this.undone.at(-1)?.label;
  }

  private forgetHistory() {
    this.history = [];
    this.undone = [];
    this.replay = [];
    this.redoOffer = undefined;
    this.lastStep = undefined;
  }

  // Anki's history counter also advances on flag, tag and sync writes.
  // Establish a new baseline after those writes, before submitting a grade.
  observeStatus(s: Status) {
    if (s?.lastStep !== this.lastStep) this.forgetHistory();
    this.lastStep = s?.lastStep;
  }

  async undo(s: Status) {
    const edited = this.history.length > 0 && !isGrade(this.history.at(-1)!);
    if (!this.canUndo(s) || ((this.first || edited) && this.expired())) return;
    s = await status();
    if (!this.canUndo(s)) return;
    const change = this.history.at(-1)!;
    for (const selection of [...change.switches].reverse()) {
      if (s.undo !== selection.label) return this.forgetHistory();
      const popped = await anki.undo();
      s = await status();
      if (popped.counter !== selection.step || s.lastStep !== popped.newStatus?.lastStep) return this.forgetHistory();
    }
    if (s.undo !== change.label) return this.forgetHistory();
    const result = await anki.undo();
    if (result.counter !== change.step) throw Error(copy['loop.unknown']);
    this.history.pop();
    this.lastStep = result.newStatus?.lastStep ?? undefined;
    this.redoOffer = undefined;
    this.replay = [];
    if (!isGrade(change)) {
      // Only grades can be redone.
      this.undone = [];
      if (change.saved) this.restore(change.saved, change.edited);
      else if (change.switches.length) this.deck = undefined;
      return result;
    }
    this.undone.push(change);
    this.lastCard = anki.toNumber(this.lastGrade()?.card.id);

    // Invert only this grade. A pre-sync array would discard unrelated
    // work discovered since the answer, even after a deck switch.
    const { stage, card, introduced, offer } = change;
    const id = anki.toNumber(card.id);
    this.invalidateSnapshot();
    const stages = this.work.stages;
    if (offer?.goalDelta) {
      const exposed = stages.find(s => sameRow(s, offer.stage));
      if (exposed?.greens) exposed.greens--;
      this.goal -= offer.goalDelta;
    }
    const index = stages.findIndex(s => sameRow(s, stage));
    const current = index < 0 ? { ...stage, slots: 0, greens: 0, reds: new Map<number, number>() }
      : stages.splice(index, 1)[0];
    for (const s of stages) s.reds.delete(id);
    current.reds.delete(id);
    if (card.queue === 1) current.reds.set(id, card.due!);
    else if (introduced) {
      current.slots += introduced;
      if (current.stock) current.stock.remaining += introduced;
    } else current.greens++;
    stages.unshift(current);
    this.restored = card;
    this.deck = undefined;
    return result;
  }

  // Later grades were taken back first, so the counters of that moment hold.
  private restore({ stages, stocks, blocked, goal, lastCard, sources }: Saved, card: Card) {
    for (const [stock, left] of stocks) stock.remaining = left;
    this.work.stages = stages;
    this.work.blocked = blocked;
    this.goal = goal;
    this.lastCard = lastCard;
    this.sources = sources;
    this.hidden = undefined;
    this.restored = card;
    this.deck = undefined;
    this.invalidateSnapshot();
  }

  async redo() {
    if ((this.first && this.expired()) || !this.canRedo(await status())) return;
    const result = await anki.redo();
    const change = this.undone.pop()!;
    this.lastStep = result.newStatus?.lastStep ?? undefined;
    // Recompute the offer against the live queue. Sync may already count it.
    this.history.push({ ...change, step: this.lastStep!, switches: [], offer: undefined });
    this.replay = [...change.switches];
    this.redoOffer = change.offer;
    this.applyGrade(change.card, change.due);
    this.restored = undefined;
    return result;
  }

  private applyGrade(card: Card, due?: number) {
    const id = anki.toNumber(card.id);
    this.lastCard = id;
    this.invalidateSnapshot();
    if (due !== undefined) this.sources.set(id, anki.toNumber(card.deckId));
    if (card.queue === 0 && this.stage.stock) this.stage.stock.remaining--;
    this.work.stages[0] = afterGrade(this.stage, id, card.queue ?? 0, due);
  }

  record(card: Card, fresh: anki.Card | undefined, s: Status, seconds?: number | null) {
    const due = fresh ? fresh.queue === 1 && fresh.due * 1000 < this.cutoff ? fresh.due : undefined
      : seconds != null ? Math.floor(Date.now() / 1000) + seconds : undefined;
    this.undone = [];
    this.replay = [];
    // The host uses Korean with English fallback. Only link a contiguous
    // answer operation to Undo. The grade itself succeeded even if another
    // writer won the race to the status read.
    const verified = this.lastStep !== undefined && s?.lastStep === this.lastStep + 1 &&
      (s.undo === '카드 학습' || s.undo === 'Answer Card');
    if (verified) {
      this.push({ stage: this.stage, card, introduced: Number(card.queue === 0),
        due, step: s.lastStep, label: s.undo, switches: [] });
    } else this.history = [];
    this.lastStep = s?.lastStep;
    this.applyGrade(card, due);
    return verified ? s.lastStep : undefined;
  }

  private async select(deckId: number) {
    this.children.clear();
    // Selecting a deleted id can itself leave an invalid current deck.
    const current = await anki.getCurrentDeck();
    if (anki.toNumber(current.id) === deckId) {
      this.deck = current;
      if (this.lastStep === undefined) {
        this.selectionStatus = await status();
        this.observeStatus(this.selectionStatus);
      }
      return true;
    }
    let target;
    try { target = await anki.getDeck(deckId); }
    catch (error) {
      if (error instanceof anki.AnkiError &&
          !(await anki.getDeckNames()).some(d => anki.toNumber(d.id) === deckId)) return false;
      throw error;
    }
    const before = this.history.length ? await status() : null;
    if (before && before.lastStep !== this.lastStep) this.forgetHistory();
    const replay = this.replay[0];
    if (replay && replay.deckId === deckId && before?.redo === replay.label && this.lastStep === before.lastStep) {
      await anki.redo();
      this.replay.shift();
    } else {
      await anki.setCurrentDeck(deckId);
      this.replay = [];
      this.undone = [];
    }
    this.deck = target;
    const change = this.history.at(-1);
    const s = this.selectionStatus = await status();
    if (change) {
      if (!anki.isSelectDeckUndoStatus(s) || !before || s.lastStep !== before.lastStep + 1) this.forgetHistory();
      else {
        change.switches.push({ deckId, step: s.lastStep, label: s.undo });
        this.lastStep = s.lastStep;
      }
    } else this.observeStatus(s);
    return true;
  }

  private async belongs(card: Card) {
    const did = anki.toNumber(card.deckId);
    if (did === this.stage.deckId || this.children.has(did)) return true;
    const child = await anki.getDeck(did);
    if (!this.deck?.name || !child.name.startsWith(this.deck.name + '::')) return false;
    this.children.add(did);
    return true;
  }

  private async specific(id: number, restored?: Card) {
    const card = await existingCard(id);
    if (!card || anki.toNumber(card.originalDeckId) || card.queue < 0) return;
    if (restored) {
      if (!isSameStudyCard(restored, card) || !(await this.belongs(card)) ||
          (card.queue === 0 && (this.stage.course === 'review' || !this.stage.slots))) return;
    } else if (card.queue !== 1 || card.due * 1000 >= this.cutoff ||
        anki.toNumber(card.deckId) !== (this.sources.get(id) ?? this.stage.deckId)) return;
    const states = await anki.getSchedulingStates(id);
    return withRestoredTopCard(empty(), card, states);
  }

  // Anki's mixed order may expose a green behind NEW. Give it a review
  // row of its own, so a lapse never joins the introductions it interrupted.
  private resumeReview() {
    const stages = this.work.stages;
    const { deckId, label } = this.stage;
    const index = stages.findIndex(s => s.course === 'review' && s.deckId === deckId);
    stages.unshift(index < 0 ? { deckId, label, course: 'review', slots: 0, greens: 0, reds: new Map() }
      : stages.splice(index, 1)[0]);
  }

  private offer(q: anki.QueuedCards, start: Stage['course']) {
    if (this.expired()) return empty();
    this.shown = this.session;
    this.checked = false;
    const card = q.cards[0].card!;
    const id = anki.toNumber(card.id);
    const did = anki.toNumber(card.deckId);
    if (this.stage.course !== 'review' && (card.queue === 2 || card.queue === 3)) this.resumeReview();
    const stage = this.stage;
    const previousGoal = this.goal;
    // A parent can serve work counted under a later child. Transfer it
    // once. Mixed ordering can also expose a previously blocked green.
    if (card.queue === 1) {
      for (const s of this.work.stages) if (s !== stage) s.reds.delete(id);
      stage.reds.set(id, card.due!);
      this.sources.set(id, did);
    } else if (card.queue === 2 || card.queue === 3) {
      const owner = this.work.stages.find(s => s.deckId === did && s.greens);
      if (owner && owner !== stage) { owner.greens--; stage.greens++; }
      else if (!stage.greens) {
        stage.greens++;
        this.goal++;
      }
    }
    // Only the first offer belongs to this answer. An independent snapshot
    // can raise the floor below, but that work must survive Undo.
    // After an edit that moved a card there is nothing to keep: undoing the
    // edit brings back its saved counters.
    const last = this.history.at(-1);
    const change = last && !isGrade(last) && last.saved ? undefined : this.lastGrade();
    if (change && !change.offer) change.offer = { stage, card, goalDelta: this.goal - previousGoal };
    this.redoOffer = undefined;
    this.goal = Math.max(this.goal, this.counts.total);
    this.notice = start === 'review' && stage.course !== 'review';
    let slots = stage.course === 'review' ? 0 : stage.slots;
    let greens = this.work.portion?.rest ? stage.greens : Infinity;
    const stop = q.cards.findIndex(c => c.card?.queue === 0 ? --slots < 0 : c.card?.queue !== 1 && --greens < 0);
    if (stop >= 0) q.cards = q.cards.slice(0, stop);
    return q;
  }

  async next(prefetched?: anki.QueuedCards, stale = () => false) {
    this.selectionStatus = undefined;
    if (this.hidden) await this.reconcileHidden(this.hidden);
    const start = this.stage?.course;
    const failed = new Map<number, unknown>();
    while (!stale() && !this.expired()) {
      // Undo owns the next offer. A refreshed tree must not spend its refund
      // or remove the restored stage before the exact card is checked.
      if (this.uncounted && !this.pending) void this.recount();
      const ready = this.pending?.ready && !this.pending.controller.signal.aborted;
      if (this.pending && (!this.stage || this.uncounted || (!this.restored && ready))) {
        await this.refresh(this.pending.version);
        continue;
      }
      if (!this.stage) {
        // Hidden cards and optional ones of the same deck took places in the portion. Count once more
        // and go on with what is left of it. Reading again would end the undo of an edit made just now.
        const last = this.history.at(-1);
        if (!this.work.portion?.rest || this.checked || !this.level || (last && !isGrade(last))) break;
        this.checked = true;
        void this.recount();
        continue;
      }
      const stage = this.stage;
      if (stage.standby && !stage.slots && !stage.greens && !stage.reds.size && !this.restored) {
        this.work.stages.shift();
        continue;
      }
      if (this.discardQueue) {
        this.deck = undefined;
        prefetched = undefined;
        this.discardQueue = false;
      }
      if (anki.toNumber(this.deck?.id) !== stage.deckId) {
        prefetched = undefined;
        if (!await this.select(stage.deckId)) {
          if (this.pending) await this.refresh(this.pending.version);
          else this.work.stages.shift();
          continue;
        }
      }
      // Rebuilding a dropped queue here can leave the restored card in it
      // after Redo, with a stale mtime. Only the exact card is needed.
      if (this.restored) {
        const card = this.restored;
        const exact = await this.specific(anki.toNumber(card.id), card);
        if (stale()) break;
        this.restored = undefined;
        if (exact) return this.offer(exact, start);
        this.undone = [];
        prefetched = undefined;
      }
      // Adjacent levels in one physical deck share one learning queue.
      // Keep interleaving with NEW until the last allocated level runs out.
      const following = this.work.stages[1];
      if (!stage.slots && !stage.greens && following?.slots && following.deckId === stage.deckId &&
          following.course === stage.course) {
        for (const [id, due] of stage.reds) following.reds.set(id, due);
        this.work.stages.shift();
        continue;
      }
      // A step becoming due during Undo must not displace the original offer.
      if (this.redoOffer && sameRow(stage, this.redoOffer.stage)) {
        const { card } = this.redoOffer;
        const exact = await this.specific(anki.toNumber(card.id), card);
        if (stale()) break;
        this.redoOffer = undefined;
        if (exact) return this.offer(exact, start);
      }
      let q = prefetched ?? await this.fetch();
      prefetched = undefined;
      if (stale() || this.expired()) break;
      const head = q.cards[0]?.card;
      if (head && !await this.belongs(head)) {
        this.deck = undefined;
        if (!await this.select(stage.deckId)) q = empty();
        else {
          q = await this.fetch();
          if (q.cards[0]?.card && !await this.belongs(q.cards[0].card)) throw Error(copy['loop.unknown']);
        }
      }
      // A queue rebuild can put a step from another phase at the head.
      // Only adopt previously unknown steps as carried-over review work.
      const first = q.cards[0]?.card;
      if (first?.queue === 1) {
        const id = anki.toNumber(first.id);
        if (!this.work.stages.some(s => s.reds.has(id))) {
          if (stage.course !== 'review') this.resumeReview();
          this.stage.reds.set(id, first.due!);
          this.sources.set(id, anki.toNumber(first.deckId));
          if (stage !== this.stage) continue;
        }
      }
      const normal = q.cards.findIndex(c => c.card?.queue !== 1);
      const card = q.cards[normal]?.card;
      const newBlocked = card?.queue === 0 && (stage.course === 'review' || !stage.slots);
      // The deck has more due reviews than its share of today's portion.
      const held = !!this.work.portion?.rest && !stage.greens && (card?.queue === 2 || card?.queue === 3);
      const playable = card && !newBlocked && !held && await this.belongs(card);
      // While a regular card is available only due steps may interrupt it.
      // Otherwise learn ahead to zero, even outside the engine's window.
      const candidates = new Map(stage.reds);
      for (const id of failed.keys()) candidates.delete(id);
      while (candidates.size && !stale() && !this.expired()) {
        const id = nextRed(candidates, this.lastCard, playable ? Date.now() / 1000 : Infinity)
          ?? (playable ? undefined : this.lastCard);
        if (id === undefined || !candidates.has(id)) break;
        candidates.delete(id);
        if (first?.queue === 1 && anki.toNumber(first.id) === id) return this.offer(q, start);
        try {
          const red = await this.specific(id);
          if (red) return this.offer(red, start);
          stage.reds.delete(id);
        } catch (error) { failed.set(id, error); }
      }
      if (stale() || this.expired()) break;
      if (playable) {
        if (normal > 0) q.cards = q.cards.slice(normal);
        return this.offer(q, start);
      }
      // Never leave a stage or announce the new phase on partial sync data.
      if (this.pending) {
        await this.refresh(this.pending.version);
        continue;
      }
      if (stage.reds.size) throw failed.values().next().value;
      if (newBlocked && q.reviewCount) this.work.blocked.add(stage.deckId);
      else if (!q.reviewCount) this.work.blocked.delete(stage.deckId);
      this.work.stages.shift();
    }
    return empty();
  }
}

let active: TodayStudy | undefined;
export function startToday(work: Work, cutoff: number, version: number, level: Level, first = false) {
  active = new TodayStudy(work, cutoff, version, level, first);
  return studyPath(active.stage.deckId, 'jlpt') + '&today=1';
}
export function currentToday() { return active; }
