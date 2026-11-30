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
  startLevel: number;
  fx: RaidFx | null;
  /** Animations and floating numbers may play (off on e-ink, reduced motion, or 연출 off). */
  motion: boolean;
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
}

const RATING: Record<number, RaidRating> = {
  [anki.Rating.AGAIN]: 'again',
  [anki.Rating.HARD]: 'hard',
  [anki.Rating.GOOD]: 'good',
  [anki.Rating.EASY]: 'easy',
};
/** Anki's card type "review" (0 new, 1 learning, 2 review, 3 relearning). */
const CARD_TYPE_REVIEW = 2;

function playFor(o: AnswerOutcome, state: RaidState, combo: number) {
  if (o.blocked) {
    playRaidSound(o.grit ? 'grit' : 'block');
    return;
  }
  playRaidSound(o.lightning ? 'thunder' : o.crit ? 'crit' : 'hit', combo);
  if (o.slash) playRaidSound('slash');
  if (o.kills.length > 0) {
    playRaidSound(o.kills.some((k) => k.boss) ? 'boss' : 'kill');
    if (skillLevel(state, SKILL.goldenHand) > 0) playRaidSound('coins');
  }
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
  if (active && !sessionRef.current) sessionRef.current = new RaidSession(snapshot.state);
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
    const res = session.answer(before.state, { rating: RATING[rating] ?? 'good', mature, ms }, step);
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
            startLevel: session.startLevel,
            fx,
            motion,
            eink,
            answer,
            undo,
            redo,
          }
        : null,
    // `fx` changes with every event, which is also when the session's gauges and loot move.
    [active, session, snapshot.state, fx, motion, eink, answer, undo, redo]
  );
}
