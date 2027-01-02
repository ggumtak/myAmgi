import { timings } from '../../phoneTimings';
import { CustomStudySheet } from '../decks/CustomStudySheet';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as anki from '../../anki';
import { studyRead } from '../../anki/readScheduler';
import { resolveVoice } from '../../audio/voice';
import { checkedStates, currentToday, hideStep, type EditResult } from '../../jlpt/TodayStudy';
import { jlptDeckPatch } from '../../home/jlptLead';
import { todayProgress } from '../../jlpt/studyPlan';
import { leaveToPlan, replaceEntry, START_HASH } from '../../jlpt/startOnce';
import { invalidatePlan } from '../../jlpt/availability';
import * as host from '../../host';
import { computeHomeStreakMetrics } from '../decks/deckListLogic';
import { useStudyRollover } from '../stats/useStudyRollover';
import { addDailyReview, reloadDailyReviews } from './dailyReviews';
import { queueEndReads } from './queueEnd';
import { BOUNCE_PX, ownPress, reviewerActions, type BarPress } from './reviewerActions';
import { useStrokeControls } from './StrokeControls';
import { CardTimer, recallDisplay } from './cardTimer';
import { subscribeToModalChanges } from '../../ui/SheetOrDialog';
import { SETTLE_MS } from '../../ui/useSteadyTaps';
import { useApp } from '../../context/AppContext';
import { CardFrame, type CardFrameHandle } from '../shared/CardFrame';
import { WhiteboardOverlay, type WhiteboardOverlayHandle } from './WhiteboardOverlay';
import { StudyQuickSettingsSheet } from './StudyQuickSettingsSheet';
import {
  ErrorState,
  IconCheck,
  IconClock,
  IconClose,
  IconDeck,
  IconEdit,
  IconEye,
  IconFlag,
  IconKeyboard,
  IconMore,
  IconPause,
  IconPen,
  IconPlus,
  IconRedo,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconSpark,
  IconStar,
  IconTextSize,
  IconTrash,
  IconUndo,
  IconVolume,
  IconVolumeOff,
  IconZap,
  LoadingState,
  SheetOrDialog,
  Switch,
  hasOpenModal,
  getHomeStreak,
  useHomeStreak,
  setHomeStreak,
  useToast,
} from '../../ui';
import {
  resolveAudioRate,
  resolveFontScale,
  resolveInterruptAudio,
  resolveKeepScreenOn,
  resolveLineHeight,
  resolveSpeedFocusAutoReveal,
  resolveSpeedFocusSecs,
  resolveSwipeGrading,
  resolveTapToFlip,
  resolveTwoButtonMode,
} from '../../studyPrefs';
import {
  STUDY_ACTION_GROUPS,
  VOLUME_KEY_TOKENS,
  buildKeyIndex,
  eventToToken,
  flagFromToken,
  resolveBindings,
  resolveVolumeKeysEnabled,
  studyActionFullLabel,
  tokenLabel,
  type StudyActionId,
} from '../../keybindings';
import {
  getSessionProgress,
  resetSessionProgress,
  type SessionRating,
} from './sessionProgress';
import { isSameStudyCard, withFreshTopCard, withRestoredTopCard } from './shownCard';
import { studyPath, type ReviewerMode } from './studyPath';
import {
  BREAK_MIN_CHOICES,
  FOCUS_MIN_CHOICES,
  POMODORO_BREAK_PREF,
  POMODORO_ENABLED_PREF,
  POMODORO_FOCUS_PREF,
  pomodoroSettings,
  usePomodoro,
} from './pomodoro';
import {
  afterFirstQuestion,
  answerPreload,
  completionTitle,
  escapeHtml,
  findDeckTotalCards,
  findNextDueDeck,
  formatAvgSecsKo,
  formatCountdownKo,
  formatEstimatedRemainingKo,
  stripSoundTags,
  studyErrorText,
  concatTemplateNodes,
  HAS_AV_TAG,
  replacePlayTags,
  studyAudio,
  type NextDueDeck,
} from './studyHelpers';
import './study.css';

import { prunePrepared, ReviewBatch, studyPrefix } from './reviewQueueState';
import { copy } from '../../copy/remaining';
const TodayEnd = React.lazy(() => import('../../jlpt/TodayEnd'));
const ReviewEnd = React.lazy(() => import('../../jlpt/ReviewEnd'));

export interface StudyViewProps {
  deckId: number;
  reviewerMode?: ReviewerMode;
  planned?: boolean;
  today?: boolean;
}

interface PreparedCardData {
  cardDeckId: number;
  cardId: number;
  rawFront: string;
  css: string;
  qHtml: string;
  qAvTags: anki.ExtractAvTagsResponse['avTags'];
  aHtmlTemplate: string;
  aAvTags: anki.ExtractAvTagsResponse['avTags'];
  intervals: string[];
  note: anki.Note;
  fields: anki.Notetype['fields'];
  deckConfig: anki.DeckConfig['config'] | null;
}

// Help sheet: a row's keys wrap at the right instead of widening the sheet.
const HELP_KEYS_STYLE: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'flex-end',
  gap: 4,
  minWidth: 0,
};

const FLAG_OPTIONS = [
  { flag: 0, label: '깃발 없음', shortcut: 'Ctrl+0' },
  { flag: 1, label: '빨강', shortcut: 'Ctrl+1' },
  { flag: 2, label: '주황', shortcut: 'Ctrl+2' },
  { flag: 3, label: '초록', shortcut: 'Ctrl+3' },
  { flag: 4, label: '파랑', shortcut: 'Ctrl+4' },
  { flag: 5, label: '분홍', shortcut: 'Ctrl+5' },
  { flag: 6, label: '청록', shortcut: 'Ctrl+6' },
  { flag: 7, label: '보라', shortcut: 'Ctrl+7' },
] as const;

// `[[type:Field]]`, `[[type:cloze:Field]]`, `[[type:nc:Field]]` (and both prefixes).
// Group 1 = prefixes ("cloze:", "nc:"), group 2 = field name.
// The answer that was open when the note editor was called up from it, with its recall time.
// Only the way straight back shows it again.
let editedAnswer: { cardId: number; elapsed: number } | null = null;

const DUE_CHOICES = [['0', '오늘'], ['1', '내일'], ['3', '3일 뒤'], ['7', '7일 뒤']] as const;

const TYPEANS_REGEX = /\[\[type:((?:(?:cloze|nc):)*)([^\]]+)\]\]/gi;
const HAS_TYPEANS_TAG = /\[\[type:[^\]]+\]\]/i;
const HAS_TYPEANS_INPUT = /\bid\s*=\s*["']?typeans\b/i;

/** Minimum ms after starting platform TTS during which stopAudio() will still issue platformTtsStop(). */
const TTS_STOP_WINDOW_MS = 30_000;
/** How long a redrawn card may take before the screen says it did not come. */
const REDRAW_TIMEOUT_MS = 8_000;

/** Whether the question side of this card has a type-in-answer box. */
function frontHasTypeAnswer(data: { rawFront: string; qHtml: string }): boolean {
  return HAS_TYPEANS_TAG.test(data.rawFront) || HAS_TYPEANS_INPUT.test(data.qHtml);
}

const needsTypedAnswer = (data: PreparedCardData) =>
  frontHasTypeAnswer(data) || HAS_TYPEANS_TAG.test(data.aHtmlTemplate);

function stripBidiIsolates(str: string): string {
  return str.replace(/[\u2066-\u2069]/g, '').trim();
}

function stripHtmlTags(html: string): string {
  if (!html) return '';
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return (doc.body.textContent ?? '').trim();
  }
  return html.replace(/<[^>]*>/g, '').trim();
}

function replaceFrontTypeInput(html: string): string {
  return html.replace(
    TYPEANS_REGEX,
    '<input id="typeans" type="text" enterkeyhint="done" class="tappable" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="정답을 입력하세요..." />'
  );
}

function formatDurationKo(millis: number): string {
  if (millis > 0 && millis < 1000) return '1초 미만';
  const totalSecs = Math.max(0, Math.floor(millis / 1000));
  if (totalSecs < 60) return `${totalSecs}초`;
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  if (mins < 60) return secs > 0 ? `${mins}분 ${secs}초` : `${mins}분`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours}시간 ${remMins}분` : `${hours}시간`;
}

function ratingToKey(rating: anki.Rating): SessionRating {
  switch (rating) {
    case anki.Rating.AGAIN:
      return 'again';
    case anki.Rating.HARD:
      return 'hard';
    case anki.Rating.EASY:
      return 'easy';
    default:
      return 'good';
  }
}

type LoadMode = 'reset' | 'quiet';

function canUndoInStudy(
  status: { undo?: string | null; lastStep?: number | null } | null | undefined
): boolean {
  return Boolean(status?.undo) && !anki.isSelectDeckUndoStatus(status);
}

const QUEUE_FETCH_LIMIT = 3;

/**
 * Recovers an undone card when it was answered while the backend's study queue was dropped
 * (e.g. after a background sync + `refreshShownCard`). In Anki's Rust backend, answering
 * without an active queue records no queue snapshot on the undo entry, so `undo()` reverts
 * the card in SQLite but leaves the post-answer queue in memory pointing at the next card.
 * Only called when the undo stack is already empty so `resetStudyQueue()` loses no history.
 */
async function recoverUndoneCardInQueue(cardId: number): Promise<{ queued: anki.QueuedCards; undoStatus: anki.UndoStatus | null } | null> {
  let freshCard: anki.Card;
  try {
    freshCard = await anki.getCard(cardId);
  } catch {
    return null;
  }
  // Never resurrect suspended (-1) or buried (-2/-3) cards.
  if (anki.toNumber(freshCard.queue, -1) < 0) return null;

  await anki.resetStudyQueue();
  const [rebuilt, freshUndo] = await Promise.all([
    studyRead('getQueuedCards', () => anki.getQueuedCards(QUEUE_FETCH_LIMIT, false)),
    studyRead('getUndoStatus', anki.undoStatus).catch(() => null),
  ]);
  const rebuiltTopId =
    rebuilt.cards?.[0]?.card?.id !== undefined
      ? anki.toNumber(rebuilt.cards[0].card.id)
      : null;
  if (rebuiltTopId === cardId) {
    return { queued: rebuilt, undoStatus: freshUndo };
  }

  // Random order or a newly due learning card put another card first. Drop the queue again
  // so answering `cardId` is accepted (avoiding "not at top of queue"), and show `cardId`
  // with fresh scheduling states and the rebuilt counts.
  await anki.resetStudyQueue();
  const [states, finalUndo] = await Promise.all([
    anki.getSchedulingStates(cardId),
    studyRead('getUndoStatus', anki.undoStatus).catch(() => null),
  ]);
  return {
    queued: withRestoredTopCard(rebuilt, freshCard, states),
    undoStatus: finalUndo ?? freshUndo,
  };
}

export const StudyView: React.FC<StudyViewProps> = ({ deckId, reviewerMode: initialMode = 'regular', planned = false, today = false }) => {
  const flow = useMemo(() => today ? currentToday() : undefined, [today]);
  const [reviewerMode, setReviewerMode] = useState(initialMode);
  const recordedAudioOnly = reviewerMode !== 'regular';
  const loop = !!flow || initialMode === 'jlpt-review' || planned;
  const {
    info,
    prefs,
    setPref,
    patchPrefsFromLatest,
    resolvedTheme,
    collectionVersion,
    bumpCollection,
    markLocalActivity,
    suppressNextHiddenSync,
    navigate,
    goBack,
    registerBackHandler,
    registerKeyHandler,
    setCardInputFocused,
  } = useApp();
  const { showToast } = useToast();
  const homeStreak = useHomeStreak();

  // Deck-keyed SessionProgress survives Note Edit / Deck Options trips.
  const session = useMemo(() => flow?.progress ?? getSessionProgress(deckId), [deckId, flow]);
  // Same-deck continuation starts loading before React commits the mode change.
  const newCutoff = useRef<number | null>(planned ? session.newCutoff ?? 0 : null);
  const reviewBatch = useRef<ReviewBatch | null>(null);
  const version = useRef(collectionVersion);
  version.current = collectionVersion;
  const newSlots = useCallback(() => loop ? session.remainingNew(version.current) : Infinity, [loop, session]);
  const allowed = useCallback((cards: anki.QueuedCards['cards'], queue?: anki.QueuedCards) => {
    if (flow) return cards;
    const cutoff = newCutoff.current;
    const slots = cutoff !== null && queue ? Math.min(newSlots(), queue.newCount) : newSlots();
    const through = queue && reviewBatch.current?.learningThrough(queue.reviewCount);
    return studyPrefix(cards, slots, deckId, cutoff, through);
  }, [deckId, newSlots, flow]);

  // Latest load request; older in-flight loads must not touch state.
  const loadGenRef = useRef(0);
  // Synchronous mirrors of state that guard against two triggers in one tick
  // (volume key + tap, Space + click).
  const showAnswerRef = useRef(false);
  const revealingRef = useRef(false);
  const answeringRef = useRef(false);
  const currentCardIdRef = useRef<number | null>(null);
  // The card on screen as the queue handed it out; a background refresh compares against it.
  const shownCardRef = useRef<NonNullable<anki.QueuedCard['card']> | null>(null);

  // Per-session RPC caches so answering a card doesn't re-fetch deck metadata & prefs every time.
  const deckObjCacheRef = useRef<{ deckId: number; deck: anki.Deck } | null>(null);
  const ankiPrefsCacheRef = useRef<anki.Preferences | null>(null);

  const cardFrameRef = useRef<CardFrameHandle | null>(null);
  const whiteboardRef = useRef<WhiteboardOverlayHandle | null>(null);
  const cardStageRef = useRef<HTMLDivElement | null>(null);
  const swipeOverlayRef = useRef<HTMLDivElement | null>(null);
  const swipeDxRef = useRef<number>(0);
  const timerBadgeRef = useRef<HTMLSpanElement | null>(null);
  const timerSpanRef = useRef<HTMLSpanElement | null>(null);
  const frameReadyRef = useRef(false);
  const emptyFrameReadyRef = useRef(false);
  const firstPaintRef = useRef<ReturnType<typeof afterFirstQuestion>>(undefined);
  const questionReadyRef = useRef(false);
  // "카드 다시 표시": a new frame for the same showing of the same card (see redrawCard).
  const [frameAttempt, setFrameAttempt] = useState(0);
  const [redraw, setRedraw] = useState<'idle' | 'running' | 'failed'>('idle');
  const redrawRef = useRef(redraw);
  const redrawTimerRef = useRef<number | undefined>(undefined);
  /** Card scripts may not grade: from a redraw until the next card has shown its question. */
  const redrawnRef = useRef(false);
  /** The frame has not shown the question of the card in currentCardIdRef yet. */
  const unseenRef = useRef(false);
  /** The owner pressed the button for the card on screen. */
  const redrawAskedRef = useRef(false);
  const typedBeforeRedrawRef = useRef('');
  /** The card currentCardIdRef names, ahead of React's commit of `prepared`. */
  const shownPreparedRef = useRef<PreparedCardData | null>(null);
  const endRedraw = useCallback((next: 'idle' | 'failed' = 'idle') => {
    window.clearTimeout(redrawTimerRef.current);
    redrawTimerRef.current = undefined;
    redrawRef.current = next;
    setRedraw(next);
  }, []);
  /** Replaces only the frame. Its ready handler sends the side on screen again. */
  const replaceFrame = useCallback(() => {
    timings.cardCancelled();
    redrawnRef.current = true;
    frameReadyRef.current = false;
    endRedraw();
    redrawRef.current = 'running';
    setRedraw('running');
    setFrameAttempt(n => n + 1);
    redrawTimerRef.current = window.setTimeout(() => endRedraw('failed'), REDRAW_TIMEOUT_MS);
  }, [endRedraw]);
  useEffect(() => () => window.clearTimeout(redrawTimerRef.current), []);
  const lastAnswerPayloadRef = useRef<{
    cardId: number;
    html: string;
    css: string;
    bodyClass: string;
  } | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioAbortRef = useRef<{ aborted: boolean }>({ aborted: false });
  const ttsActiveRef = useRef(false);
  const ttsLastStartedAtRef = useRef(0);

  // Visibility-aware active card timer (paused while hidden or on Pomodoro break)
  const [timer] = useState(() => new CardTimer());
  const speedFocusFiredRef = useRef<boolean>(false);

  // The first question of a round draws before the following cards are read.
  const hadActiveCardRef = useRef(false);

  const deckConfigCacheRef = useRef<Map<number, Promise<anki.DeckConfig['config'] | null>>>(
    new Map()
  );
  const notetypeCacheRef = useRef<Map<string, Promise<anki.Notetype | null>>>(new Map());
  const preparedCacheRef = useRef<
    Map<
      number,
      { hidePlayBtns: boolean; states: string; result: Promise<PreparedCardData> }
    >
  >(new Map());

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deckName, setDeckName] = useState<string>('학습');
  const [ankiPrefs, setAnkiPrefs] = useState<anki.Preferences | null>(null);
  const [queued, setQueued] = useState<anki.QueuedCards | null>(null);
  const [prepared, setPrepared] = useState<PreparedCardData | null>(null);
  const [showAnswer, setShowAnswer] = useState(false);
  const [answering, setAnswering] = useState(false);
  const actions = useMemo(() => reviewerActions(!!flow, loading, answeringRef, setAnswering), [flow, loading]);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [progress, setProgress] = useState(() => session.snapshot());
  const [sessionStats, setSessionStats] = useState(() => session.stats());
  const [whiteboardOpen, setWhiteboardOpen] = useState(false);
  const [quickSettingsOpen, setQuickSettingsOpen] = useState(false);
  const [pomodoroSheetOpen, setPomodoroSheetOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [activeFlag, setActiveFlag] = useState(0);
  const [isMarked, setIsMarked] = useState(false);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [speedFocusTriggered, setSpeedFocusTriggered] = useState(false);
  const [canScrollDown, setCanScrollDown] = useState(false);
  const [swipeState, setSwipeState] = useState<{
    dir: 'left' | 'right' | null;
    ready: boolean;
  }>({ dir: null, ready: false });

  // Congrats state (when queue is empty)
  const [congratsData, setCongratsData] = useState<anki.CongratsInfoResponse | null>(null);
  const [todayStats, setTodayStats] = useState<{
    answerCount: number;
    answerMillis: number;
  }>({ answerCount: 0, answerMillis: 0 });
  const [deckTotalCards, setDeckTotalCards] = useState<number | null>(null);
  const [nextDueDeck, setNextDueDeck] = useState<NextDueDeck | null>(null);
  const [nextLearnTargetMs, setNextLearnTargetMs] = useState<number | null>(null);
  const [waitSecsLeft, setWaitSecsLeft] = useState<number>(0);

  // Sub-modals / pickers
  const [flagPickerOpen, setFlagPickerOpen] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [forgetOpen, setForgetOpen] = useState(false);
  const [forgetRestorePos, setForgetRestorePos] = useState(true);
  const [forgetResetCounts, setForgetResetCounts] = useState(false);
  const [dueDialogOpen, setDueDialogOpen] = useState(false);
  const [dueDaysInput, setDueDaysInput] = useState('0');
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteCardCount, setDeleteCardCount] = useState(1);
  const [cardInfoId, setCardInfoId] = useState<number | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [busyModal, setBusyModal] = useState(false);

  const isEink = resolvedTheme === 'eink';
  const isEinkRef = useRef(isEink);
  isEinkRef.current = isEink;

  const syncSessionState = useCallback(() => {
    setProgress(session.snapshot());
    setSessionStats(session.stats());
  }, [session]);

  useEffect(() => {
    syncSessionState();
  }, [syncSessionState]);


  const setShowAnswerSync = useCallback((value: boolean) => {
    showAnswerRef.current = value;
    setShowAnswer(value);
  }, []);

  // The last press on the answer bar, when a finger last left it, and when an answer last opened by itself.
  const barPressRef = useRef<BarPress | null>(null);
  const barLiftRef = useRef({ at: -Infinity, x: 0, y: 0 });
  const autoShownAtRef = useRef(-Infinity);

  // Keep clock updates local to the badge so they don't re-render the reviewer.
  const updateTimerDisplay = useCallback((ms: number) => {
    const badge = timerBadgeRef.current;
    const el = timerSpanRef.current;
    if (!badge || !el) return;
    const { text, overThreshold } = recallDisplay(ms);
    if (el.textContent !== text) el.textContent = text;
    badge.toggleAttribute('data-four-seconds', overThreshold);
    badge.setAttribute(
      'aria-label',
      `생각한 시간 ${text}${overThreshold ? ', 4초 이상' : ''}${timer.frozen ? ', 멈춤' : ''}`
    );
  }, [timer]);

  const applySwipeDx = useCallback((dx: number) => {
    swipeDxRef.current = dx;
    const clamped = Math.max(-120, Math.min(120, dx));
    const stage = cardStageRef.current;
    if (stage) {
      if (!isEinkRef.current && dx !== 0) {
        stage.style.transform = `translateX(${(clamped * 0.42).toFixed(1)}px) rotate(${(
          (clamped / 120) *
          3.2
        ).toFixed(2)}deg)`;
        stage.style.transition = 'none';
      } else {
        stage.style.transform = '';
        stage.style.transition = '';
      }
    }
    const overlay = swipeOverlayRef.current;
    if (overlay) {
      overlay.style.opacity = String(Math.min(1, Math.max(0.25, Math.abs(dx) / 68)));
    }
    const active = !isEinkRef.current && Math.abs(clamped) >= 16;
    const nextDir: 'left' | 'right' | null = active ? (clamped < 0 ? 'left' : 'right') : null;
    const nextReady = !isEinkRef.current && Math.abs(dx) >= 68;
    setSwipeState((prev) =>
      prev.dir === nextDir && prev.ready === nextReady
        ? prev
        : { dir: nextDir, ready: nextReady }
    );
  }, []);

  const resetSwipeVisual = useCallback(() => {
    applySwipeDx(0);
  }, [applySwipeDx]);

  const resetCardTimer = useCallback(() => {
    timer.reset();
    speedFocusFiredRef.current = false;
    updateTimerDisplay(0);
    setSpeedFocusTriggered(false);
  }, [timer, updateTimerDisplay]);

  // Unified preference resolvers from studyPrefs.ts
  const twoButtonMode = resolveTwoButtonMode(prefs);
  const tapToFlip = useMemo(() => resolveTapToFlip(prefs), [prefs]);
  const swipeEnabled = resolveSwipeGrading(prefs);
  const keepScreenOn = resolveKeepScreenOn(prefs);
  const speedFocusSecs = useMemo(() => resolveSpeedFocusSecs(prefs), [prefs]);
  const speedFocusAutoReveal = useMemo(() => resolveSpeedFocusAutoReveal(prefs), [prefs]);
  const audioRate = useMemo(() => resolveAudioRate(prefs), [prefs]);
  const fontScale = useMemo(() => resolveFontScale(prefs), [prefs]);
  const lineHeight = useMemo(() => resolveLineHeight(prefs), [prefs]);
  const interruptAudio = useMemo(
    () => resolveInterruptAudio(ankiPrefs?.reviewing),
    [ankiPrefs?.reviewing]
  );

  const leftHandedMode = prefs['study.leftHanded'] === true;
  const volumeKeysEnabled = resolveVolumeKeysEnabled(prefs);

  const autoPlayAudio = prefs['study.autoPlayAudio'] !== false;
  const hanjaEnabled = prefs['study.hanjaTap'] !== false;
  const whiteboardPenOnly = prefs['study.whiteboardPenOnly'] === true;
  const whiteboardGrid = prefs['study.whiteboardGrid'] === true;

  const audioRateRef = useRef(audioRate);
  audioRateRef.current = audioRate;

  useEffect(() => {
    if (audioElRef.current) {
      try {
        audioElRef.current.playbackRate = audioRate;
      } catch {
        // Ignore playbackRate errors on unsupported media
      }
    }
  }, [audioRate]);

  const stopAudio = useCallback(() => {
    audioAbortRef.current.aborted = true;
    if (audioElRef.current) {
      try {
        audioElRef.current.pause();
        audioElRef.current.src = '';
      } catch {
        // Ignore audio stop errors
      }
      audioElRef.current = null;
    }
    if (
      ttsActiveRef.current ||
      (ttsLastStartedAtRef.current > 0 &&
        Date.now() - ttsLastStartedAtRef.current < TTS_STOP_WINDOW_MS)
    ) {
      ttsActiveRef.current = false;
      ttsLastStartedAtRef.current = 0;
      void host.host.platformTtsStop().catch(() => undefined);
    }
    setIsAudioPlaying(false);
  }, []);

  const playAvTagList = useCallback(
    async (tags: anki.ExtractAvTagsResponse['avTags']) => {
      stopAudio();
      if (!tags || tags.length === 0) return;

      const token = { aborted: false };
      audioAbortRef.current = token;
      setIsAudioPlaying(true);

      try {
        for (const tag of tags) {
          if (token.aborted) break;
          if (tag.soundOrVideo) {
            const url = recordedAudioOnly
              ? resolveVoice(tag.soundOrVideo, 'avTag')?.url
              : `/media/${encodeURIComponent(tag.soundOrVideo)}`;
            if (!url) continue;
            await new Promise<void>((resolve) => {
              const audio = new Audio(url);
              audio.playbackRate = audioRateRef.current;
              audioElRef.current = audio;
              const done = () => {
                audio.onended = null;
                audio.onerror = null;
                resolve();
              };
              audio.onended = done;
              audio.onerror = done;
              void audio.play().catch(done);
            });
          } else if (tag.tts && !recordedAudioOnly) {
            ttsActiveRef.current = true;
            ttsLastStartedAtRef.current = Date.now();
            const baseSpeed = tag.tts.speed && tag.tts.speed > 0 ? tag.tts.speed : 1;
            const effectiveRate = Math.round(baseSpeed * audioRateRef.current * 100) / 100;
            try {
              await host.host.platformTts({
                text: tag.tts.fieldText ?? '',
                lang: tag.tts.lang ?? undefined,
                rate: effectiveRate,
              });
            } catch {
              // Ignore unsupported/failed TTS
            }
            // Note: do NOT clear ttsActiveRef here — platformTts returns as soon as the host
            // queues speech, while TTS is still speaking; stopAudio() clears and stops it.
          }
        }
      } finally {
        if (!token.aborted) {
          setIsAudioPlaying(false);
        }
      }
    },
    [stopAudio, recordedAudioOnly]
  );

  const getDeckConfigCached = useCallback(
    async (targetDeckId: number): Promise<anki.DeckConfig['config'] | null> => {
      const cached = deckConfigCacheRef.current.get(targetDeckId);
      if (cached) return cached;
      const request = anki
        .getDeckConfigsForUpdate(targetDeckId)
        .then((res) => {
          const cfgId = anki.toNumber(res.currentDeck?.configId);
          return (
            res.allConfig?.find((c) => anki.toNumber(c.config?.id) === cfgId)?.config?.config ??
            res.defaults?.config ??
            null
          );
        })
        .catch(() => {
          if (deckConfigCacheRef.current.get(targetDeckId) === request) {
            deckConfigCacheRef.current.delete(targetDeckId);
          }
          return null;
        });
      deckConfigCacheRef.current.set(targetDeckId, request);
      return request;
    },
    []
  );

  const getNotetypeCached = useCallback(
    async (notetypeId: Parameters<typeof anki.toNumber>[0]): Promise<anki.Notetype | null> => {
      const nid = anki.notetypeKey(notetypeId);
      if (!nid) return null;
      const cached = notetypeCacheRef.current.get(nid);
      if (cached) return cached;
      const request = anki.getNotetype(anki.notetypeLong(nid)).catch(() => {
        if (notetypeCacheRef.current.get(nid) === request) {
          notetypeCacheRef.current.delete(nid);
        }
        return null;
      });
      notetypeCacheRef.current.set(nid, request);
      return request;
    },
    []
  );

  const prepareQueuedCard = useCallback(
    async (
      qCard: NonNullable<anki.QueuedCards['cards']>[number],
      hidePlayBtns: boolean
    ): Promise<PreparedCardData> => {
      const cid = anki.toNumber(qCard.card?.id);
      const cached = preparedCacheRef.current.get(cid);
      const states = JSON.stringify(qCard.states ?? null);
      if (cached && cached.hidePlayBtns === hidePlayBtns) {
        if (cached.states === states) return cached.result;
        // Static rendered card fields (html/css/avTags/note/fields/deckConfig) are unchanged.
        // The card was answered, or the engine's load balancer moved its intervals after an
        // answer to another card. The buttons must name the interval that will be stored.
        const refreshed = Promise.all([
          cached.result,
          qCard.states
            ? anki.describeNextStates(qCard.states).catch(() => [])
            : Promise.resolve([]),
        ]).then(([base, intervalsRaw]) => ({
          ...base,
          intervals: intervalsRaw.map(stripBidiIsolates),
        }));
        preparedCacheRef.current.set(cid, {
          hidePlayBtns,
          states,
          result: refreshed,
        });
        try {
          return await refreshed;
        } catch (err) {
          if (preparedCacheRef.current.get(cid)?.result === refreshed) {
            preparedCacheRef.current.delete(cid);
          }
          throw err;
        }
      }

      const prepare = async (): Promise<PreparedCardData> => {
        const noteId = anki.toNumber(qCard.card?.noteId);
        // A filtered deck has no config. Keep the card's original timer and audio settings.
        const cardDeckId = anki.toNumber(qCard.card?.originalDeckId) || anki.toNumber(qCard.card?.deckId) || deckId;

        const rendering = anki.renderExistingCard(cid, false, false).then(rendered => ({
          rawFront: concatTemplateNodes(rendered.questionNodes),
          rawBack: concatTemplateNodes(rendered.answerNodes),
          css: rendered.css ?? '',
        }));
        const readingNote = anki.getNote(noteId);
        const extract = (text: string, front: boolean) => HAS_AV_TAG.test(text)
          ? anki.extractAvTags(text, front)
          : { text, avTags: [] as anki.ExtractAvTagsResponse['avTags'] };
        const [{ rawFront, css }, note, deckConfig, intervalsRaw, [question, answer], notetype] = await Promise.all([
          rendering, readingNote,
          getDeckConfigCached(cardDeckId),
          qCard.states
            ? anki.describeNextStates(qCard.states).catch(() => [])
            : Promise.resolve([]),
          rendering.then(({ rawFront, rawBack }) => Promise.all([extract(rawFront, true), extract(rawBack, false)])),
          Promise.all([rendering, readingNote]).then(([{ rawBack }, note]) =>
            HAS_TYPEANS_TAG.test(rawBack) ? getNotetypeCached(note.notetypeId) : null),
        ]);

        const qAv = studyAudio(question, recordedAudioOnly);
        const aAv = studyAudio(answer, recordedAudioOnly);
        const qHtml = replaceFrontTypeInput(
          replacePlayTags(qAv.text ?? '', hidePlayBtns)
        );
        const aHtmlTemplate = replacePlayTags(aAv.text ?? '', hidePlayBtns);
        const intervals = intervalsRaw.map(stripBidiIsolates);

        return {
          cardId: cid,
          cardDeckId,
          rawFront,
          css,
          qHtml,
          qAvTags: qAv.avTags ?? [],
          aHtmlTemplate,
          aAvTags: aAv.avTags ?? [],
          intervals,
          note,
          fields: notetype?.fields ?? [],
          deckConfig,
        };
      };
      const result = prepare();
      preparedCacheRef.current.set(cid, { hidePlayBtns, states, result });
      try {
        return await result;
      } catch (err) {
        if (preparedCacheRef.current.get(cid)?.result === result) {
          preparedCacheRef.current.delete(cid);
        }
        throw err;
      }
    },
    [deckId, getDeckConfigCached, getNotetypeCached, recordedAudioOnly]
  );

  const { inspectStrokes, controls } = useStrokeControls(prepared?.cardDeckId ?? deckId);

  const sendFrontToFrame = useCallback(
    (data: PreparedCardData) => {
      const inspect = inspectStrokes(data.qHtml);
      const typed = typedBeforeRedrawRef.current;
      const shown = firstPaintRef.current?.shown;
      questionReadyRef.current = false;
      lastAnswerPayloadRef.current = null;
      cardFrameRef.current?.render({
        side: 'question',
        bodyClass: 'card amgi-study-question',
        html: data.qHtml,
        preloadAnswerHtml: answerPreload(data.aHtmlTemplate, info),
        css: data.css,
        theme: resolvedTheme,
        fontScale,
        lineHeight,
        tapToFlip,
        hanjaEnabled,
        swipeEnabled: false,
        bottomInset: data.qAvTags.length > 0 ? 64 : 0,
      }, typed || shown ? qa => {
        shown?.();
        inspect?.(qa);
        if (!typed) return;
        typedBeforeRedrawRef.current = '';
        const box = qa.querySelector<HTMLInputElement>('#typeans');
        if (box && !box.value) box.value = typed;
      } : inspect);
    },
    [inspectStrokes, info, resolvedTheme, fontScale, lineHeight, tapToFlip, hanjaEnabled]
  );

  const sendAnswerToFrame = useCallback(
    (
      payload: { cardId: number; html: string; css: string; bodyClass?: string },
      aAvTagCount: number
    ) => {
      const bodyClass = payload.bodyClass ?? 'card';
      lastAnswerPayloadRef.current = {
        cardId: payload.cardId,
        html: payload.html,
        css: payload.css,
        bodyClass,
      };
      cardFrameRef.current?.render({
        side: 'answer',
        bodyClass,
        html: payload.html,
        css: payload.css,
        theme: resolvedTheme,
        fontScale,
        lineHeight,
        tapToFlip: false,
        hanjaEnabled,
        swipeEnabled: swipeEnabled && !isEink && !whiteboardOpen,
        bottomInset: aAvTagCount > 0 ? 64 : 0,
      }, inspectStrokes(payload.html));
    },
    [inspectStrokes, resolvedTheme, fontScale, lineHeight, hanjaEnabled, swipeEnabled, isEink, whiteboardOpen]
  );

  /**
   * A background refresh while a card is on screen: a sync finished while the Hanja lookup
   * card or another app covered this one, or an official page was saved. The card under
   * study is only given up when it was itself rescheduled, buried, suspended, moved or
   * deleted elsewhere (returns false); otherwise it stays as it is, with fresh scheduling
   * states for its answer buttons (returns true).
   *
   * The study queue is deliberately not asked. A sync makes the backend rebuild it, and the
   * new queue's top card is rarely the one on screen (new/review mixing restarts, learning
   * cards have come due), so following it swapped the card under the owner every time a
   * lookup was closed. A card that is not the rebuilt queue's top can also no longer be
   * answered ("not at top of queue"), while one shown before the rebuild still can.
   */
  const refreshShownCard = useCallback(
    async (cardId: number, isStale: () => boolean): Promise<boolean> => {
      const shown = shownCardRef.current;
      if (!shown) return false;
      let fresh: anki.Card;
      try {
        fresh = await anki.getCard(cardId);
      } catch (err) {
        // The backend answered that the card is gone: give it up. Anything else (the host
        // did not answer) says nothing about the card, so it stays.
        return !(err instanceof anki.AnkiError);
      }
      if (isStale()) return true;
      if (!isSameStudyCard(shown, fresh)) return false;

      const [states, undoRes] = await Promise.all([
        anki.getSchedulingStates(cardId).catch(() => null),
        studyRead('getUndoStatus', anki.undoStatus).catch(() => null),
      ]);
      const labels = states ? await anki.describeNextStates(states).catch(() => null) : null;
      if (isStale() || currentCardIdRef.current !== cardId) return true;

      shownCardRef.current = fresh;
      setQueued((prev) => (prev ? withFreshTopCard(prev, cardId, fresh, states) : prev));
      if (states && labels) {
        const intervals = labels.map(stripBidiIsolates);
        setPrepared((prev) => (prev && prev.cardId === cardId ? { ...prev, intervals } : prev));
      }
      setActiveFlag((fresh.flags ?? 0) & 0b111);
      if (undoRes) {
        setCanUndo(flow ? flow.canUndo(undoRes) : canUndoInStudy(undoRes));
        setCanRedo(flow ? flow.canRedo(undoRes) : Boolean(undoRes.redo));
      }
      return true;
    },
    [flow]
  );

  /**
   * Loads the queue and shows its top card.
   * - `reset`: after an action that changes scheduling (answer, undo, bury, …) or on entry;
   *   the top card is always shown from its question side.
   * - `quiet`: a background refresh (collection changed elsewhere). A card that is on screen
   *   and unchanged stays, with its side, rendered frame and typed text (`refreshShownCard`);
   *   the queue is only read when there is no such card.
   * Only the most recent call may update state.
   */
  const loadQueueAndActiveCard = useCallback(
    async (
      preserveCurrentCache = false,
      mode: LoadMode = 'reset',
      knownUndoStatus?: Awaited<ReturnType<typeof anki.undoStatus>> | null,
      opts?: {
        forceMetaRefresh?: boolean;
        entering?: boolean;
        afterTap?: boolean;
        expandGoal?: boolean;
        /** The caller announces the change to new cards together with its own message. */
        holdNotice?: boolean;
        expectedTopCardId?: number;
        prefetchedQueued?: anki.QueuedCards;
      }
    ): Promise<'stopped' | void> => {
      if (flow && mode === 'quiet') {
        // Observe the current load without cancelling it or overwriting a
        // subsequent grade, history navigation or newer sync.
        const gen = loadGenRef.current;
        const revision = version.current;
        setCanUndo(false);
        setCanRedo(false);
        const available = await flow.quietRefresh(revision);
        if (gen === loadGenRef.current && revision === version.current) {
          setCanUndo(available.undo);
          setCanRedo(available.redo);
        }
        return;
      }
      if (!opts?.entering && !opts?.afterTap) timings.cardCancelled();
      flow?.prepareRefresh(version.current);
      const gen = ++loadGenRef.current;
      const isStale = () => gen !== loadGenRef.current;
      if (!preserveCurrentCache) {
        preparedCacheRef.current.clear();
      }
      try {
        const shownId = currentCardIdRef.current;
        if (mode === 'quiet' && shownId !== null && newCutoff.current === null &&
            !(loop && shownCardRef.current?.queue === 0)) {
          const kept = await refreshShownCard(shownId, isStale);
          if (kept || isStale()) return;
        }

        const preferences = () => studyRead('getPreferences', anki.getPreferences).catch(() => null);
        const earlyPrefs = flow && opts?.entering ? preferences() : undefined;
        const dailyQueue = flow && await flow.next(opts?.prefetchedQueued, isStale);
        if (isStale()) return;
        // A quiet sync can clear the caches while Today is awaiting its queue.
        const useCachedMeta =
          preserveCurrentCache &&
          !opts?.forceMetaRefresh &&
          deckObjCacheRef.current?.deckId === deckId &&
          ankiPrefsCacheRef.current !== null;

        let deckObj: anki.Deck;
        let prefsRes: anki.Preferences | null;
        if (useCachedMeta) {
          deckObj = deckObjCacheRef.current!.deck;
          prefsRes = ankiPrefsCacheRef.current;
        } else {
          const [fetchedDeck, fetchedPrefs] = await Promise.all([
            flow ? flow.deck ?? studyRead('getCurrentDeck', anki.getCurrentDeck) :
            newCutoff.current !== null && !opts?.entering ? studyRead('getCurrentDeck', anki.getCurrentDeck) : anki.getStudyDeck(deckId),
            earlyPrefs ?? preferences(),
          ]);
          if (isStale()) return;
          if (newCutoff.current !== null && anki.toNumber(fetchedDeck.id) !== deckId) throw Error(copy['loop.unknown']);
          deckObj = fetchedDeck;
          prefsRes = fetchedPrefs;
          deckObjCacheRef.current = { deckId, deck: deckObj };
          if (prefsRes) {
            ankiPrefsCacheRef.current = prefsRes;
          }
        }

        const [initialQRes, initialUndoRes] = await Promise.all([
          dailyQueue ?? (opts?.prefetchedQueued
            ? Promise.resolve(opts.prefetchedQueued)
            : studyRead('getQueuedCards', () => anki.getQueuedCards(QUEUE_FETCH_LIMIT, false))),
          flow?.selectionStatus ?? (knownUndoStatus === undefined
            ? studyRead('getUndoStatus', anki.undoStatus).catch(() => null) : knownUndoStatus),
        ]);
        if (isStale()) return;

        timings.card('queue');
        let qRes = initialQRes;
        let undoRes = initialUndoRes;
        const expectedId = opts?.expectedTopCardId;
        const topId =
          qRes.cards?.[0]?.card?.id !== undefined ? anki.toNumber(qRes.cards[0].card.id) : null;
        // The fallback drops history and can promote a card over the engine
        // head. In a JLPT loop always use the actual post-undo queue.
        if (!loop && expectedId !== undefined && topId !== expectedId && !undoRes?.undo) {
          const recovered = await recoverUndoneCardInQueue(expectedId).catch(
            () => null
          );
          if (isStale()) return;
          if (recovered) {
            qRes = recovered.queued;
            undoRes = recovered.undoStatus ?? undoRes;
          }
        }

        const shortTitle = deckObj.name?.split('::').pop() || deckObj.name || '학습';
        const applyCommon = () => {
          setError(null);
          setDeckName(flow ? flow.title : shortTitle);
          if (flow?.notice && !opts?.holdNotice) {
            showToast(copy['jlpt.session.transition'], 'info');
            flow.notice = false;
          }
          setAnkiPrefs(prefsRes);
          setQueued(qRes);
          flow?.observeStatus(undoRes);
          setCanUndo(flow ? flow.canUndo(undoRes) : canUndoInStudy(undoRes));
          setCanRedo(flow ? flow.canRedo(undoRes) : Boolean(undoRes?.redo));
        };

        const cards = allowed(qRes.cards ?? [], qRes);
        const liveIds = new Set(cards.map(c => anki.toNumber(c.card?.id)));
        prunePrepared(preparedCacheRef.current, liveIds);
        // Leave Anki's head in place at the cap or a future learning step.
        const stopAtHead = () => {
          timings.cardCancelled();
          applyCommon();
          currentCardIdRef.current = null;
          shownCardRef.current = null;
          setPrepared(null);
          setShowAnswerSync(false);
          setLoading(false);
          return 'stopped' as const;
        };
        if (!cards.length && qRes.cards?.length) return stopAtHead();
        const queueRemaining =
          Math.min(newSlots(), qRes.newCount ?? 0) + (qRes.learningCount ?? 0) + (qRes.reviewCount ?? 0);
        if (opts?.expandGoal) {
          session.updateGoal(queueRemaining);
        } else {
          session.start(queueRemaining);
        }
        syncSessionState();

        if (cards.length === 0) {
          timings.cardCancelled();
          const { cg, full } = await queueEndReads(loop, deckObj.name);
          if (isStale()) return;
          if (flow && !flow.expired() && flow.version !== version.current) {
            return loadQueueAndActiveCard(false, 'reset');
          }
          applyCommon();
          hadActiveCardRef.current = false;
          currentCardIdRef.current = null;
          shownCardRef.current = null;
          lastAnswerPayloadRef.current = null;
          revealingRef.current = false;
          setPrepared(null);
          setShowAnswerSync(false);
          resetSwipeVisual();
          setCanScrollDown(false);
          setActiveFlag(0);
          setIsMarked(false);
          setCongratsData(cg);
          // ReviewEnd (JLPT continuation) shows none of these, so it skips their reads.
          if (full) {
            const { g, allDecks, tree } = full;
            // The end screen may be reached without ever visiting Home, or after a sync/undo.
            setHomeStreak(allDecks
              ? computeHomeStreakMetrics(allDecks.reviews?.count, allDecks.rolloverHour, allDecks.today?.answerCount ?? 0)
              : null
            );
            setDeckTotalCards(findDeckTotalCards(tree, deckId));
            setNextDueDeck(reviewerMode === 'regular' ? findNextDueDeck(tree, deckId) : null);
            setTodayStats({
              answerCount: g?.today?.answerCount ?? 0,
              answerMillis: g?.today?.answerMillis ?? 0,
            });
          }
          const secsWait = loop ? 0 : anki.nextLearnSeconds(cg);
          if (secsWait > 0) {
            setNextLearnTargetMs(Date.now() + secsWait * 1000);
            setWaitSecsLeft(secsWait);
          } else {
            setNextLearnTargetMs(null);
            setWaitSecsLeft(0);
          }
          setLoading(false);
          return 'stopped' as const;
        }

        const hidePlayBtns = Boolean(prefsRes?.reviewing?.hideAudioPlayButtons);
        const firstCard = cards[0];
        const firstId = anki.toNumber(firstCard.card?.id);

        if (mode === 'quiet' && currentCardIdRef.current === firstId) {
          // Same card still on top: keep side, frame, typed text and timer.
          applyCommon();
          shownCardRef.current = firstCard.card ?? null;
          setActiveFlag((firstCard.card?.flags ?? 0) & 0b111);
          setLoading(false);
          for (let i = 1; i < cards.length; i++) {
            void prepareQueuedCard(cards[i], hidePlayBtns).catch(() => undefined);
          }
          return;
        }

        const firstPrepared = await prepareQueuedCard(firstCard, hidePlayBtns);
        if (isStale()) return;
        if (flow?.expired() || !allowed(cards).length) return stopAtHead();

        timings.card('data');
        applyCommon();
        const firstQuestion = !hadActiveCardRef.current;
        hadActiveCardRef.current = true;
        currentCardIdRef.current = firstId;
        shownPreparedRef.current = firstPrepared;
        unseenRef.current = true;
        redrawAskedRef.current = false;
        questionReadyRef.current = false;
        typedBeforeRedrawRef.current = '';
        // A redraw still running goes on and brings this card. After one that failed the
        // frame is dead, so this card needs another. The hold on scripts ends when this
        // card's question is up: its back alone must not decide a grade.
        if (redrawRef.current === 'failed') replaceFrame();
        shownCardRef.current = firstCard.card ?? null;
        lastAnswerPayloadRef.current = null;
        revealingRef.current = false;
        setPrepared(firstPrepared);
        setShowAnswerSync(false);
        resetSwipeVisual();
        setCanScrollDown(false);
        setNextLearnTargetMs(null);
        setWaitSecsLeft(0);
        setActiveFlag((firstCard.card?.flags ?? 0) & 0b111);
        setIsMarked((firstPrepared.note.tags ?? []).includes('marked'));
        resetCardTimer();
        setLoading(false);

        const prepareFollowing = () => {
          const prefetch = allowed(cards);
          for (let i = 1; i < prefetch.length; i++) {
            void prepareQueuedCard(prefetch[i], hidePlayBtns).catch(() => undefined);
          }
        };
        if (firstQuestion) {
          firstPaintRef.current?.cancel();
          firstPaintRef.current = afterFirstQuestion(() => {
            firstPaintRef.current = undefined;
            if (isStale() || currentCardIdRef.current !== firstId) return;
            prepareFollowing();
            if (!getHomeStreak()) void reloadDailyReviews();
          });
        }

        // Send question immediately if iframe ready
        if (frameReadyRef.current) {
          sendFrontToFrame(firstPrepared);
        }

        // Auto-play front audio if allowed
        const deckDisableAutoplay = Boolean(firstPrepared.deckConfig?.disableAutoplay);
        if (editedAnswer?.cardId !== firstId) editedAnswer = null;
        if (!editedAnswer && autoPlayAudio && !deckDisableAutoplay && firstPrepared.qAvTags.length > 0) {
          void playAvTagList(firstPrepared.qAvTags);
        }

        if (!firstQuestion) prepareFollowing();
      } catch (err) {
        if (isStale()) return;
        timings.cardCancelled(true);
        const message =
          studyErrorText(err, copy['study.loadFailed']);
        if (mode === 'quiet' && currentCardIdRef.current !== null) {
          // Keep the card on screen; a background refresh failing is not fatal.
          showToast(message, 'error');
          return;
        }
        console.error(err);
        setError(message);
        setLoading(false);
      }
    },
    [
      deckId,
      loop,
      flow,
      allowed,
      newSlots,
      reviewerMode,
      session,
      syncSessionState,
      prepareQueuedCard,
      refreshShownCard,
      sendFrontToFrame,
      autoPlayAudio,
      playAvTagList,
      setShowAnswerSync,
      resetSwipeVisual,
      resetCardTimer,
      showToast,
    ]
  );

  // Entry / deck change: full load with the loading screen. A later collection change
  // (sync finished, an official page saved) refreshes quietly: the card on screen stays.
  useLayoutEffect(() => { timings.mounted(); }, []);
  const loadedDeckIdRef = useRef<number | null>(null);
  const loadedVersionRef = useRef(collectionVersion);
  useEffect(() => {
    if (today && !flow) {
      replaceEntry(START_HASH);
      return;
    }
    if (loadedDeckIdRef.current !== deckId) {
      deckConfigCacheRef.current.clear();
      notetypeCacheRef.current.clear();
      deckObjCacheRef.current = null;
      ankiPrefsCacheRef.current = null;
      loadedVersionRef.current = collectionVersion;
      loadedDeckIdRef.current = deckId;
      hadActiveCardRef.current = false;
      const snap = session.snapshot();
      reviewBatch.current = loop && !flow && !planned ? new ReviewBatch() : null;
      if (!planned && !flow) session.stopNew();
      if (!planned && !flow && snap.goal > 0 && snap.passed >= snap.goal) {
        session.reset();
        syncSessionState();
      }
      stopAudio();
      currentCardIdRef.current = null;
      lastAnswerPayloadRef.current = null;
      setLoading(true);
      // The streak reads a year of history. The first card must not wait behind it.
      void loadQueueAndActiveCard(false, 'reset', undefined, { forceMetaRefresh: true, entering: true })
        .finally(() => {
          if (loadedDeckIdRef.current === deckId && !firstPaintRef.current && !getHomeStreak()) void reloadDailyReviews();
        });
    } else if (loadedVersionRef.current !== collectionVersion && !answeringRef.current) {
      if (loop && !flow) {
        session.stopNew();
        if (newCutoff.current !== null || shownCardRef.current?.queue === 0) stopAudio();
      }
      void reloadDailyReviews();
      // A sync during undo must refresh the restored card after the reset has finished.
      loadedVersionRef.current = collectionVersion;
      deckConfigCacheRef.current.clear();
      notetypeCacheRef.current.clear();
      deckObjCacheRef.current = null;
      ankiPrefsCacheRef.current = null;
      void loadQueueAndActiveCard(false, 'quiet', undefined, { forceMetaRefresh: true });
    }
  }, [deckId, collectionVersion, answering]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => {
      // Invalidate in-flight loads and release shell state on leave.
      loadGenRef.current++;
      loadedDeckIdRef.current = null;
      firstPaintRef.current?.cancel();
      firstPaintRef.current = undefined;
      stopAudio();
      setCardInputFocused(false);
    };
  }, [stopAudio, setCardInputFocused]);

  // The type-answer box lives in the card iframe; the frame reports its focus. Clear the
  // flag whenever no card frame is on screen.
  const activeCard = queued && (!loop || prepared) ? allowed(queued.cards)[0] ?? null : null;
  const waitingAtNew = !activeCard && queued?.cards?.[0]?.queue === 0;
  const frameVisible = !loading && !error && prepared !== null && !!activeCard;
  useEffect(() => {
    if (!frameVisible) {
      frameReadyRef.current = false;
      endRedraw();
      setCardInputFocused(false);
    }
  }, [frameVisible, setCardInputFocused, endRedraw]);

  useStudyRollover(homeStreak?.rolloverHour, () => {
    void reloadDailyReviews();
    if (!loop || flow) return;
    session.stopNew();
    if (!answeringRef.current && newCutoff.current !== null && shownCardRef.current) {
      stopAudio();
      void loadQueueAndActiveCard(true, 'reset');
    }
  });

  // Pomodoro: a faint "N분" beside the deck name, and a break panel in place of the card.
  const pomodoroPrefs = useMemo(() => pomodoroSettings(prefs), [prefs]);
  const pomodoro = usePomodoro(pomodoroPrefs, frameVisible && activeCard !== null, !showAnswer);
  const onBreak = pomodoro?.phase === 'break' || pomodoro?.phase === 'breakOver';
  const emptyFrame = loading && !prepared && !error && !onBreak;
  const togglePomodoro = useCallback(() => {
    const next = !pomodoroPrefs.enabled;
    void setPref(POMODORO_ENABLED_PREF, next);
    if (next) {
      session.markFocusRoundStart();
    }
    showToast(
      next
        ? `뽀모도로 켬 · ${pomodoroPrefs.focusMin}분 집중, ${pomodoroPrefs.breakMin}분 휴식`
        : '뽀모도로 끔',
      'info'
    );
  }, [pomodoroPrefs, setPref, session, showToast]);

  useEffect(() => {
    if (onBreak) {
      timings.cardCancelled();
      frameReadyRef.current = false;
      endRedraw();
      stopAudio();
    }
  }, [onBreak, stopAudio, endRedraw]);

  // Keep screen awake while actively reviewing cards (releases on break, congrats, hidden, or unmount).
  // Uses AndroidShell native FLAG_KEEP_SCREEN_ON when available, plus Web Wake Lock fallback.
  const shouldKeepAwake = keepScreenOn && frameVisible && activeCard !== null && !onBreak;
  useEffect(() => {
    const syncNativeKeepScreenOn = (enabled: boolean) => {
      try {
        window.AndroidShell?.setKeepScreenOn?.(enabled);
      } catch {
        // Ignore shell bridge errors
      }
    };

    syncNativeKeepScreenOn(shouldKeepAwake);

    if (!shouldKeepAwake) {
      return () => syncNativeKeepScreenOn(false);
    }

    const nav =
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & {
            wakeLock?: {
              request: (type: 'screen') => Promise<{ release: () => Promise<void> }>;
            };
          })
        : null;

    let cancelled = false;
    let sentinel: { release: () => Promise<void> } | null = null;

    const release = () => {
      const current = sentinel;
      sentinel = null;
      if (current) {
        void current.release().catch(() => undefined);
      }
    };

    const acquire = () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (!nav?.wakeLock || typeof nav.wakeLock.request !== 'function') return;
      if (sentinel) return;
      void nav.wakeLock
        .request('screen')
        .then((lock) => {
          if (cancelled) {
            void lock.release().catch(() => undefined);
          } else {
            sentinel = lock;
          }
        })
        .catch(() => undefined);
    };

    acquire();

    const onVis = () => {
      const visible = document.visibilityState === 'visible';
      syncNativeKeepScreenOn(visible);
      if (visible) acquire();
      else release();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      release();
      syncNativeKeepScreenOn(false);
    };
  }, [shouldKeepAwake]);

  // Outside JLPT continuation only. Live 1-second countdown for `congratsData.secsUntilNextLearn` -> auto-reload at 0
  useEffect(() => {
    if (loop || activeCard || loading || error || nextLearnTargetMs === null) return;
    const tickWait = () => {
      const remaining = Math.max(0, Math.ceil((nextLearnTargetMs - Date.now()) / 1000));
      setWaitSecsLeft(remaining);
      if (remaining === 0) {
        setNextLearnTargetMs(null);
        void loadQueueAndActiveCard(false, 'reset');
      }
    };
    tickWait();
    const id = window.setInterval(tickWait, 1000);
    return () => window.clearInterval(id);
  }, [loop, activeCard, loading, error, nextLearnTargetMs, loadQueueAndActiveCard]);

  const resolveTypeAnswerHtml = useCallback(
    async (data: PreparedCardData, typedAnswer: string): Promise<string> => {
      const rawMatches = Array.from(data.aHtmlTemplate.matchAll(TYPEANS_REGEX));
      if (rawMatches.length === 0) return data.aHtmlTemplate;

      const card = activeCard?.card;
      const fields = data.fields ?? [];
      const noteFields = data.note.fields ?? [];
      let resultHtml = data.aHtmlTemplate;

      for (const m of rawMatches) {
        const fullMatch = m[0];
        const prefixes = (m[1] ?? '').toLowerCase();
        const fieldName = (m[2] ?? '').trim();
        const isCloze = prefixes.includes('cloze:');
        // `nc:` = compare without combining characters, as in Anki.
        const combining = !prefixes.includes('nc:');
        const fieldIdx = fields.findIndex(
          (f) => (f.name ?? '').toLowerCase() === fieldName.toLowerCase()
        );
        const rawFieldVal = fieldIdx >= 0 ? noteFields[fieldIdx] ?? '' : '';

        let expectedSource = rawFieldVal;
        if (isCloze && card) {
          try {
            expectedSource = await anki.extractClozeForTyping(
              rawFieldVal,
              (card.templateIdx ?? 0) + 1
            );
          } catch {
            expectedSource = rawFieldVal;
          }
        }
        // Strip [sound:...] tags before comparing against typed text.
        const expectedPlain = stripHtmlTags(stripSoundTags(expectedSource));
        let diffHtml = '';
        try {
          diffHtml = await anki.compareAnswer(expectedPlain, typedAnswer, combining);
        } catch {
          diffHtml = `<code id="typeans">${escapeHtml(expectedPlain)}</code>`;
        }
        // Function replacer: `$&`, `$$` in the diff must stay literal.
        resultHtml = resultHtml.replace(fullMatch, () => diffHtml);
      }

      return resultHtml;
    },
    [activeCard]
  );

  const revealAnswerNow = useCallback(
    (data: PreparedCardData, answerHtml: string, silent = false, auto = silent) => {
      // The card may have changed while we were waiting.
      if (currentCardIdRef.current !== data.cardId || showAnswerRef.current) return;
      setShowAnswerSync(true);
      if (auto) autoShownAtRef.current = performance.now();
      setSpeedFocusTriggered(false);
      resetSwipeVisual();

      sendAnswerToFrame(
        {
          cardId: data.cardId,
          html: answerHtml,
          css: data.css,
          bodyClass: 'card',
        },
        data.aAvTags.length
      );

      const deckDisableAutoplay = Boolean(data.deckConfig?.disableAutoplay);
      if (!silent && autoPlayAudio && !deckDisableAutoplay && data.aAvTags.length > 0) {
        const skipQ = Boolean(data.deckConfig?.skipQuestionWhenReplayingAnswer);
        const tagsToPlay = skipQ
          ? data.aAvTags.filter(
              (t) =>
                !data.qAvTags.some(
                  (qt) => qt.soundOrVideo && qt.soundOrVideo === t.soundOrVideo
                )
            )
          : data.aAvTags;
        if (tagsToPlay.length > 0) {
          void playAvTagList(tagsToPlay);
        }
      }
    },
    [
      setShowAnswerSync,
      resetSwipeVisual,
      sendAnswerToFrame,
      autoPlayAudio,
      playAvTagList,
    ]
  );

  const handleShowAnswer = useCallback(
    (explicitTyped?: string, auto = false) => {
      if (!prepared || showAnswerRef.current || revealingRef.current) return;
      if (currentCardIdRef.current !== prepared.cardId) return;
      // The question is on its way with the new frame. Nothing to answer yet.
      if (unseenRef.current && redrawRef.current === 'running') return;

      // Capture the first reveal request before audio cleanup, IPC or typed-answer comparison.
      timer.freezeOnReveal();
      timings.answer(auto);
      updateTimerDisplay(timer.elapsed());

      if (interruptAudio) {
        stopAudio();
      }

      if (!needsTypedAnswer(prepared)) {
        // Synchronous fast path: showAnswerRef.current flips immediately so a 0ms Space -> 1/2/3/4
        // Bluetooth keyboard sequence never drops the rating key on a microtask race.
        revealAnswerNow(prepared, prepared.aHtmlTemplate, false, auto);
        return;
      }

      timings.typed();
      revealingRef.current = true;
      const cardId = prepared.cardId;
      const data = prepared;
      void (async () => {
        try {
          // Set only while a redrawn frame has not taken the text back.
          const kept = typedBeforeRedrawRef.current;
          let typed = explicitTyped;
          if (typed === undefined && frontHasTypeAnswer(data)) {
            typed = await cardFrameRef.current?.getTypedAnswer();
          }
          typed ||= kept;
          const answerHtml = await resolveTypeAnswerHtml(data, typed ?? '');
          revealAnswerNow(data, answerHtml, false, auto);
        } finally {
          if (currentCardIdRef.current === cardId) {
            revealingRef.current = false;
          }
        }
      })();
    },
    [
      prepared,
      timer,
      updateTimerDisplay,
      interruptAudio,
      stopAudio,
      revealAnswerNow,
      resolveTypeAnswerHtml,
    ]
  );

  // The seconds show on every card: a deck file can bring options with the timer off.
  // One clock drives the visible seconds, Speed Focus and the Anki review log. The
  // deck's recording limit caps the logged duration, not the live stopwatch.
  const syncTimer = useCallback(() => {
    timer.setRunning(
      frameVisible && (frameReadyRef.current || redrawRef.current === 'running') &&
      questionReadyRef.current && !onBreak &&
      !answeringRef.current && !hasOpenModal() && document.visibilityState !== 'hidden'
    );
  }, [timer, frameVisible, onBreak]);

  useEffect(() => {
    let id: number | undefined;
    const tick = () => {
      if (timer.frozen) return;
      const elapsed = timer.elapsed();
      updateTimerDisplay(elapsed);
      if (!showAnswer && speedFocusSecs > 0 && !speedFocusFiredRef.current &&
          elapsed >= speedFocusSecs * 1000 && !hasOpenModal() && document.visibilityState !== 'hidden') {
        speedFocusFiredRef.current = true;
        setSpeedFocusTriggered(true);
        if (speedFocusAutoReveal) handleShowAnswer(undefined, true);
      }
      if (!timer.frozen) {
        id = window.setTimeout(tick, Math.ceil(1000 - elapsed % 1000));
      }
    };
    const refresh = () => {
      window.clearTimeout(id);
      syncTimer();
      if (frameVisible && !onBreak && !answering && !timer.frozen &&
          !hasOpenModal() && document.visibilityState !== 'hidden') {
        tick();
      } else {
        updateTimerDisplay(timer.elapsed());
      }
    };
    const unsubscribe = subscribeToModalChanges(refresh);
    document.addEventListener('visibilitychange', refresh);
    refresh();
    return () => {
      window.clearTimeout(id);
      unsubscribe();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [
    timer, syncTimer, prepared, frameVisible, onBreak, answering, showAnswer, redraw,
    speedFocusSecs, speedFocusAutoReveal, updateTimerDisplay, handleShowAnswer,
  ]);

  // Reset swipe drag whenever answer hides or whiteboard opens
  useEffect(() => {
    if (!showAnswer || whiteboardOpen || isEink) {
      resetSwipeVisual();
    }
  }, [showAnswer, whiteboardOpen, isEink, resetSwipeVisual]);

  const handleRate = useCallback(
    async (rating: anki.Rating) => {
      if (answeringRef.current || !showAnswerRef.current) return;
      const tap = timings.stamp();
      if (!activeCard || !activeCard.card || !activeCard.states) return;
      if (!allowed([activeCard]).length) {
        await loadQueueAndActiveCard(true, 'reset');
        return;
      }
      const cid = activeCard.card.id!;
      const cidNum = anki.toNumber(cid);
      if (cidNum !== currentCardIdRef.current || !actions.begin()) return;
      timings.grade(tap);
      resetSwipeVisual();
      // Anything loading in the background now describes a stale queue.
      loadGenRef.current++;
      stopAudio();

      const ratingKey = ratingToKey(rating);
      const passed = rating !== anki.Rating.AGAIN;

      try {
        const msTaken = anki.recordedAnswerMs(timer.elapsed(), prepared?.deckConfig?.capAnswerTimeToSecs);
        let states = activeCard.states;
        if (flow && flow.version !== version.current) {
          flow.observeStatus(await studyRead('getUndoStatus', anki.undoStatus).catch(() => null));
          const verified = await checkedStates(activeCard.card, () => version.current);
          if (!verified) {
            showToast(copy['jlpt.session.syncRefreshed'], 'info');
            await loadQueueAndActiveCard(false);
            return;
          }
          states = verified;
        }
        await (flow?.first ? flow.answer(cid, states, rating, msTaken)
          : anki.answerCard(cid, states, rating, msTaken));
        timings.mark('G', 'save');
        invalidatePlan();
        addDailyReview();
        // A review to upload: the automatic sync on hide uses its short interval again.
        markLocalActivity();
        // The answered card may come straight back (learning step). Its rendered fields stay cached.
        currentCardIdRef.current = null;
        // Link to Anki's undo step in parallel with fetching the updated queue.
        const outcome = flow ? states[ratingKey]?.normal : undefined;
        const learning = outcome?.learning ?? outcome?.relearning?.learning;
        const [status, prefetchedQueued, graded] = await Promise.all([
          studyRead('getUndoStatus', anki.undoStatus).catch(() => null),
          flow && Date.now() >= flow.cutoff ? null :
            (flow?.first ? flow.fetch()
              : studyRead('getQueuedCards', () => anki.getQueuedCards(QUEUE_FETCH_LIMIT, false))).catch(() => null),
          flow && learning ? studyRead('getCard', () => anki.getCard(cid)).catch(() => undefined) : undefined,
        ]);
        timings.mark('G', 'next');
        const step = flow ? flow.record(activeCard.card, graded, status, learning?.scheduledSecs) : status?.lastStep;
        session.record(cidNum, passed, step, {
          newCardId: loop && activeCard.queue === 0 ? cid.toString() : undefined,
          rating: ratingKey,
          msTaken,
        });
        syncSessionState();
        await loadQueueAndActiveCard(true, 'reset', status, {
          afterTap: true, prefetchedQueued: prefetchedQueued ?? undefined,
        });
      } catch (err) {
        timings.cancel('G', true);
        if (!flow && loop && activeCard.queue === 0) session.stopNew();
        if (!(err instanceof anki.AnkiError)) {
          // The grade may be stored. Close this display so no key can send it again.
          currentCardIdRef.current = null;
          preparedCacheRef.current.delete(cidNum);
          if (!flow) {
            invalidatePlan();
            void reloadDailyReviews();
            markLocalActivity();
          }
          const known = await (flow ? flow.recount() : anki.undoStatus())?.catch(() => null);
          if (known) showToast(copy['jlpt.session.lost'], 'info');
          await loadQueueAndActiveCard(true, 'reset');
        } else {
          // The backend refused the answer: the card changed under the reviewer (edited or
          // reviewed elsewhere, the day rolled over). Nothing was saved, so show what the
          // queue holds now instead of leaving a card that can never be answered.
          showToast(
            '채점을 저장하지 못해 카드를 다시 불러왔습니다. 한 번 더 채점해 주세요.',
            'info'
          );
          if (flow?.first) currentCardIdRef.current = null;
          preparedCacheRef.current.delete(cidNum);
          await loadQueueAndActiveCard(true, 'reset');
        }
      } finally {
        actions.end();
      }
    },
    [
      actions,
      activeCard,
      allowed,
      loop,
      prepared,
      session,
      timer,
      resetSwipeVisual,
      stopAudio,
      syncSessionState,
      loadQueueAndActiveCard,
      showToast,
      markLocalActivity,
    ]
  );

  // The step may have been taken although its reply was lost. Pressing again would take
  // another one, so show what is stored now first.
  const reloadLostHistory = useCallback(async (before?: anki.UndoStatus | null) => {
    invalidatePlan();
    void reloadDailyReviews();
    markLocalActivity();
    const now = await studyRead('getUndoStatus', anki.undoStatus).catch(() => null);
    let undone: number | undefined;
    if (before?.lastStep != null && now?.redo && now.lastStep !== before.lastStep) {
      undone = session.undo(before.lastStep, now.lastStep ?? undefined);
      syncSessionState();
    }
    currentCardIdRef.current = null;
    await loadQueueAndActiveCard(false, 'reset', undefined, { expectedTopCardId: undone });
    if (now) showToast(copy['jlpt.session.lost'], 'info');
  }, [session, syncSessionState, loadQueueAndActiveCard, showToast, markLocalActivity]);

  // A flag or star was taken back. The card stays on screen with its side and time.
  const refreshAnnotation = useCallback(async () => {
    const id = currentCardIdRef.current;
    const nid = shownCardRef.current?.noteId;
    if (id !== null && nid != null) {
      preparedCacheRef.current.delete(id);
      const gen = loadGenRef.current;
      const [kept, note] = await Promise.all([
        refreshShownCard(id, () => gen !== loadGenRef.current),
        anki.getNote(nid).catch(() => null),
      ]);
      if (note) setIsMarked((note.tags ?? []).includes('marked'));
      if (kept) return;
    }
    await loadQueueAndActiveCard(false, 'reset');
  }, [refreshShownCard, loadQueueAndActiveCard]);

  const handleUndo = useCallback(async (step?: number) => {
    // A toast may be tapped late. It must never take back anything but its own edit.
    if (step !== undefined && flow && flow.undoStep !== step) {
      showToast('되돌릴 수 있는 작업이 없습니다.', 'info');
      return;
    }
    if (onBreak || !actions.beginHistory(canUndo || step !== undefined)) return;
    loadGenRef.current++;
    stopAudio();
    let beforeStatus: anki.UndoStatus | null = null;
    let sent = false;
    try {
      beforeStatus = await studyRead('getUndoStatus', anki.undoStatus).catch(() => null);
      if (!flow && step !== undefined && beforeStatus?.lastStep !== step) {
        showToast('되돌릴 수 있는 작업이 없습니다.', 'info');
        return;
      }
      if (flow ? !flow.canUndo(beforeStatus) : beforeStatus && !canUndoInStudy(beforeStatus)) {
        setCanUndo(false);
        setCanRedo(flow ? flow.canRedo(beforeStatus) : Boolean(beforeStatus?.redo));
        showToast('되돌릴 수 있는 작업이 없습니다.', 'info');
        return;
      }
      sent = true;
      const keepsCard = !!flow?.undoKeepsCard;
      const result = flow ? await flow.undo(beforeStatus) : await anki.undo();
      sent = false;
      if (!result) {
        setCanUndo(false);
        showToast('되돌릴 수 있는 작업이 없습니다.', 'info');
        return;
      }
      if (keepsCard) {
        markLocalActivity();
        await refreshAnnotation();
        showToast(`되돌림: ${result.operation}`, 'info');
        return;
      }
      invalidatePlan();
      void reloadDailyReviews();
      const undoneCardId = session.undo(result.counter, result.newStatus?.lastStep ?? undefined);
      syncSessionState();
      markLocalActivity();
      await loadQueueAndActiveCard(false, 'reset', undefined, {
        expectedTopCardId: undoneCardId,
      });
      showToast(
        result.operation ? `되돌림: ${result.operation}` : '방금 한 작업을 되돌렸습니다.',
        'info'
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      if (/undoempty/i.test(message)) {
        setCanUndo(false);
        if (!flow) showToast('되돌릴 수 있는 작업이 없습니다.', 'info');
      } else if (sent && !flow && !(err instanceof anki.AnkiError)) {
        await reloadLostHistory(beforeStatus);
      } else {
        showToast(studyErrorText(err, copy['study.loadFailed']), 'error');
      }
    } finally {
      actions.end();
    }
  }, [flow, actions, canUndo, onBreak, session, syncSessionState, stopAudio, loadQueueAndActiveCard, refreshAnnotation, reloadLostHistory, showToast, markLocalActivity]);

  const undoRef = useRef<typeof handleUndo | null>(null);
  useEffect(() => {
    undoRef.current = handleUndo;
    return () => { undoRef.current = null; };
  }, [handleUndo]);

  // Only while the edit is the next thing to undo and this screen is open.
  // In Today an edit can also end the reviews. One toast replaces another, so this one says both.
  const announceEdit = useCallback((message: string, kind: 'info' | 'success', step: number | undefined) => {
    const notice = flow?.notice ? ' ' + copy['jlpt.session.transition'] : '';
    if (flow) flow.notice = false;
    showToast(message + notice, kind, step === undefined || (flow && flow.undoStep !== step) ? undefined : {
      label: '되돌리기',
      onClick: () => undoRef.current ? undoRef.current(step) : showToast('되돌릴 수 있는 작업이 없습니다.', 'info'),
    });
  }, [flow, showToast]);

  const handleRedo = useCallback(async () => {
    if (!canRedo || onBreak || !actions.beginHistory(canRedo)) return;
    loadGenRef.current++;
    stopAudio();
    let sent = true;
    try {
      const result = await (flow ? flow.redo() : anki.redo());
      sent = false;
      if (!result) { setCanRedo(false); return; }
      invalidatePlan();
      void reloadDailyReviews();
      session.redo(result.counter, result.newStatus?.lastStep ?? undefined);
      syncSessionState();
      markLocalActivity();
      showToast('작업을 다시 실행했습니다.', 'info');
      await loadQueueAndActiveCard(false, 'reset');
    } catch (err) {
      if (sent && !flow && !(err instanceof anki.AnkiError)) {
        // It may have introduced a new card again.
        if (loop) session.stopNew();
        return await reloadLostHistory();
      }
      showToast(
        studyErrorText(err, '다시 실행할 작업이 없습니다.'),
        'error'
      );
    } finally {
      actions.end();
    }
  }, [flow, actions, canRedo, onBreak, session, syncSessionState, stopAudio, loadQueueAndActiveCard, reloadLostHistory, showToast, markLocalActivity]);

  const annotate = useCallback(async (kind: 'flag' | 'star', run: () => Promise<EditResult>) => {
    if (flow && activeCard?.card) await flow.edit(kind, activeCard.card, run);
    else await run();
    markLocalActivity();
    setCanUndo(!flow || flow.undoStep !== undefined);
    setCanRedo(false);
  }, [flow, activeCard, markLocalActivity]);

  const handleSetFlag = useCallback(
    (flag: number) => actions.edit(async () => {
      const cid = activeCard?.card?.id;
      if (cid == null) return;
      const nextFlag = activeFlag === flag && flag !== 0 ? 0 : flag;
      try {
        await annotate('flag', () => anki.setFlag([cid], nextFlag));
        setActiveFlag(nextFlag);
        setFlagPickerOpen(false);
        const label = FLAG_OPTIONS.find((f) => f.flag === nextFlag)?.label ?? '깃발';
        showToast(
          nextFlag === 0 ? '깃발을 해제했습니다.' : `${label} 깃발을 표시했습니다.`,
          'info'
        );
      } catch (err) {
        showToast(
          studyErrorText(err, '깃발을 바꾸지 못했습니다.'),
          'error'
        );
      }
    }),
    [activeCard, activeFlag, annotate, actions, showToast]
  );

  const handleToggleMark = useCallback(() => actions.edit(async () => {
    const nid = activeCard?.card?.noteId;
    if (nid == null) return;
    try {
      if (isMarked) {
        await annotate('star', () => anki.removeNoteTags([nid], 'marked'));
        setIsMarked(false);
        showToast('별표 표시를 해제했습니다.', 'info');
      } else {
        await annotate('star', () => anki.addNoteTags([nid], 'marked'));
        setIsMarked(true);
        showToast('노트에 별표를 표시했습니다.', 'info');
      }
      if (activeCard?.card?.id != null) {
        preparedCacheRef.current.delete(anki.toNumber(activeCard.card.id));
      }
    } catch (err) {
      showToast(
        studyErrorText(err, '별표를 변경하지 못했습니다.'),
        'error'
      );
    }
  }), [activeCard, isMarked, annotate, actions, showToast]);

  const handleReplayAudio = useCallback(() => {
    if (!prepared) return;
    const tags = showAnswer ? prepared.aAvTags : prepared.qAvTags;
    if (tags.length > 0) {
      void playAvTagList(tags);
    } else {
      showToast('이 카드에는 재생할 오디오가 없습니다.', 'info');
    }
  }, [prepared, showAnswer, playAvTagList, showToast]);

  const handleHide = useCallback(async (action: 'buryCard' | 'buryNote' | 'suspendCard' | 'suspendNote') => {
    const note = action === 'buryNote' || action === 'suspendNote';
    const id = note ? activeCard?.card?.noteId : activeCard?.card?.id;
    // After a lost response the card is no longer on screen.
    if (currentCardIdRef.current === null) return;
    if (id == null || !actions.begin()) return;
    loadGenRef.current++;
    stopAudio();
    const [mode, success, failure] = ({
      buryCard: [anki.BuryOrSuspendMode.BURY_USER, '이 카드를 내일로 미뤘습니다.', '카드를 미루지 못했습니다.'],
      buryNote: [anki.BuryOrSuspendMode.BURY_USER, '이 노트의 카드를 내일로 미뤘습니다.', '노트를 미루지 못했습니다.'],
      suspendCard: [anki.BuryOrSuspendMode.SUSPEND, '카드를 일시중단했습니다.', '카드를 일시중단하지 못했습니다.'],
      suspendNote: [anki.BuryOrSuspendMode.SUSPEND, '이 노트의 모든 카드를 일시중단했습니다.', '노트를 일시중단하지 못했습니다.'],
    } as const)[action];
    try {
      const shown = flow && activeCard?.card;
      const step = shown ? await flow.edit('hide', shown, () => flow.hide(shown, note, mode))
        : await hideStep(await anki.buryOrSuspendCards(note ? [] : [id], note ? [id] : [], mode));
      markLocalActivity();
      currentCardIdRef.current = null;
      if (!flow) announceEdit(success, 'info', step);
      await loadQueueAndActiveCard(false, 'reset', undefined, { holdNotice: true });
      if (flow) announceEdit(success, 'info', step);
    } catch (err) {
      showToast(studyErrorText(err, failure), 'error');
    } finally {
      actions.end();
    }
  }, [actions, flow, activeCard, stopAudio, markLocalActivity, loadQueueAndActiveCard, showToast, announceEdit]);

  // Resets, moves or deletes the shown card. Today can take back exactly this edit.
  const editShown = async (kind: 'forget' | 'due' | 'remove', run: () => Promise<EditResult>,
    close: () => void, success: string) => {
    const step = flow && activeCard?.card ? await flow.edit(kind, activeCard.card, run) : void await run();
    markLocalActivity();
    close();
    if (!flow) showToast(success, 'success');
    await loadQueueAndActiveCard(false, 'reset', undefined, { holdNotice: true });
    if (flow) announceEdit(success, 'success', step);
  };

  const openForgetDialog = async () => {
    try {
      const defs = await anki.scheduleCardsAsNewDefaults(1);
      setForgetRestorePos(defs.restorePosition ?? true);
      setForgetResetCounts(defs.resetCounts ?? false);
    } catch {
      setForgetRestorePos(true);
      setForgetResetCounts(false);
    }
    setForgetOpen(true);
  };

  const handleConfirmForget = () => actions.edit(async () => {
    const cid = activeCard?.card?.id;
    if (cid == null) return;
    setBusyModal(true);
    stopAudio();
    try {
      await editShown('forget', () => anki.forgetCards([cid], forgetRestorePos, forgetResetCounts, true, 1),
        () => setForgetOpen(false), '카드를 새 카드 상태로 되돌렸습니다.');
    } catch (err) {
      showToast(
        studyErrorText(err, '카드를 초기화하지 못했습니다.'),
        'error'
      );
    } finally {
      setBusyModal(false);
    }
  });

  const openSetDueDialog = async () => {
    try {
      const prev = await anki.getConfigString(anki.ConfigKeyString.SET_DUE_REVIEWER);
      setDueDaysInput(prev || '0');
    } catch {
      setDueDaysInput('0');
    }
    setDueDialogOpen(true);
  };

  const handleConfirmSetDue = () => actions.edit(async () => {
    const cid = activeCard?.card?.id;
    if (cid == null) return;
    const days = dueDaysInput.trim();
    if (!days) {
      showToast('날짜 값을 입력해 주세요.', 'error');
      return;
    }
    setBusyModal(true);
    stopAudio();
    try {
      await editShown('due', () => anki.setDueDate([cid], days, anki.ConfigKeyString.SET_DUE_REVIEWER),
        () => setDueDialogOpen(false), '복습 날짜를 변경했습니다.');
    } catch (err) {
      showToast(
        studyErrorText(err, '복습 날짜를 바꾸지 못했습니다.'),
        'error'
      );
    } finally {
      setBusyModal(false);
    }
  });

  const openDeleteDialog = async () => {
    const nid = activeCard?.card?.noteId;
    if (nid == null) return;
    try {
      const cids = await anki.cardsOfNote(nid);
      setDeleteCardCount(Math.max(1, cids.length));
    } catch {
      setDeleteCardCount(1);
    }
    setDeleteConfirmOpen(true);
  };

  const handleConfirmDeleteNote = () => actions.edit(async () => {
    const nid = activeCard?.card?.noteId;
    if (nid == null) return;
    setBusyModal(true);
    stopAudio();
    try {
      await editShown('remove', () => anki.removeNotes([nid], []),
        () => setDeleteConfirmOpen(false), '노트를 삭제했습니다.');
    } catch (err) {
      showToast(
        studyErrorText(err, '노트를 삭제하지 못했습니다.'),
        'error'
      );
    } finally {
      setBusyModal(false);
    }
  });

  const rebuildPractice = async () => {
    if (busyModal) return;
    timings.first('custom');
    setBusyModal(true);
    try {
      const result = await anki.rebuildFilteredDeck(deckId);
      markLocalActivity();
      session.reset();
      syncSessionState();
      await loadQueueAndActiveCard(false, 'reset', undefined, { forceMetaRefresh: true, afterTap: true });
      bumpCollection();
      if (!result.count) showToast('이 덱의 조건에 맞는 카드가 없어요. 원래 덱에서 다른 조건을 골라 보세요.', 'info');
    } catch (err) {
      timings.cancel('F', true);
      showToast(studyErrorText(err, '맞춤 학습을 다시 시작하지 못했어요.'), 'error');
    } finally {
      setBusyModal(false);
    }
  };

  const handleReviewMissedNow = useCallback(async () => {
    if (busyModal) return;
    timings.first('custom');
    setBusyModal(true);
    try {
      await anki.customStudy({ deckId, forgotDays: 1 });
      markLocalActivity();
      bumpCollection();
      const filteredId = await anki.customStudySessionDeckId();
      if (filteredId && filteredId !== deckId) {
        resetSessionProgress(filteredId);
        navigate(studyPath(filteredId, reviewerMode));
      } else {
        session.reset();
        syncSessionState();
        await loadQueueAndActiveCard(false, 'reset', undefined, { forceMetaRefresh: true, afterTap: true });
      }
    } catch (err) {
      timings.cancel('F', true);
      showToast(
        studyErrorText(err, '틀린 카드 복습을 시작하지 못했습니다.'),
        'error'
      );
    } finally {
      setBusyModal(false);
    }
  }, [
    busyModal,
    deckId,
    markLocalActivity,
    bumpCollection,
    navigate,
    reviewerMode,
    session,
    syncSessionState,
    loadQueueAndActiveCard,
    showToast,
  ]);

  // Home offers the deck selected last. It must know when a JLPT session, not the owner, chose it.
  const selectedDeck = !queued ? 0 : flow ? anki.toNumber(flow.deck?.id) : deckId;
  useEffect(() => {
    if (selectedDeck) void patchPrefsFromLatest(latest => jlptDeckPatch(latest, selectedDeck, loop));
  }, [selectedDeck, loop, patchPrefsFromLatest]);

  const leaveStudy = useCallback(() => {
    timings.leave();
    stopAudio();
    if (flow) {
      // Back to the screen the session was started on, like the back key.
      goBack('#/decks', { force: true });
      return;
    }
    if (!activeCard) {
      resetSessionProgress(deckId);
      if (reviewerMode !== 'regular') {
        window.location.replace('#/jlpt');
        return;
      }
    }
    goBack(reviewerMode === 'regular' ? '#/decks' : '#/jlpt', { force: true });
  }, [stopAudio, activeCard, deckId, goBack, reviewerMode]);
  const endToday = useCallback(() => {
    stopAudio();
    leaveToPlan();
  }, [stopAudio]);

  // Android back: open sheets/dialogs (flag picker, menu, shortcuts, forms, card info)
  // are closed by SheetOrDialog itself before this runs. The whiteboard is an overlay,
  // not a sheet, so close it here before leaving the session.
  useEffect(() => {
    return registerBackHandler(() => {
      if (whiteboardOpen) {
        setWhiteboardOpen(false);
        return true;
      }
      timings.leave();
      stopAudio();
      return false;
    });
  }, [whiteboardOpen, stopAudio, registerBackHandler]);

  // Key bindings (settings › 키보드·리모컨): token → action.
  const keyBindings = useMemo(() => resolveBindings(prefs), [prefs]);
  const keyIndex = useMemo(() => buildKeyIndex(keyBindings), [keyBindings]);

  // Unified action dispatcher for keyboard & Host SSE remote/volume keys.
  // Returns true only when an action ran, so unbound keys keep their browser behaviour
  // (keyboard arrows scroll unless the owner bound them).
  const handleStudyKeyAction = useCallback(
    (
      keyRaw: string,
      opts: {
        code?: string;
        repeat?: boolean;
        shift?: boolean;
        ctrl?: boolean;
        meta?: boolean;
        /** `keyboard` = a real keyboard (top window or card iframe); `shell` = Android key event. */
        source?: 'keyboard' | 'shell';
      }
    ) => {
      const token = eventToToken({
        key: keyRaw,
        code: opts.code,
        ctrl: opts.ctrl,
        meta: opts.meta,
        shift: opts.shift,
        source: opts.source,
      });
      if (!token) return false;

      // Fixed: Ctrl+0–7 flags.
      const flag = flagFromToken(token);
      if (flag !== null) {
        if (!opts.repeat && !onBreak) void handleSetFlag(flag);
        return true;
      }

      const action = keyIndex.get(token);
      if (!action) return false;
      if (!volumeKeysEnabled && VOLUME_KEY_TOKENS.includes(token)) return false;
      // Resting: no key may flip or grade the card behind the break panel.
      if (onBreak && action !== 'pomodoro' && action !== 'help') return true;

      if (action === 'scrollUp' || action === 'scrollDown') {
        cardFrameRef.current?.scrollCard(
          action === 'scrollUp' ? 'up' : 'down',
          Boolean(opts.repeat)
        );
        return true;
      }
      if (opts.repeat) return true;

      // Read the side synchronously so two triggers in one tick agree.
      const revealed = showAnswerRef.current;
      const revealOr = (rating: anki.Rating) => {
        if (!revealed) {
          void handleShowAnswer();
        } else {
          void handleRate(rating);
        }
        return true;
      };
      const rateIfRevealed = (rating: anki.Rating) => {
        if (!revealed) return false;
        void handleRate(rating);
        return true;
      };

      switch (action) {
        case 'showOrGood':
          return revealOr(anki.Rating.GOOD);
        case 'showOrAgain':
          return revealOr(anki.Rating.AGAIN);
        case 'again':
          return rateIfRevealed(anki.Rating.AGAIN);
        case 'hard':
          // Two-button mode: 암기 완료.
          return rateIfRevealed(twoButtonMode ? anki.Rating.GOOD : anki.Rating.HARD);
        case 'good':
          return rateIfRevealed(anki.Rating.GOOD);
        case 'easy':
          if (twoButtonMode) return false;
          return rateIfRevealed(anki.Rating.EASY);
        case 'undo':
          if (whiteboardOpen) {
            whiteboardRef.current?.undo();
            return true;
          }
          void handleUndo();
          return true;
        case 'redo':
          if (whiteboardOpen) {
            whiteboardRef.current?.redo();
            return true;
          }
          void handleRedo();
          return true;
        case 'replayAudio':
          handleReplayAudio();
          return true;
        case 'stopAudio':
          stopAudio();
          return true;
        case 'editNote':
          return openEditor();
        case 'mark':
          void handleToggleMark();
          return true;
        case 'buryCard':
        case 'buryNote':
        case 'suspendCard':
        case 'suspendNote':
          void handleHide(action);
          return true;
        case 'whiteboard':
          setWhiteboardOpen((v) => !v);
          return true;
        case 'help':
          setShortcutsOpen((v) => !v);
          return true;
        case 'pomodoro':
          togglePomodoro();
          return true;
        case 'hanjaOpen':
          if (!hanjaEnabled) return false;
          cardFrameRef.current?.hanjaKey('open');
          return true;
        case 'hanjaNext':
          if (!hanjaEnabled) return false;
          cardFrameRef.current?.hanjaKey('next');
          return true;
        case 'hanjaPrev':
          if (!hanjaEnabled) return false;
          cardFrameRef.current?.hanjaKey('prev');
          return true;
        default:
          return false;
      }
    },
    [
      keyIndex,
      volumeKeysEnabled,
      twoButtonMode,
      onBreak,
      whiteboardOpen,
      hanjaEnabled,
      togglePomodoro,
      activeCard,
      handleShowAnswer,
      handleRate,
      handleSetFlag,
      handleUndo,
      handleRedo,
      stopAudio,
      navigate,
      handleReplayAudio,
      handleToggleMark,
      handleHide,
    ]
  );

  // Keyboard shortcuts from the top window and from the card iframe (which forwards
  // keydowns outside its inputs) share this entry point.
  const handleKeyboardShortcut = useCallback(
    (ev: {
      key: string;
      repeat?: boolean;
      alt?: boolean;
      code?: string;
      shift?: boolean;
      ctrl?: boolean;
      meta?: boolean;
      trusted?: boolean;
    }): boolean => {
      if (hasOpenModal()) return false;
      if (redrawnRef.current && ev.trusted === false) return false;
      if (ev.alt) return false;
      if (!activeCard) {
        // End-of-queue screen: only undo/redo make sense without a card.
        const token = eventToToken({
          key: ev.key,
          code: ev.code,
          ctrl: ev.ctrl,
          meta: ev.meta,
          shift: ev.shift,
          source: 'keyboard',
        });
        const action = token ? keyIndex.get(token) : undefined;
        if (action !== 'undo' && action !== 'redo') return false;
      }
      // While the whiteboard is open, handle Escape and stroke undo/redo even if keyboard
      // focus remained inside the card iframe, never letting them undo an Anki review.
      if (whiteboardOpen) {
        if (ev.key === 'Escape' && !ev.ctrl && !ev.meta && !ev.shift) {
          if (!ev.repeat) setWhiteboardOpen(false);
          return true;
        }
        if (ev.ctrl || ev.meta) {
          const lower = ev.key.toLowerCase();
          if (lower === 'z') {
            if (ev.shift) whiteboardRef.current?.redo();
            else whiteboardRef.current?.undo();
            return true;
          }
          if (lower === 'y' && !ev.shift) {
            whiteboardRef.current?.redo();
            return true;
          }
        }
      }
      return handleStudyKeyAction(ev.key, {
        code: ev.code,
        shift: ev.shift,
        ctrl: ev.ctrl,
        meta: ev.meta,
        repeat: ev.repeat,
        source: 'keyboard',
      });
    },
    [activeCard, whiteboardOpen, handleStudyKeyAction, keyIndex]
  );

  const isEmptyDeck =
    deckTotalCards === 0 &&
    !congratsData?.isFilteredDeck &&
    todayStats.answerCount === 0 &&
    sessionStats.answered === 0;

  // Window keyboard listener (cards + Pomodoro break-over + Congrats screen)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (hasOpenModal()) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      // Pomodoro break-over: Space or Enter starts the next focus round
      if (pomodoro?.phase === 'breakOver' && activeCard && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          session.markFocusRoundStart();
          pomodoro.restart();
          return;
        }
      }

      // Congrats / End-of-Queue screen: Enter or Escape continues smoothly
      if (reviewerMode !== 'regular' && !activeCard && (e.key === 'Enter' || e.key === 'Escape')) {
        if (e.key === 'Enter' && e.target instanceof HTMLElement && e.target.closest('button')) return;
        e.preventDefault();
        if (flow && e.key === 'Enter') endToday();
        else leaveStudy();
        return;
      }
      if (!loading && !error && (!activeCard || !prepared) && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === 'Escape') {
          e.preventDefault();
          resetSessionProgress(deckId);
          navigate('#/decks');
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          if (isEmptyDeck) {
            navigate(`#/note/new?deck=${deckId}`);
          } else if (nextDueDeck) {
            timings.first('deck');
            resetSessionProgress(deckId);
            window.location.replace(studyPath(nextDueDeck.deckId, reviewerMode));
          } else {
            resetSessionProgress(deckId);
            navigate('#/decks');
          }
          return;
        }
      }

      const handled = handleKeyboardShortcut({
        key: e.key,
        repeat: e.repeat,
        alt: e.altKey,
        code: e.code,
        shift: e.shiftKey,
        ctrl: e.ctrlKey,
        meta: e.metaKey,
      });
      if (handled) {
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleKeyboardShortcut,
    pomodoro,
    session,
    activeCard,
    prepared,
    loading,
    error,
    isEmptyDeck,
    nextDueDeck,
    reviewerMode,
    waitingAtNew,
    leaveStudy,
    endToday,
    flow,
    deckId,
    navigate,
  ]);

  // Host SSE hardware key listener
  useEffect(() => {
    return registerKeyHandler((ev) => {
      if (hasOpenModal()) return false;
      const keyStr = ev.action || ev.key || '';
      if (!keyStr || ev.alt) return false;
      return handleStudyKeyAction(keyStr, {
        shift: ev.shift,
        ctrl: ev.ctrl,
        repeat: ev.repeat,
        source: 'shell',
      });
    });
  }, [registerKeyHandler, handleStudyKeyAction]);

  const handlePlaySoundTag = useCallback(
    (tag: string) => {
      if (!prepared) return;
      // tag format "q:0" or "a:1" or filename
      const match = tag.match(/^(q|a):(\d+)$/);
      if (match) {
        const list = match[1] === 'q' ? prepared.qAvTags : prepared.aAvTags;
        const item = list[Number(match[2])];
        if (item) {
          void playAvTagList([item]);
          return;
        }
      }
      if (tag) {
        void playAvTagList([{ soundOrVideo: tag }]);
      }
    },
    [prepared, playAvTagList]
  );

  const handleBridgeCommand = useCallback(
    (cmd: string) => {
      // A redraw runs the card's scripts a second time. They may have graded (or be about
      // to grade) this card already, so from here only the app's own controls grade it.
      // Likewise a back whose question never came up: the script may be missing its half.
      if (redrawnRef.current || unseenRef.current) return;
      if (cmd === 'ease1') void handleRate(anki.Rating.AGAIN);
      else if (cmd === 'ease2') void handleRate(anki.Rating.HARD);
      else if (cmd === 'ease3') void handleRate(anki.Rating.GOOD);
      else if (cmd === 'ease4') void handleRate(anki.Rating.EASY);
    },
    [handleRate]
  );

  const showRemainingCounts = ankiPrefs?.reviewing?.showRemainingDueCounts !== false;
  const showIntervals = ankiPrefs?.reviewing?.showIntervalsOnButtons !== false;
  const activeQueue = activeCard?.queue ?? -1;
  const currentSideAvTags = prepared
    ? showAnswer
      ? prepared.aAvTags
      : prepared.qAvTags
    : [];

  const intervals = prepared?.intervals ?? ['', '', '', ''];
  const counts = flow?.counts;
  const { done, goal } = counts ? todayProgress(sessionStats.answered, counts.total)
    : { done: progress.passed, goal: progress.goal };
  const percent = goal ? Math.min(100, (100 * done) / goal) : 0;
  const progressPct = counts ? percent : Math.floor(percent);
  const progressLabel = counts ? copy['jlpt.session.progress'](done, goal) : `이번 학습 목표 ${goal}장 중 맞힌 카드 ${done}장`;

  const remainingDueCount = counts ? counts.total : queued
    ? Math.min(newSlots(), queued.newCount ?? 0) + (queued.learningCount ?? 0) + (queued.reviewCount ?? 0)
    : 0;

  const estimatedRemainingLabel = useMemo(() => {
    if (sessionStats.answered < 3 || remainingDueCount <= 0) return null;
    return formatEstimatedRemainingKo(sessionStats.rollingAvgMs, remainingDueCount);
  }, [sessionStats.answered, sessionStats.rollingAvgMs, remainingDueCount]);

  const canSwipeNow = swipeEnabled && showAnswer && !isEink && !whiteboardOpen && !answering;
  const canSwipeNowRef = useRef(canSwipeNow);
  canSwipeNowRef.current = canSwipeNow;

  const handleFrameReady = useCallback(() => {
    timings.card('frame');
    if (emptyFrame) {
      emptyFrameReadyRef.current = true;
      return;
    }
    emptyFrameReadyRef.current = false;
    frameReadyRef.current = true;
    // Between a grade and the next card there is nothing to draw; that card is sent when
    // it arrives. `prepared` would still be the card before it for a moment.
    const prepared = shownPreparedRef.current;
    if (!prepared || currentCardIdRef.current !== prepared.cardId) return;
    if (
      showAnswerRef.current &&
      lastAnswerPayloadRef.current &&
      lastAnswerPayloadRef.current.cardId === prepared.cardId
    ) {
      sendAnswerToFrame(lastAnswerPayloadRef.current, prepared.aAvTags.length);
    } else if (!showAnswerRef.current) {
      // Redrawing is not a new question: the running answer time goes on.
      const counting = redrawRef.current === 'running' && questionReadyRef.current;
      sendFrontToFrame(prepared);
      if (counting) questionReadyRef.current = true;
    }
  }, [emptyFrame, sendAnswerToFrame, sendFrontToFrame]);

  // A fast frame waits for the visible stage to commit before card scripts
  // or typing focus can run. A slow one takes the normal ready path.
  useLayoutEffect(() => {
    if (emptyFrame || !emptyFrameReadyRef.current) return;
    if (frameVisible && !onBreak) handleFrameReady();
    else emptyFrameReadyRef.current = false;
  }, [emptyFrame, frameVisible, onBreak, handleFrameReady]);

  const redrawCard = useCallback(() => {
    if (!prepared || currentCardIdRef.current !== prepared.cardId || answeringRef.current ||
        revealingRef.current || redrawRef.current === 'running' || hasOpenModal()) return;
    if (showAnswerRef.current && lastAnswerPayloadRef.current?.cardId !== prepared.cardId) return;
    if (!showAnswerRef.current) {
      typedBeforeRedrawRef.current = cardFrameRef.current?.typedText() || typedBeforeRedrawRef.current;
    }
    redrawAskedRef.current = true;
    replaceFrame();
  }, [prepared, replaceFrame]);

  const openEditor = useCallback(() => {
    const nid = activeCard?.card?.noteId;
    if (nid === undefined) return false;
    // Not while its grade is being saved: the card may come back as a new question.
    editedAnswer = showAnswerRef.current && prepared && !answeringRef.current && !needsTypedAnswer(prepared)
      ? { cardId: prepared.cardId, elapsed: timer.elapsed() } : null;
    stopAudio();
    navigate(`#/note/${anki.toNumber(nid)}?from=study`);
    const leaveEditor = () => {
      if (window.location.hash.startsWith('#/note/')) return;
      window.removeEventListener('hashchange', leaveEditor);
      if (!window.location.hash.startsWith('#/study/')) editedAnswer = null;
    };
    window.addEventListener('hashchange', leaveEditor);
    return true;
  }, [activeCard, prepared, timer, stopAudio, navigate]);

  const handleCardRendered = useCallback((side: 'question' | 'answer') => {
    if (redrawRef.current !== 'idle') {
      // Not for a card that came up while the frame was away: nobody asked for that one.
      if (redrawRef.current === 'running' && redrawAskedRef.current) showToast(copy['study.redraw.done'], 'info');
      endRedraw();
    }
    if (side !== 'question') return;
    if (unseenRef.current) {
      unseenRef.current = false;
      if (!redrawAskedRef.current) redrawnRef.current = false;
    }
    questionReadyRef.current = true;
    const edited = editedAnswer;
    editedAnswer = null;
    const data = shownPreparedRef.current;
    if (edited && data && edited.cardId === data.cardId && !showAnswerRef.current && !needsTypedAnswer(data)) {
      timer.restore(edited.elapsed);
      revealAnswerNow(data, data.aHtmlTemplate, true);
    }
    syncTimer();
  }, [syncTimer, endRedraw, showToast, timer, revealAnswerNow]);

  // The second half of a double tap on a start button must not turn the first card.
  const firstCardAtRef = useRef(0);
  const earlyPressRef = useRef(false);
  const hasCard = !!activeCard && !!prepared;
  useLayoutEffect(() => {
    if (hasCard) firstCardAtRef.current ||= performance.now();
  }, [hasCard]);
  const justOpened = () => performance.now() - firstCardAtRef.current < SETTLE_MS;

  const handleCardTap = useCallback(() => {
    if (!showAnswerRef.current && tapToFlip && !justOpened()) {
      handleShowAnswer();
    }
  }, [tapToFlip, handleShowAnswer]);

  const handleTypeAnsSubmit = useCallback(
    (val: string) => {
      if (!showAnswerRef.current) {
        handleShowAnswer(val);
      }
    },
    [handleShowAnswer]
  );

  const handleHanjaLookup = useCallback(
    (text: string, sentence?: string) => {
      if (!hanjaEnabled) return;
      suppressNextHiddenSync();
      void host.host.hanjaLookup({ text, sentence }).catch(() => undefined);
    },
    [hanjaEnabled, suppressNextHiddenSync]
  );

  const handleSwipeProgress = useCallback(
    (dx: number) => {
      if (canSwipeNowRef.current) {
        applySwipeDx(dx);
      } else if (dx === 0 && swipeDxRef.current !== 0) {
        resetSwipeVisual();
      }
    },
    [applySwipeDx, resetSwipeVisual]
  );

  const handleSwipe = useCallback(
    (dir: 'left' | 'right') => {
      if (!canSwipeNowRef.current) return;
      resetSwipeVisual();
      void handleRate(dir === 'left' ? anki.Rating.AGAIN : anki.Rating.GOOD);
    },
    [resetSwipeVisual, handleRate]
  );

  const handleWhiteboardPenOnlyChange = useCallback(
    (next: boolean) => {
      void setPref('study.whiteboardPenOnly', next);
    },
    [setPref]
  );

  const handleWhiteboardShowGridChange = useCallback(
    (next: boolean) => {
      void setPref('study.whiteboardGrid', next);
    },
    [setPref]
  );

  const handleWhiteboardClose = useCallback(() => {
    setWhiteboardOpen(false);
  }, []);

  const frameBottomInset =
    currentSideAvTags.length > 0 || (speedFocusTriggered && !showAnswer) ? 64 : 0;

  const queueCounts: Array<{
    queue: number;
    label: string;
    name: string;
    value: number;
    tone: string;
  }> = queued
    ? [
        { queue: 0, label: '새', name: '새 카드', value: counts?.fresh ?? Math.min(newSlots(), queued.newCount ?? 0), tone: 'new' },
        { queue: 1, label: '학습', name: '학습 중', value: counts?.learning ?? queued.learningCount ?? 0, tone: 'learn' },
        { queue: 2, label: '복습', name: '복습', value: counts?.reviews ?? queued.reviewCount ?? 0, tone: 'review' },
      ]
    : [];
  // QueuedCards.Queue: 0 new, 1 learning, 2 review.
  const activeCountQueue: number = flow && activeCard?.card?.queue === 3 ? 2 : activeQueue;

  const flagLabel = FLAG_OPTIONS.find((f) => f.flag === activeFlag)?.label ?? '깃발 없음';
  const focusRoundStats = onBreak ? session.focusRoundStats() : null;

  // Answer-button hints: the first key bound to each action (none when unbound).
  const keyHint = (action: StudyActionId): string => {
    const first = keyBindings[action]?.[0];
    return first ? tokenLabel(first) : '';
  };

  // The grade buttons come up where 정답 보기 was. A quick second tap there is a grade the owner
  // means. Only the touch that opened the answer is dropped, before anything else runs.
  const rateTap = (event: React.MouseEvent, rating: anki.Rating) => {
    const press = barPressRef.current;
    barPressRef.current = null;
    if (event.detail > 0 && !ownPress(press, event.currentTarget.parentElement)) return;
    void handleRate(rating);
  };

  useLayoutEffect(() => {
    if (frameVisible && !onBreak && showAnswer && !answering) timings.buttons();
  }, [frameVisible, onBreak, showAnswer, answering]);

  const renderRateButton = (
    rating: anki.Rating,
    tone: 'again' | 'hard' | 'good' | 'easy',
    label: string,
    hint: string,
    interval: string | undefined
  ) => (
    <button
      type="button"
      className={`amgi-rate-btn amgi-rate-${tone}`}
      disabled={answering}
      onClick={(event) => rateTap(event, rating)}
    >
      <span className="amgi-rate-label">{label}</span>
      {showIntervals && interval && <span className="amgi-rate-ivl tabular">{interval}</span>}
      {hint && (
        <span className="amgi-rate-key" aria-hidden="true">
          {hint}
        </span>
      )}
    </button>
  );

  const { dir: swipeDir, ready: swipeReady } = swipeState;

  const currentDeckIdForActions = activeCard?.card?.deckId
    ? anki.toNumber(activeCard.card.deckId)
    : deckId;

  const completedToday = todayStats.answerCount > 0 || sessionStats.answered > 0;
  const congratsStreak = homeStreak?.studiedToday ? homeStreak : null;
  const summary = sessionStats.answered > 0 && (
    <div className="amgi-card amgi-study-summary-card" aria-label="이번 세션 요약">
      <div className="amgi-study-summary-grid">
        <div className="amgi-study-summary-cell">
          <span className="amgi-study-summary-val tabular">
            {sessionStats.answered}장
          </span>
          <span className="amgi-study-summary-lbl">이번 세션</span>
        </div>
        <div className="amgi-study-summary-cell">
          <span className="amgi-study-summary-val tabular">
            {sessionStats.accuracy}%
          </span>
          <span className="amgi-study-summary-lbl">정답률</span>
        </div>
        <div className="amgi-study-summary-cell">
          <span className="amgi-study-summary-val tabular">
            {formatAvgSecsKo(sessionStats.avgMs)}
          </span>
          <span className="amgi-study-summary-lbl">평균 시간</span>
        </div>
        <div className="amgi-study-summary-cell">
          <span className="amgi-study-summary-val tabular">
            {sessionStats.maxCombo > 0 ? `${sessionStats.maxCombo}연속` : '—'}
          </span>
          <span className="amgi-study-summary-lbl">최고 연속</span>
        </div>
      </div>
      {congratsStreak && (
        <div className="amgi-study-summary-streak">
          <span className="tabular">
            현재{' '}
            <strong>
              {congratsStreak.days}
              {congratsStreak.capped ? '+' : ''}일
            </strong>{' '}
            연속 학습 중
          </span>
        </div>
      )}
    </div>
  );

  return (
    <div className={`amgi-study-screen ${quickSettingsOpen ? 'is-tuning' : ''}`}>
      <header className="amgi-study-topbar">
        <button
          type="button"
          className="amgi-btn amgi-btn-ghost amgi-btn-icon amgi-study-top-btn"
          aria-label="학습 끝내기"
          title="학습 끝내기"
          onClick={leaveStudy}
        >
          <IconClose size={24} strokeWidth={2.4} />
        </button>

        <div className="amgi-study-progress-slot">
          {activeCard && queued && (
            <div
              className="amgi-progress amgi-study-progress"
              role="progressbar"
              aria-label={flow ? copy['jlpt.today.start'] : '이번 학습에서 맞힌 카드'}
              aria-valuetext={progressLabel}
              title={progressLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPct}
            >
              <div className="amgi-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
          )}
        </div>

        {activeCard && (
          <span className="amgi-study-counts amgi-study-goal-count tabular" aria-hidden="true">
            {done}/{goal}
          </span>
        )}

        {activeCard && (
          <button
            type="button"
            className="amgi-btn amgi-btn-ghost amgi-btn-icon amgi-study-top-btn"
            aria-label="화면 및 학습 빠른 설정"
            title="화면 및 학습 빠른 설정 (Aa)"
            disabled={onBreak}
            onClick={() => setQuickSettingsOpen(true)}
          >
            <IconTextSize size={22} strokeWidth={2.2} />
          </button>
        )}

        <button
          type="button"
          className="amgi-btn amgi-btn-ghost amgi-btn-icon amgi-study-top-btn"
          aria-label="되돌리기"
          title="되돌리기 (Ctrl+Z)"
          disabled={!canUndo || answering || onBreak}
          onClick={() => void handleUndo()}
        >
          <IconUndo size={22} strokeWidth={2.2} />
        </button>

        {activeCard && (
          <button
            type="button"
            className="amgi-btn amgi-btn-ghost amgi-btn-icon amgi-study-top-btn"
            aria-label="학습 메뉴"
            title="학습 메뉴"
            disabled={onBreak}
            onClick={() => setOverflowOpen(true)}
          >
            <IconMore size={22} strokeWidth={2.2} />
          </button>
        )}
      </header>

      {activeCard && !loading && !error && (
        <div className="amgi-study-info">
          <div className="amgi-study-info-left">
            <span className="amgi-study-deck-name">{deckName}</span>
            {pomodoro && !onBreak && (
              <button
                type="button"
                className="amgi-study-pomodoro compact tabular"
                data-compact="true"
                onClick={() => setPomodoroSheetOpen(true)}
                aria-label={
                  pomodoro.phase === 'breakDue'
                    ? '뽀모도로 설정 열기: 이 카드 다음에 쉬는 시간'
                    : `뽀모도로 설정 열기: 쉬는 시간까지 ${pomodoro.minutesLeft}분`
                }
              >
                <IconClock size={13} strokeWidth={2.4} />
                <span>{pomodoro.phase === 'breakDue' ? '곧 휴식' : `${pomodoro.minutesLeft}분`}</span>
              </button>
            )}
          </div>

          <div className="amgi-study-info-right">
            {estimatedRemainingLabel && !onBreak && (
              <span
                className="amgi-study-eta tabular"
                aria-label={`남은 예상 시간 ${estimatedRemainingLabel}`}
              >
                {estimatedRemainingLabel}
              </span>
            )}
            {queued && showRemainingCounts && (
              <span className="amgi-study-counts tabular" aria-label="남은 카드 수">
                {queueCounts.map((c, i) => (
                  <React.Fragment key={c.queue}>
                    {i > 0 && (
                      <span className="amgi-study-count-sep" aria-hidden="true">
                        ·
                      </span>
                    )}
                    <span
                      title={c.name}
                      aria-label={`${c.name} ${c.value}장${activeCountQueue === c.queue ? ' (지금 카드)' : ''}`}
                      className={`amgi-study-count amgi-study-count--${c.tone} ${
                        activeCountQueue === c.queue ? 'is-current' : ''
                      } ${c.value === 0 ? 'is-zero' : ''}`}
                    >
                      <span className="amgi-study-count-label">{c.label}</span>
                      {c.value}
                    </span>
                  </React.Fragment>
                ))}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Main Content Area: Loading / Error / Pomodoro Break / Congrats / Card Stage */}
      {loading || (loop && !activeCard && (answering || (prepared && reviewerMode === 'jlpt'))) ? (
        <LoadingState fill label="카드를 불러오는 중…" />
      ) : error ? (
        <div className="amgi-study-congrats-wrap">
          <div className="amgi-study-error-box">
            <ErrorState
              title="학습 화면을 불러오지 못했습니다"
              message={error}
              onRetry={() => {
                timings.first('more');
                deckObjCacheRef.current = null;
                ankiPrefsCacheRef.current = null;
                setLoading(true);
                void loadQueueAndActiveCard(false, 'reset', undefined, {
                  forceMetaRefresh: true, afterTap: true,
                });
              }}
            />
          </div>
        </div>
      ) : flow && !activeCard ? (
        <React.Suspense fallback={null}>
          <TodayEnd flow={flow} leave={endToday} summary={summary} />
        </React.Suspense>
      ) : loop && !activeCard ? (
        <React.Suspense fallback={null}>
          <ReviewEnd deckId={deckId} leave={leaveStudy}
            atNew={reviewerMode === 'jlpt-review' && !!waitingAtNew && !!queued?.reviewCount}
            capReached={reviewerMode === 'jlpt' && session.capReached} resume={async work => {
              if (answeringRef.current) return false;
              setReviewerMode(work ? 'jlpt' : 'jlpt-review');
              newCutoff.current = work?.cutoff ?? null;
              reviewBatch.current = work ? null : new ReviewBatch();
              if (work) {
                session.startNew(work.cap, work.cutoff, collectionVersion);
                setLoading(true);
              } else if (!session.capReached) session.stopNew();
              const result = await loadQueueAndActiveCard(true, 'reset', undefined, { expandGoal: !!work, afterTap: true });
              return !work && result === 'stopped';
            }} />
        </React.Suspense>
      ) : pomodoro && onBreak && activeCard && prepared ? (
        <div className="amgi-study-congrats-wrap">
          <div className="amgi-study-break" role="status" aria-live="polite">
            <span className="amgi-study-break-icon" aria-hidden="true">
              <IconClock size={36} strokeWidth={2.2} />
            </span>
            <p className="amgi-study-break-title">
              {pomodoro.phase === 'break' ? '잠시 쉬어 갈까요?' : '쉬는 시간이 끝났어요'}
            </p>
            <p className="amgi-study-break-text tabular">
              {pomodoro.phase === 'break'
                ? `${pomodoroPrefs.focusMin}분 집중했어요 · 휴식 ${pomodoro.minutesLeft}분 남음`
                : '준비되시면 다음 집중을 시작하세요.'}
            </p>

            {focusRoundStats && focusRoundStats.answered > 0 && (
              <div className="amgi-study-congrats-chips tabular">
                <span className="amgi-chip amgi-chip-review">
                  이번 집중 {focusRoundStats.answered}장
                </span>
                <span className="amgi-chip amgi-chip-new">
                  정답률 {focusRoundStats.accuracy}%
                </span>
              </div>
            )}

            <div className="amgi-study-break-actions">
              <button
                type="button"
                className={`amgi-btn amgi-btn-lg ${
                  pomodoro.phase === 'break' ? 'amgi-btn-secondary' : 'amgi-btn-primary'
                }`}
                onClick={() => {
                  session.markFocusRoundStart();
                  pomodoro.restart();
                }}
              >
                {pomodoro.phase === 'break' ? '쉬지 않고 계속' : '다시 시작'}
              </button>
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-btn-lg"
                onClick={() => pomodoro.extendFocus(5)}
              >
                +5분 더 집중
              </button>
              <button
                type="button"
                className="amgi-btn amgi-btn-ghost amgi-btn-lg"
                onClick={leaveStudy}
              >
                학습 끝내기
              </button>
            </div>
          </div>
        </div>
      ) : !activeCard || !prepared ? (
        <div className="amgi-study-congrats-wrap">
          <div className="amgi-study-congrats">
            <div className="amgi-study-congrats-heading">
              <span
                className={`amgi-study-congrats-check ${isEmptyDeck ? 'is-empty' : ''}`}
                aria-hidden="true"
              >
                {isEmptyDeck ? (
                  <IconDeck size={48} strokeWidth={2.4} />
                ) : (
                  <IconCheck size={52} strokeWidth={3.2} />
                )}
              </span>

              <h2 className="amgi-study-congrats-title">
                {congratsData?.isFilteredDeck && !waitSecsLeft ? '맞춤 학습 완료!'
                  : completionTitle(isEmptyDeck, completedToday, waitSecsLeft > 0, Boolean(nextDueDeck))}
              </h2>

              <p className="amgi-study-congrats-text">
                {isEmptyDeck
                  ? `${deckName} 덱에 첫 노트를 추가해서 학습을 시작해 보세요.`
                  : waitSecsLeft > 0
                    ? '잠시 후 이 덱에 학습할 카드가 있어요.'
                    : congratsData?.isFilteredDeck
                      ? '지금 이 조건으로 풀 수 있는 카드를 모두 마쳤어요.'
                      : completedToday
                        ? nextDueDeck ? `${deckName} 덱을 마쳤어요. 다음 덱도 이어서 해볼까요?` : '오늘 예정된 카드를 모두 마쳤어요.'
                        : `${deckName} 덱에 지금 복습할 카드가 없어요.`}
              </p>
            </div>

            {summary}

            {todayStats.answerCount > 0 && (
              <p className="amgi-study-day-total tabular">
                이 덱에서 오늘 {todayStats.answerCount.toLocaleString()}장 · {formatDurationKo(todayStats.answerMillis)}
              </p>
            )}

            {waitSecsLeft > 0 && (
              <p className="amgi-study-congrats-wait tabular" aria-live="polite">
                다음 학습 카드가 <strong>{formatCountdownKo(waitSecsLeft)}</strong> 뒤에 자동으로 열립니다.
              </p>
            )}

            {(congratsData?.haveSchedBuried || congratsData?.haveUserBuried) && (
              <button
                type="button"
                className="amgi-btn amgi-btn-ghost amgi-btn-sm amgi-study-unbury-btn"
                onClick={() => {
                  timings.first('more');
                  void anki
                    .unburyDeck(deckId, anki.UnburyDeckMode.ALL)
                    .then(() => {
                      markLocalActivity();
                      return loadQueueAndActiveCard(false, 'reset', undefined, {
                        expandGoal: true, afterTap: true,
                      });
                    })
                    .catch((err) => {
                      timings.cancel('F', true);
                      showToast(
                        studyErrorText(err, '미룬 카드를 되돌리지 못했습니다.'),
                        'error'
                      );
                    });
                }}
              >
                {copy['study.unbury']}
              </button>
            )}

            <div className="amgi-study-congrats-actions">
              {reviewerMode !== 'regular' ?
                <button type="button" className="amgi-btn amgi-btn-primary" onClick={leaveStudy}>오늘의 JLPT로</button>
                : isEmptyDeck ? (
                <>
                  <button
                    type="button"
                    className="amgi-btn amgi-btn-primary amgi-btn-lg amgi-btn-block"
                    onClick={() => navigate(`#/note/new?deck=${deckId}`)}
                  >
                    <IconPlus size={20} />
                    <span>노트 추가</span>
                  </button>
                  <button
                    type="button"
                    className="amgi-btn amgi-btn-secondary amgi-btn-lg amgi-btn-block"
                    onClick={() => {
                      resetSessionProgress(deckId);
                      navigate('#/decks');
                    }}
                  >
                    덱 목록으로
                  </button>
                </>
              ) : (
                <>
                  {!congratsData?.isFilteredDeck && sessionStats.missedCardIds.size > 0 && (
                    <button
                      type="button"
                      className="amgi-btn amgi-btn-blue amgi-btn-lg amgi-btn-block"
                      disabled={busyModal}
                      onClick={() => void handleReviewMissedNow()}
                    >
                      <IconRefresh size={20} />
                      <span className="tabular">
                        오늘 틀린 카드 다시 보기
                      </span>
                    </button>
                  )}

                  {nextDueDeck && (
                    <button
                      type="button"
                      className="amgi-btn amgi-btn-primary amgi-btn-lg amgi-btn-block amgi-study-next-deck-btn"
                      onClick={() => {
                        timings.first('deck');
                        resetSessionProgress(deckId);
                        window.location.replace(studyPath(nextDueDeck.deckId, reviewerMode));
                      }}
                    >
                      <span className="amgi-study-next-deck-label">
                        다음 덱 바로 학습 · {nextDueDeck.name}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    className={`amgi-btn ${
                      nextDueDeck ? 'amgi-btn-secondary' : 'amgi-btn-primary'
                    } amgi-btn-lg amgi-btn-block`}
                    onClick={() => {
                      resetSessionProgress(deckId);
                      navigate('#/decks');
                    }}
                  >
                    덱 목록으로
                  </button>

                  <button
                    type="button"
                    className="amgi-btn amgi-btn-secondary amgi-btn-lg amgi-btn-block"
                    disabled={busyModal}
                    onClick={() => congratsData?.isFilteredDeck ? void rebuildPractice() : setCustomOpen(true)}
                  >
                    <IconSpark size={20} />
                    <span>{congratsData?.isFilteredDeck ? '같은 조건으로 다시 풀기' : '맞춤 학습'}</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {(emptyFrame || (frameVisible && !onBreak)) && (
          <main className="amgi-study-stage" style={emptyFrame ? { display: 'none' } : undefined}>
            <div
              ref={cardStageRef}
              className={`amgi-card amgi-study-card ${activeFlag > 0 ? 'has-flag' : ''} ${
                swipeDir === 'left'
                  ? 'is-swiping-left'
                  : swipeDir === 'right'
                    ? 'is-swiping-right'
                    : ''
              }`}
            >
              {activeFlag > 0 && !isEink && (
                <div
                  className={`amgi-study-flag-stripe amgi-study-flag-stripe-${activeFlag}`}
                  aria-hidden="true"
                />
              )}

              <div className="amgi-study-card-badges">
                <span className="amgi-study-side">{showAnswer ? '정답' : '문제'}</span>

                <button
                  type="button"
                  className="amgi-study-redraw compact"
                  data-compact="true"
                  title={copy['study.redraw.title']}
                  disabled={answering || redraw === 'running'}
                  onClick={(event) => {
                    // Space and 1-4 must go on to the card, not press this again.
                    event.currentTarget.blur();
                    redrawCard();
                  }}
                >
                  <IconRefresh size={16} strokeWidth={2.4} aria-hidden="true" />
                  <span>{copy['study.redraw.label']}</span>
                </button>

                {canScrollDown && !whiteboardOpen && (
                  <button
                    type="button"
                    className="amgi-study-scroll-hint compact"
                    data-compact="true"
                    aria-label="아래 내용 보기"
                    onClick={() => cardFrameRef.current?.scrollCard('down', false)}
                  >
                    ↓<span>아래 보기</span>
                  </button>
                )}

                {/* Recall time and the one-tap note tools, far from the grade buttons */}
                  <div className="amgi-study-card-top-right">
                    <span ref={timerBadgeRef} className="amgi-study-timer tabular" role="timer">
                      {showAnswer ? (
                        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                          <path d="M5 3v10M11 3v10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                        </svg>
                      ) : <IconClock size={14} aria-hidden="true" />}
                      <span ref={timerSpanRef} />
                    </span>

                    {activeFlag > 0 && (
                      <button
                        type="button"
                        className="amgi-study-badge-btn amgi-study-flag-btn compact"
                        data-compact="true"
                        aria-label={`${flagLabel} 깃발 변경`}
                        title={`${flagLabel} 깃발 변경`}
                        onClick={() => setFlagPickerOpen(true)}
                      >
                        <span className={`amgi-flag-badge amgi-flag-${activeFlag}`}>
                          {activeFlag}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      className={`amgi-study-badge-btn ${isMarked ? 'amgi-study-mark' : ''} compact`}
                      data-compact="true"
                      aria-label="별표 표시"
                      aria-pressed={isMarked}
                      title="별표 표시"
                      disabled={answering}
                      onClick={(event) => {
                        event.currentTarget.blur();
                        void handleToggleMark();
                      }}
                    >
                      <IconStar size={20} strokeWidth={2.2} />
                    </button>

                    <button
                      type="button"
                      className="amgi-study-badge-btn compact"
                      data-compact="true"
                      aria-label="노트 편집"
                      title="노트 편집"
                      onClick={openEditor}
                    >
                      <IconEdit size={20} strokeWidth={2.2} />
                    </button>
                  </div>
              </div>

              {/* Swipe-to-grade overlay pill (non-eink answer side only) */}
              {swipeDir && (
                <div
                  ref={swipeOverlayRef}
                  className={`amgi-study-swipe-overlay amgi-study-swipe-${swipeDir} ${
                    swipeReady ? 'is-ready' : ''
                  }`}
                  style={{
                    opacity: Math.min(1, Math.max(0.25, Math.abs(swipeDxRef.current) / 68)),
                  }}
                  aria-hidden="true"
                >
                  <span className="amgi-study-swipe-pill">
                    {swipeDir === 'left'
                      ? twoButtonMode
                        ? '← 모름'
                        : '← 다시'
                      : twoButtonMode
                        ? '암기 완료 →'
                        : '알맞음 →'}
                  </span>
                </div>
              )}

              {controls}
              <div className="amgi-study-frame-wrap">
                {redraw === 'failed' && (
                  <p className="amgi-study-redraw-failed" role="alert">{copy['study.redraw.failed']}</p>
                )}
                <CardFrame
                  key={frameAttempt}
                  ref={cardFrameRef}
                  theme={resolvedTheme}
                  fontScale={fontScale}
                  lineHeight={lineHeight}
                  tapToFlip={!showAnswer && tapToFlip}
                  hanjaEnabled={hanjaEnabled}
                  swipeEnabled={canSwipeNow}
                  bottomInset={frameBottomInset}
                  measureStudy
                  onFrameReady={handleFrameReady}
                  onRendered={handleCardRendered}
                  onCardTap={handleCardTap}
                  onPlaySound={handlePlaySoundTag}
                  onTypeAnsSubmit={handleTypeAnsSubmit}
                  onHanjaLookup={handleHanjaLookup}
                  onBridgeCommand={handleBridgeCommand}
                  onKey={handleKeyboardShortcut}
                  onInputFocusChange={setCardInputFocused}
                  onScrollStateChange={setCanScrollDown}
                  onSwipeProgress={handleSwipeProgress}
                  onSwipe={handleSwipe}
                />
              </div>

              {/* Bottom floating pills: Audio replay/stop and Speed Focus nudge */}
              {(currentSideAvTags.length > 0 || (speedFocusTriggered && !showAnswer)) && (
                <div className="amgi-study-card-pills">
                  {currentSideAvTags.length > 0 && (
                    <button
                      type="button"
                      className={`amgi-study-pill amgi-study-pill-audio ${isAudioPlaying ? 'is-playing' : ''}`}
                      aria-label={isAudioPlaying ? '오디오 중지' : '오디오 다시 듣기'}
                      onClick={() => {
                        if (isAudioPlaying) stopAudio();
                        else handleReplayAudio();
                      }}
                    >
                      {isAudioPlaying ? (
                        <IconVolumeOff size={18} strokeWidth={2.2} />
                      ) : (
                        <IconVolume size={18} strokeWidth={2.2} />
                      )}
                      <span>{isAudioPlaying ? '재생 중 · 중지' : '다시 듣기'}</span>
                    </button>
                  )}

                  {speedFocusTriggered && !showAnswer && (
                    <button
                      type="button"
                      className="amgi-study-pill amgi-study-pill-nudge"
                      onClick={() => handleShowAnswer()}
                    >
                      <IconZap size={16} strokeWidth={2.2} />
                      <span>정답을 확인해 볼까요?</span>
                    </button>
                  )}
                </div>
              )}

              {prepared && <WhiteboardOverlay
                ref={whiteboardRef}
                open={whiteboardOpen}
                cardKey={prepared.cardId}
                theme={resolvedTheme}
                penOnly={whiteboardPenOnly}
                onPenOnlyChange={handleWhiteboardPenOnlyChange}
                showGrid={whiteboardGrid}
                onShowGridChange={handleWhiteboardShowGridChange}
                onClose={handleWhiteboardClose}
              />}
            </div>
          </main>
      )}

      {/* Bottom answer bar */}
      {frameVisible && !onBreak && (
          <footer className="amgi-answer-bar"
            onPointerUpCapture={(event) => { barLiftRef.current = { at: event.timeStamp, x: event.clientX, y: event.clientY }; }}
            onPointerDownCapture={(event) => {
              const lift = barLiftRef.current;
              const near = Math.hypot(event.clientX - lift.x, event.clientY - lift.y) < BOUNCE_PX;
              barPressRef.current = { on: (event.target as Element).closest('.amgi-answer-bar-inner > *'),
                gap: near ? event.timeStamp - lift.at : Infinity, sinceAuto: event.timeStamp - autoShownAtRef.current };
            }}>
            <div className="amgi-answer-bar-inner">
              {!showAnswer ? (
                <button
                  type="button"
                  className="amgi-btn amgi-btn-primary amgi-btn-lg amgi-btn-block amgi-show-answer-btn"
                  onPointerDown={() => { earlyPressRef.current = justOpened(); }}
                  onClick={() => {
                    const early = earlyPressRef.current;
                    earlyPressRef.current = false;
                    if (!early) void handleShowAnswer();
                  }}
                >
                  <span>정답 보기</span>
                  {keyHint('showOrGood') && (
                    <span className="amgi-show-answer-key" aria-hidden="true">
                      {keyHint('showOrGood')}
                    </span>
                  )}
                </button>
              ) : twoButtonMode ? (
                <div className={`amgi-rate-grid-2 ${leftHandedMode ? 'is-left-handed' : ''}`}>
                  {renderRateButton(anki.Rating.AGAIN, 'again', '모름', keyHint('again'), intervals[0])}
                  {renderRateButton(
                    anki.Rating.GOOD,
                    'good',
                    '암기 완료',
                    keyHint('good') || keyHint('hard'),
                    intervals[2]
                  )}
                </div>
              ) : (
                <div className="amgi-rate-grid-4">
                  {renderRateButton(anki.Rating.AGAIN, 'again', '다시', keyHint('again'), intervals[0])}
                  {renderRateButton(anki.Rating.HARD, 'hard', '어려움', keyHint('hard'), intervals[1])}
                  {renderRateButton(anki.Rating.GOOD, 'good', '알맞음', keyHint('good'), intervals[2])}
                  {renderRateButton(anki.Rating.EASY, 'easy', '쉬움', keyHint('easy'), intervals[3])}
                </div>
              )}
            </div>
          </footer>
      )}

      {/* In-Reviewer Quick Settings ("Aa") Sheet */}
      {quickSettingsOpen && (
        <StudyQuickSettingsSheet
          open
          onClose={() => setQuickSettingsOpen(false)}
        />
      )}

      {/* Pomodoro Quick Controls Sheet */}
      {pomodoroSheetOpen && (
      <SheetOrDialog
        open
        onClose={() => setPomodoroSheetOpen(false)}
        title="뽀모도로 집중 타이머"
        subtitle={
          pomodoro
            ? pomodoro.phase === 'breakDue'
              ? '이 카드 다음부터 쉬는 시간이에요'
              : `쉬는 시간까지 ${pomodoro.minutesLeft}분 남음`
            : '꺼짐'
        }
      >
        <div className="amgi-qs-body">
          <div className="amgi-card amgi-qs-card">
            <div className="amgi-qs-switch-row">
              <div className="amgi-qs-row-text">
                <span className="amgi-qs-label">뽀모도로 사용</span>
                <span className="amgi-qs-desc">집중 후 잠시 쉬며 리듬을 유지해요</span>
              </div>
              <Switch
                checked={pomodoroPrefs.enabled}
                onChange={() => togglePomodoro()}
                aria-label="뽀모도로 사용"
              />
            </div>

            <div className="amgi-qs-block">
              <span className="amgi-qs-label">집중 시간</span>
              <div className="amgi-pomo-choices" role="group" aria-label="집중 시간 선택">
                {FOCUS_MIN_CHOICES.map((min) => (
                  <button
                    key={min}
                    type="button"
                    className={`amgi-chip tabular ${pomodoroPrefs.focusMin === min ? 'is-active' : ''}`}
                    aria-pressed={pomodoroPrefs.focusMin === min}
                    onClick={() => void setPref(POMODORO_FOCUS_PREF, min)}
                  >
                    {min}분
                  </button>
                ))}
              </div>
            </div>

            <div className="amgi-qs-block">
              <span className="amgi-qs-label">휴식 시간</span>
              <div className="amgi-pomo-choices" role="group" aria-label="휴식 시간 선택">
                {BREAK_MIN_CHOICES.map((min) => (
                  <button
                    key={min}
                    type="button"
                    className={`amgi-chip tabular ${pomodoroPrefs.breakMin === min ? 'is-active' : ''}`}
                    aria-pressed={pomodoroPrefs.breakMin === min}
                    onClick={() => void setPref(POMODORO_BREAK_PREF, min)}
                  >
                    {min}분
                  </button>
                ))}
              </div>
            </div>
          </div>

          {pomodoro && (
            <div className="amgi-pomo-quick-actions">
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-btn-block"
                onClick={() => {
                  pomodoro.extendFocus(5);
                  setPomodoroSheetOpen(false);
                  showToast('집중 시간을 5분 늘렸어요.', 'info');
                }}
              >
                +5분 더 집중
              </button>
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-btn-block"
                onClick={() => {
                  setPomodoroSheetOpen(false);
                  pomodoro.takeBreakNow();
                }}
              >
                지금 쉬기
              </button>
              <button
                type="button"
                className="amgi-btn amgi-btn-ghost amgi-btn-block"
                onClick={() => {
                  session.markFocusRoundStart();
                  pomodoro.restart();
                  setPomodoroSheetOpen(false);
                  showToast('타이머를 처음부터 다시 시작해요.', 'info');
                }}
              >
                타이머 초기화
              </button>
            </div>
          )}
        </div>
      </SheetOrDialog>
      )}

      {/* Flag Picker Sheet */}
      {flagPickerOpen && (
      <SheetOrDialog
        open
        onClose={() => setFlagPickerOpen(false)}
        title="깃발 선택"
      >
        <div className="amgi-flag-list">
          {FLAG_OPTIONS.map((opt) => (
            <button
              key={opt.flag}
              type="button"
              className={`amgi-flag-option ${activeFlag === opt.flag ? 'active' : ''}`}
              onClick={() => void handleSetFlag(opt.flag)}
            >
              <span className="amgi-flag-option-left">
                {opt.flag === 0 ? (
                  <IconFlag size={18} />
                ) : (
                  <span className={`amgi-flag-badge amgi-flag-${opt.flag}`}>
                    {opt.flag}
                  </span>
                )}
                <span>{opt.label}</span>
              </span>
              <span className="amgi-flag-shortcut">{opt.shortcut}</span>
            </button>
          ))}
        </div>
      </SheetOrDialog>
      )}

      {/* Grouped Overflow Menu Sheet with Quick Actions Bar & 1-Tap Flag Dots */}
      {overflowOpen && (
      <SheetOrDialog
        open
        onClose={() => setOverflowOpen(false)}
        title="학습 도구"
        subtitle={deckName}
      >
        <div className="amgi-overflow-body">
          {/* Quick Actions Bar */}
          <div className="amgi-study-quick-bar" role="group" aria-label="자주 쓰는 도구">
            <button
              type="button"
              className="amgi-study-quick-tile"
              onClick={() => {
                setOverflowOpen(false);
                openEditor();
              }}
            >
              <IconEdit size={20} />
              <span>편집</span>
            </button>

            <button
              type="button"
              className={`amgi-study-quick-tile ${isMarked ? 'is-active' : ''}`}
              aria-pressed={isMarked}
              onClick={() => {
                setOverflowOpen(false);
                void handleToggleMark();
              }}
            >
              <IconStar size={20} />
              <span>{isMarked ? '별표 됨' : '별표'}</span>
            </button>

            <button
              type="button"
              className={`amgi-study-quick-tile ${whiteboardOpen ? 'is-active' : ''}`}
              aria-pressed={whiteboardOpen}
              onClick={() => {
                setOverflowOpen(false);
                setWhiteboardOpen((v) => !v);
              }}
            >
              <IconPen size={20} />
              <span>필기장</span>
            </button>

            <button
              type="button"
              className="amgi-study-quick-tile"
              onClick={() => {
                setOverflowOpen(false);
                stopAudio();
                navigate(`#/note/new?deck=${currentDeckIdForActions}`);
              }}
            >
              <IconPlus size={20} />
              <span>새 노트</span>
            </button>
          </div>

          {/* 1-Tap Flag Colour Dots */}
          <div className="amgi-study-quick-flags">
            <div className="amgi-study-quick-flags-head">
              <span>깃발 빠른 선택</span>
              <span className="amgi-study-quick-flags-cur">{flagLabel}</span>
            </div>
            <div className="amgi-study-flag-dots" role="group" aria-label="깃발 1탭 선택">
              {FLAG_OPTIONS.map((opt) => (
                <button
                  key={opt.flag}
                  type="button"
                  className={`amgi-study-flag-dot-btn ${activeFlag === opt.flag ? 'is-active' : ''}`}
                  aria-label={opt.flag === 0 ? '깃발 해제' : `${opt.label} 깃발`}
                  aria-pressed={activeFlag === opt.flag}
                  onClick={() => {
                    setOverflowOpen(false);
                    void handleSetFlag(opt.flag);
                  }}
                >
                  {opt.flag === 0 ? (
                    <span className="amgi-study-flag-none-dot" aria-hidden="true">
                      <IconClose size={14} strokeWidth={2.6} />
                    </span>
                  ) : (
                    <span className={`amgi-flag-badge amgi-flag-${opt.flag}`}>
                      {opt.flag}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          {/* Grouped Menu: Card Actions */}
          <div className="amgi-section-label">카드 관리</div>
          <div className="amgi-card amgi-card-list amgi-overflow-group">
            {canRedo && (
              <button
                type="button"
                className="amgi-action-item"
                onClick={() => {
                  setOverflowOpen(false);
                  void handleRedo();
                }}
              >
                <span className="amgi-action-item-icon" aria-hidden="true">
                  <IconRedo size={20} />
                </span>
                <span className="amgi-action-item-text">
                  <span>다시 실행</span>
                  <span className="amgi-action-item-desc">방금 되돌린 작업을 다시 적용합니다<span className="amgi-key-hint"> (Ctrl+Shift+Z)</span></span>
                </span>
              </button>
            )}

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                handleReplayAudio();
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconVolume size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>오디오 다시 재생</span>
                <span className="amgi-action-item-desc">지금 보이는 면의 소리를 다시 들려줍니다<span className="amgi-key-hint"> (R)</span></span>
              </span>
            </button>

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                void handleHide('buryCard');
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconEye size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>카드 내일로 미루기</span>
                <span className="amgi-action-item-desc">내일까지 이 카드를 건너뜁니다<span className="amgi-key-hint"> (-)</span></span>
              </span>
            </button>

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                void handleHide('buryNote');
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconEye size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>노트 내일로 미루기</span>
                <span className="amgi-action-item-desc">같은 노트의 다른 카드도 내일로 미룹니다<span className="amgi-key-hint"> (=)</span></span>
              </span>
            </button>

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                void handleHide('suspendCard');
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconPause size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>카드 일시중단</span>
                <span className="amgi-action-item-desc">직접 풀기 전까지 이 카드가 나오지 않습니다<span className="amgi-key-hint"> (@)</span></span>
              </span>
            </button>

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                void handleHide('suspendNote');
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconPause size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>노트 전체 일시중단</span>
                <span className="amgi-action-item-desc">이 노트에 속한 모든 카드를 일시중단합니다<span className="amgi-key-hint"> (!)</span></span>
              </span>
            </button>

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                void openForgetDialog();
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconRefresh size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>처음부터 다시</span>
                <span className="amgi-action-item-desc">이 카드를 새 카드 상태로 초기화합니다</span>
              </span>
            </button>

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                void openSetDueDialog();
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconDeck size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>복습 날짜 지정</span>
              </span>
            </button>

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                const cid = activeCard?.card?.id;
                if (cid !== undefined) setCardInfoId(anki.toNumber(cid));
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconSearch size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>카드 정보</span>
              </span>
            </button>
          </div>

          {/* Grouped Menu: Study Settings */}
          <div className="amgi-section-label">학습 환경</div>
          <div className="amgi-card amgi-card-list amgi-overflow-group">
            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                setQuickSettingsOpen(true);
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconTextSize size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>화면 및 학습 빠른 설정</span>
                <span className="amgi-action-item-desc">글자 크기 · 줄 간격 · 테마 · 소리 · 스와이프</span>
              </span>
            </button>

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                setPomodoroSheetOpen(true);
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconClock size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>{pomodoroPrefs.enabled ? '뽀모도로 타이머 설정' : '뽀모도로 타이머 켜기'}</span>
                <span className="amgi-action-item-desc">
                  {pomodoroPrefs.enabled
                    ? `켜짐 · ${pomodoroPrefs.focusMin}분 집중 / ${pomodoroPrefs.breakMin}분 휴식`
                    : `${pomodoroPrefs.focusMin}분 집중 · ${pomodoroPrefs.breakMin}분 휴식`}
                </span>
              </span>
            </button>

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                stopAudio();
                navigate(`#/deck-options/${currentDeckIdForActions}`);
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconSettings size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>덱 설정</span>
              </span>
            </button>

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                setShortcutsOpen(true);
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconKeyboard size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>키보드 단축키 안내</span>
              </span>
            </button>
          </div>

          {/* Destructive Action */}
          <div className="amgi-card amgi-card-list amgi-overflow-group amgi-overflow-danger-group">
            <button
              type="button"
              className="amgi-action-item amgi-action-item-danger"
              onClick={() => {
                setOverflowOpen(false);
                void openDeleteDialog();
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconTrash size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>노트 삭제</span>
              </span>
            </button>
          </div>
        </div>
      </SheetOrDialog>
      )}

      {/* Keyboard Shortcuts Guide Sheet: the current bindings by group */}
      {shortcutsOpen && (
      <SheetOrDialog
        open
        onClose={() => setShortcutsOpen(false)}
        title="학습 단축키"
        subtitle="설정 › 키보드·리모컨에서 바꿀 수 있어요"
        footer={
          <button
            type="button"
            className="amgi-btn amgi-btn-secondary"
            onClick={() => {
              setShortcutsOpen(false);
              stopAudio();
              navigate('#/settings/keys?from=study');
            }}
          >
            키 바꾸기
          </button>
        }
      >
        <div className="amgi-shortcut-grid">
          {STUDY_ACTION_GROUPS.map((group) => {
            const rows = group.actions.filter(
              (id) => (keyBindings[id] ?? []).length > 0 && !(twoButtonMode && id === 'easy')
            );
            if (rows.length === 0) return null;
            return (
              <React.Fragment key={group.id}>
                <div className="amgi-section-label">{group.label}</div>
                {rows.map((id) => (
                  <div key={id} className="amgi-shortcut-row">
                    <span>
                      {twoButtonMode && id === 'hard'
                        ? '어려움 (암기 완료)'
                        : studyActionFullLabel(id)}
                    </span>
                    <span style={HELP_KEYS_STYLE}>
                      {keyBindings[id].map((t) => (
                        <span key={t} className="amgi-kbd">
                          {tokenLabel(t)}
                        </span>
                      ))}
                    </span>
                  </div>
                ))}
              </React.Fragment>
            );
          })}
          <div className="amgi-section-label">고정</div>
          <div className="amgi-shortcut-row">
            <span>깃발 1~7 / 해제</span>
            <span className="amgi-kbd">Ctrl + 1~7 / Ctrl + 0</span>
          </div>
          <div className="amgi-shortcut-row">
            <span>닫기</span>
            <span className="amgi-kbd">Esc</span>
          </div>
        </div>
      </SheetOrDialog>
      )}

      {/* Forget Card Modal */}
      {forgetOpen && (
      <SheetOrDialog
        open
        onClose={() => {
          if (!busyModal) setForgetOpen(false);
        }}
        title="처음부터 다시 (새 카드로 되돌리기)"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busyModal}
              onClick={() => setForgetOpen(false)}
            >
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-primary"
              disabled={busyModal}
              onClick={() => void handleConfirmForget()}
            >
              {busyModal ? '적용 중...' : '처음부터 다시'}
            </button>
          </>
        }
      >
        <div className="amgi-modal-form">
          <div className="amgi-switch-row">
            <div>
              <div className="amgi-field-label">원래 위치로 복원</div>
              <div className="amgi-field-hint">새 카드 대기열의 기존 순서를 유지합니다</div>
            </div>
            <Switch
              checked={forgetRestorePos}
              onChange={setForgetRestorePos}
              aria-label="원래 위치로 복원"
            />
          </div>
          <div className="amgi-switch-row">
            <div>
              <div className="amgi-field-label">복습·실패 횟수 초기화</div>
              <div className="amgi-field-hint">누적 복습 기록 횟수를 0으로 초기화합니다</div>
            </div>
            <Switch
              checked={forgetResetCounts}
              onChange={setForgetResetCounts}
              aria-label="복습·실패 횟수 초기화"
            />
          </div>
        </div>
      </SheetOrDialog>
      )}

      {/* Set Due Date Modal */}
      {dueDialogOpen && (
      <SheetOrDialog
        open
        onClose={() => {
          if (!busyModal) setDueDialogOpen(false);
        }}
        title="복습 날짜 지정"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busyModal}
              onClick={() => setDueDialogOpen(false)}
            >
              취소
            </button>
            <button
              type="submit"
              form="amgi-set-due-form"
              className="amgi-btn amgi-btn-primary"
              disabled={busyModal}
            >
              {busyModal ? '저장 중...' : '적용'}
            </button>
          </>
        }
      >
        <form
          id="amgi-set-due-form"
          className="amgi-modal-form"
          onSubmit={(e) => { e.preventDefault(); void handleConfirmSetDue(); }}
        >
          <div className="amgi-field-group">
            <span className="amgi-field-label" id="set-due-days-label">며칠 뒤로 지정할까요?</span>
            <div className="amgi-due-choices" role="group" aria-labelledby="set-due-days-label">
              {DUE_CHOICES.map(([days, label]) => (
                <button key={days} type="button" className="amgi-chip" aria-pressed={dueDaysInput.trim() === days}
                  onClick={() => setDueDaysInput(days)}>{label}</button>
              ))}
            </div>
            <label className="amgi-field-label" htmlFor="set-due-days-input">{copy['study.due.custom']}</label>
            <input
              id="set-due-days-input"
              type="text"
              className="amgi-input tabular"
              // A phone keyboard would cover the choices.
              autoFocus={!window.matchMedia('(pointer: coarse)').matches}
              value={dueDaysInput}
              onChange={(e) => setDueDaysInput(e.target.value)}
            />
            <span className="amgi-field-hint">{copy['study.due.hint']}</span>
          </div>
        </form>
      </SheetOrDialog>
      )}

      {/* Delete Note Confirm Modal */}
      {deleteConfirmOpen && (
      <SheetOrDialog
        open
        onClose={() => {
          if (!busyModal) setDeleteConfirmOpen(false);
        }}
        title="노트 삭제"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busyModal}
              onClick={() => setDeleteConfirmOpen(false)}
            >
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-danger"
              disabled={busyModal}
              onClick={() => void handleConfirmDeleteNote()}
            >
              {busyModal ? '삭제 중...' : '삭제'}
            </button>
          </>
        }
      >
        <p className="amgi-prose amgi-sheet-text">
          이 노트(카드 <strong className="tabular">{deleteCardCount}장</strong>)를 삭제할까요?
          {' '}{copy[flow && !flow.first ? 'study.delete.today' : flow?.merging ? 'study.delete.synced' : 'study.delete.undo']}
        </p>
      </SheetOrDialog>
      )}

      {/* Card Info Modal */}
      {cardInfoId !== null && (
      <SheetOrDialog
        open
        onClose={() => setCardInfoId(null)}
        title="카드 정보"
        maxWidth={640}
      >
        <iframe
          className="amgi-cardinfo-frame"
          title="카드 정보"
          src={`/card-info/${cardInfoId}?theme=${encodeURIComponent(resolvedTheme)}`}
        />
      </SheetOrDialog>
      )}

      {customOpen && (
        <CustomStudySheet key={deckId} deckId={deckId} reviewerMode={reviewerMode}
          onClose={() => setCustomOpen(false)}
          onExpanded={async () => {
            deckObjCacheRef.current = null;
            await loadQueueAndActiveCard(false, 'reset', undefined, {
              forceMetaRefresh: true, expandGoal: true, afterTap: true,
            });
          }}
        />
      )}
    </div>
  );
};

export default StudyView;
