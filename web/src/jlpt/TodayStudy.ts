import { copy } from '../copy/remaining';
import * as anki from '../anki';
import proto from '../anki/generated';
import { studyRead } from '../anki/readScheduler';
import { SessionProgress } from '../components/study/sessionProgress';
import { withRestoredTopCard } from '../components/study/shownCard';
import { studyPath } from '../components/study/studyPath';
import type { Level } from './settings';
import { deckTarget } from './deckTarget';
import { reviewOrder } from './plan';
import { remaining, reviewStages, type Stage, type studyPlan } from './studyPlan';

type Work = ReturnType<typeof studyPlan>;
type Status = anki.UndoStatus | null;
type Change = { before: Stage[]; after: Stage[]; step: number; id: number; switches: number };

const queue = (learning = false) => studyRead('getQueuedCards', () => anki.getQueuedCards(3, learning));
const status = () => studyRead('getUndoStatus', anki.undoStatus);
const empty = () => proto.scheduler.QueuedCards.create({});

export function nextRed(reds: Stage['reds']) {
  let earliest = Infinity, first: number | undefined;
  for (const [id, due] of reds) {
    if (due < earliest) { earliest = due; first = id; }
  }
  return first;
}

export function afterGrade(stage: Stage, id: number, queue: number, due?: number): Stage {
  const reds = new Map(stage.reds);
  reds.delete(id);
  if (due !== undefined) reds.set(id, due);
  return { ...stage, reds,
    slots: Math.max(0, stage.slots - Number(queue === 0)),
    stock: stage.stock === undefined ? undefined : stage.stock - Number(queue === 0),
    greens: Math.max(0, stage.greens - Number(queue === 2 || queue === 3)) };
}

// A deck selection is an undoable operation. Only follow selections made
// by this controller, and never walk past the recorded answer into history.
export class TodayStudy {
  readonly progress = new SessionProgress();
  readonly goal: number;
  private history: Change[] = [];
  private undone: Change[] = [];
  deck?: anki.Deck;
  selectionStatus?: anki.UndoStatus;
  private lastStep?: number;
  private restored?: number;
  settled = false;
  notice = false;
  rollover = false;
  constructor(public work: Work, public cutoff: number, public version: number, private level?: Level) {
    this.goal = this.counts.total;
  }

  // An external collection change invalidates the queue. Reconcile once
  // after grading, without scanning all unseen cards or loading kanji text.
  async refresh(version: number) {
    if (version === this.version || !this.level || Date.now() >= this.cutoff) return;
    const [{ readReviews }, { timing }] = await Promise.all([import('./data'), import('./reviewQueue')]);
    const [root, clock] = await Promise.all([anki.deckTree(), timing()]);
    if (clock.cutoff * 1000 !== this.cutoff) {
      this.cutoff = 0;
      return;
    }
    const rows = await readReviews(this.level, root, clock);
    if (reviewOrder.some(kind => rows[kind]?.failed)) throw Error(copy['loop.unknown']);
    const review = reviewStages(rows);
    const fresh = this.work.stages.filter(s => s.course !== 'review').map(stage => {
      const target = deckTarget(root, stage.deckId, stage.label);
      const spent = Math.max(0, (stage.stock ?? 0) - (target?.uncapped ?? 0));
      return { ...stage, stock: target?.uncapped, slots: Math.max(0, Math.min(stage.slots - spent, target?.newCount ?? 0)) };
    });
    const previous = this.stage;
    if (previous && previous.course !== 'review') {
      const current = fresh.shift()!;
      const own = review.stages.find(s => s.deckId === current.deckId);
      // Other decks, including newly synced reds, wait for this boundary.
      this.work.stages = [{ ...current, greens: own?.greens ?? 0, reds: own?.reds ?? new Map() },
        ...review.stages.filter(s => s !== own), ...fresh];
    } else this.work.stages = [...review.stages, ...fresh];
    this.work.blocked = review.blocked;
    if ((await status()).lastStep !== this.lastStep) {
      this.history = [];
      this.undone = [];
    }
    this.version = version;
    // A sync can change the selected deck. Only a switch performed
    // below belongs to this session's last answer.
    this.deck = await anki.getCurrentDeck();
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
    return !!s?.undo && s.lastStep === this.lastStep && !!this.history.length;
  }
  canRedo(s: Status) {
    return !!s?.redo && s.lastStep === this.lastStep && !!this.undone.length;
  }

  async undo(s: Status) {
    if (!this.canUndo(s)) return;
    const change = this.history.at(-1)!;
    for (let i = 0; i < change.switches; i++) {
      if (!anki.isSelectDeckUndoStatus(s)) throw Error(copy['loop.unknown']);
      s = (await anki.undo()).newStatus as Status;
    }
    const result = await anki.undo();
    if (result.counter !== change.step) throw Error(copy['loop.unknown']);
    this.history.pop();
    this.lastStep = result.newStatus?.lastStep ?? undefined;
    this.undone.push({ ...change, step: this.lastStep!, switches: 0 });
    this.work.stages = change.before;
    this.restored = change.id;
    this.deck = undefined;
    return result;
  }

  async redo() {
    const result = await anki.redo();
    const change = this.undone.pop()!;
    this.lastStep = result.newStatus?.lastStep ?? undefined;
    this.history.push({ ...change, step: this.lastStep! });
    this.work.stages = change.after;
    this.restored = undefined;
    return result;
  }

  record(card: NonNullable<anki.QueuedCard['card']>, fresh: anki.Card | undefined, s: Status, seconds?: number | null) {
    const id = anki.toNumber(card.id);
    // A failed post-answer read must not lose an intraday step. A
    // predicted due is only a candidate. specific() always revalidates.
    const due = fresh ? fresh.queue === 1 && fresh.due * 1000 < this.cutoff ? fresh.due : undefined
      : seconds != null ? Math.floor(Date.now() / 1000) + seconds : undefined;
    const before = this.work.stages;
    const after = [afterGrade(this.stage, id, card.queue ?? 0, due), ...before.slice(1)];
    this.work.stages = after;
    this.undone = [];
    this.lastStep = s?.lastStep;
    if (this.lastStep) {
      this.history.push({ before, after, step: this.lastStep, id, switches: 0 });
      if (this.history.length > 30) this.history.shift();
    } else this.history = [];
  }

  private async specific(q: anki.QueuedCards, id: number, restoring: boolean) {
    const card = await anki.getCard(id);
    if (anki.toNumber(card.originalDeckId) || anki.toNumber(card.deckId) !== this.stage.deckId ||
        card.queue < 0 || (!restoring && (card.queue !== 1 || card.due * 1000 >= this.cutoff))) return;
    return withRestoredTopCard(q, card, await anki.getSchedulingStates(id));
  }

  async next(prefetched?: anki.QueuedCards, stale = () => false) {
    this.selectionStatus = undefined;
    const start = this.stage?.course;
    while (this.stage && !stale() && Date.now() < this.cutoff) {
      const stage = this.stage;
      if (anki.toNumber(this.deck?.id) !== stage.deckId) {
        const previous = this.deck;
        this.deck = await anki.getStudyDeck(stage.deckId);
        if (previous && this.history.length) {
          this.history.at(-1)!.switches++;
          this.selectionStatus = await status();
          this.lastStep = this.selectionStatus.lastStep;
        }
        prefetched = undefined;
      }
      let q = prefetched ?? await queue();
      prefetched = undefined;
      if (stale()) break;
      const head = q.cards[0]?.card;
      if (this.restored !== undefined) {
        const id = this.restored;
        this.restored = undefined;
        if (anki.toNumber(head?.id) === id) return q;
        const exact = await this.specific(q, id, true);
        if (exact) return exact;
      }
      const newBlocked = head?.queue === 0 && !stage.slots;
      if (newBlocked && stage.reds.size) q = await queue(true);
      if (q.cards.length && (!newBlocked || q.cards[0].card?.queue === 1)) {
        this.notice = start === 'review' && stage.course !== 'review';
        // Limit speculative rendering too. A later new card is never
        // actionable until the engine returns it as an eligible head.
        let slots = stage.slots;
        const stop = q.cards.findIndex(c => c.card?.queue === 0 && --slots < 0);
        if (stop >= 0) q.cards = q.cards.slice(0, stop);
        return q;
      }
      // With a zero/short window neither queue necessarily contains
      // the red. Revalidate it, including its deck and the study day.
      while (stage.reds.size && !stale()) {
        const id = nextRed(stage.reds)!;
        const red = await this.specific(q, id, false);
        if (red) {
          red.cards = red.cards.slice(0, 1);
          this.notice = start === 'review' && stage.course !== 'review';
          return red;
        }
        stage.reds.delete(id);
      }
      if (stale()) break;
      if (newBlocked && q.reviewCount) this.work.blocked.add(stage.deckId);
      else if (!q.reviewCount) this.work.blocked.delete(stage.deckId);
      this.work.stages = this.work.stages.slice(1);
    }
    this.rollover = Date.now() >= this.cutoff;
    return empty();
  }
}

let active: TodayStudy | undefined;
export function startToday(work: Work, cutoff: number, version: number, level: Level) {
  active = new TodayStudy(work, cutoff, version, level);
  return studyPath(active.stage.deckId, 'jlpt') + '&today=1';
}
export function currentToday() { return active; }
