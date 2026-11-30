import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as anki from '../../anki';
import { useApp } from '../../context/AppContext';
import { RAID, SKILL, skillLevel, type AnswerOutcome, type RaidGauges, type RaidRating, type RaidState } from './raidRules';
import { RaidSession, getRaidGauges, type RaidLoot } from './raidSession';
import { playRaidSound, primeRaidSound, setRaidSoundDucked } from './raidSound';
import {
  commitRaid,
  flushRaid,
  getRaidSnapshot,
  raidSettings,
  setRaidHold,
  setRaidStudying,
  useRaidSnapshot,
  useReducedMotion,
} from './raidStore';

/** The last thing that happened, for the strip's one-shot effects (`seq` restarts them). */
export interface RaidFx {
  seq: number;
  kind: 'answer' | 'undo' | 'redo';
  outcome: AnswerOutcome | null;
  /** Stage the monster on screen had before this event. */
  fromStage: number;
}

export interface RaidReviewer {
  state: RaidState;
  gauges: RaidGauges;
  loot: RaidLoot;
  /** The record when this reviewer session began, for "before → after" at its end. */
  start: RaidState;
  fx: RaidFx | null;
  /** Animations and floating numbers may play (off on e-ink, reduced motion, or 연출 off). */
  motion: boolean;
  /** Sounds may play. */
  sound: boolean;
  eink: boolean;
  /** After `anki.answerCard` saved the answer; `step` is its undo step. Never awaits. */
  answer: (card: AnsweredCard, rating: anki.Rating, ms: number, step?: number) => void;
  undo: (step: number, inverseStep?: number) => void;
  redo: (step: number, inverseStep?: number) => void;
}

/** The card as it was before the answer (the queue's copy). */
export interface AnsweredCard {
  ctype?: number | null;
  interval?: number | null;
  deckId?: unknown;
  originalDeckId?: unknown;
}

/**
 * Anki's day for "today" (원정 보너스, 일일 누적 보상): the local date shifted back by the
 * collection's rollover hour, so a new day starts when the scheduler's does.
 */
export function ankiDay(now: number, rolloverHour: number): number {
  const local = now - new Date(now).getTimezoneOffset() * 60_000;
  return Math.floor((local - rolloverHour * 3_600_000) / 86_400_000);
}

/** Deck id → id of its top-level deck, from the deck names. */
async function loadRootDecks(): Promise<Map<number, number>> {
  const entries = await anki.getDeckNames(false, true);
  const byName = new Map(entries.map((e) => [e.name ?? '', anki.toNumber(e.id)]));
  return new Map(
    entries.map((e) => [anki.toNumber(e.id), byName.get((e.name ?? '').split('::')[0]) ?? anki.toNumber(e.id)])
  );
}

const RATING: Record<number, RaidRating> = {
  [anki.Rating.AGAIN]: 'again',
  [anki.Rating.HARD]: 'hard',
  [anki.Rating.GOOD]: 'good',
  [anki.Rating.EASY]: 'easy',
};
/** Anki's card type "review" (0 new, 1 learning, 2 review, 3 relearning). */
const CARD_TYPE_REVIEW = 2;

/** Every reward is heard the moment it is earned; the biggest one leads. */
function playFor(o: AnswerOutcome, state: RaidState, combo: number) {
  if (o.blocked) {
    playRaidSound(o.grit ? 'grit' : 'block');
    return;
  }
  playRaidSound(o.lightning ? 'thunder' : o.crit ? 'crit' : 'hit', combo);
  if (o.slash) playRaidSound('slash');
  if (o.pet) playRaidSound('pet');
  if (o.raid?.won) playRaidSound('raid');
  else if (o.kills.length > 0) {
    playRaidSound(o.kills.some((k) => k.boss) ? 'boss' : 'kill');
    if (skillLevel(state, SKILL.goldenHand) > 0) playRaidSound('coins');
  }
  if (o.hatched || o.evolved) playRaidSound('hatch');
  else if (o.levelsGained > 0) playRaidSound('levelup');
  else if (o.expedition || o.daily) playRaidSound('reward');
}

/**
 * The raid inside the reviewer. Returns null while the raid is off (or not loaded yet), and
 * then does nothing at all, so the reviewer is exactly what it was without the feature.
 */
export function useRaidReviewer({
  canRedo,
  cardAudioPlaying,
}: {
  canRedo: boolean;
  cardAudioPlaying: boolean;
}): RaidReviewer | null {
  const { prefs, info, resolvedTheme } = useApp();
  const eink = resolvedTheme === 'eink';
  const reduced = useReducedMotion();
  const settings = useMemo(() => raidSettings(prefs, info, eink, reduced), [prefs, info, eink, reduced]);
  const { enabled, sound } = settings;
  const motion = settings.motion && !eink && !reduced;
  const snapshot = useRaidSnapshot();
  const active = enabled && snapshot.ready;

  const sessionRef = useRef<RaidSession | null>(null);
  const startRef = useRef<RaidState | null>(null);
  if (active && !sessionRef.current) {
    sessionRef.current = new RaidSession();
    startRef.current = snapshot.state;
  }
  // Top-level decks and the rollover hour, read once; until then answers still count, just
  // not towards the expedition and the daily reward.
  const contextRef = useRef<{ roots: Map<number, number>; rollover: number } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void Promise.all([loadRootDecks(), anki.getPreferences().catch(() => null)])
      .then(([roots, prefs]) => {
        if (!cancelled) contextRef.current = { roots, rollover: prefs?.scheduling?.rollover ?? 4 };
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  const [fx, setFx] = useState<RaidFx | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    setRaidStudying(true);
    return () => {
      setRaidStudying(false);
      setRaidHold(false);
      void flushRaid();
    };
  }, [enabled]);

  useEffect(() => {
    if (enabled) setRaidHold(canRedo);
  }, [enabled, canRedo]);

  useEffect(() => {
    if (enabled && sound) return primeRaidSound();
  }, [enabled, sound]);

  useEffect(() => {
    setRaidSoundDucked(cardAudioPlaying);
  }, [cardAudioPlaying]);

  const soundRef = useRef(sound);
  soundRef.current = enabled && sound;

  const answer = useCallback((card: AnsweredCard, rating: anki.Rating, ms: number, step?: number) => {
    const session = sessionRef.current;
    const before = getRaidSnapshot();
    if (!session || !before.ready) return;
    const mature = card.ctype === CARD_TYPE_REVIEW && (card.interval ?? 0) >= RAID.matureIvlDays;
    const ctx = contextRef.current;
    const home = anki.toNumber(card.originalDeckId) || anki.toNumber(card.deckId);
    const res = session.answer(
      before.state,
      {
        rating: RATING[rating] ?? 'good',
        mature,
        ms,
        deckId: ctx ? ctx.roots.get(home) ?? home : undefined,
        day: ctx ? ankiDay(Date.now(), ctx.rollover) : undefined,
      },
      step
    );
    if (res.outcome.ignored) return;
    commitRaid(res.state);
    setFx({ seq: ++seqRef.current, kind: 'answer', outcome: res.outcome, fromStage: before.state.stage });
    if (soundRef.current) playFor(res.outcome, before.state, res.gauges.combo);
  }, []);

  const replay = useCallback((kind: 'undo' | 'redo', step: number, inverseStep?: number) => {
    const session = sessionRef.current;
    const before = getRaidSnapshot();
    if (!session || !before.ready) return;
    const next =
      kind === 'undo'
        ? session.undo(before.state, step, inverseStep)
        : session.redo(before.state, step, inverseStep);
    if (!next) return;
    // Anki has a redo now (or still): hold collection writes before this commit schedules
    // one, since a config write drops the redo. The canRedo effect lifts it again.
    setRaidHold(true);
    commitRaid(next);
    setFx({ seq: ++seqRef.current, kind, outcome: null, fromStage: before.state.stage });
  }, []);

  const undo = useCallback((step: number, inverseStep?: number) => replay('undo', step, inverseStep), [replay]);
  const redo = useCallback((step: number, inverseStep?: number) => replay('redo', step, inverseStep), [replay]);

  const session = sessionRef.current;
  return useMemo(
    () =>
      active && session
        ? {
            state: snapshot.state,
            gauges: getRaidGauges(),
            loot: session.loot,
            start: startRef.current ?? snapshot.state,
            fx,
            motion,
            sound: enabled && sound,
            eink,
            answer,
            undo,
            redo,
          }
        : null,
    // `fx` changes with every event, which is also when the session's gauges and loot move.
    [active, session, snapshot.state, fx, motion, sound, enabled, eink, answer, undo, redo]
  );
}
