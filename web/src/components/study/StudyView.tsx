import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as anki from '../../anki';
import * as host from '../../host';
import { useApp } from '../../context/AppContext';
import { CardFrame, type CardFrameHandle } from '../shared/CardFrame';
import { WhiteboardOverlay, type WhiteboardOverlayHandle } from './WhiteboardOverlay';
import { StudyQuickSettingsSheet } from './StudyQuickSettingsSheet';
import {
  ErrorState,
  IconAward,
  IconCheck,
  IconClock,
  IconClose,
  IconDeck,
  IconEdit,
  IconEye,
  IconFlag,
  IconFlameFilled,
  IconKeyboard,
  IconMore,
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
  playStudySound,
  triggerHaptic,
  useHomeStreak,
  useToast,
} from '../../ui';
import {
  resolveAudioRate,
  resolveFontScale,
  resolveHaptics,
  resolveInterruptAudio,
  resolveKeepScreenOn,
  resolveLineHeight,
  resolveSoundEffects,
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
  computeCongratsStreak,
  findDeckTotalCards,
  findNextDueDeck,
  formatAvgSecsKo,
  formatCountdownKo,
  formatEstimatedRemainingKo,
  isComboMilestone,
  isMatureGraduation,
  stripSoundTags,
  type NextDueDeck,
} from './studyHelpers';
import './study.css';

export interface StudyViewProps {
  deckId: number;
}

interface PreparedCardData {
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

interface MicroFeedback {
  id: number;
  text: string;
  tone: 'good' | 'milestone' | 'mature';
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
const TYPEANS_REGEX = /\[\[type:((?:(?:cloze|nc):)*)([^\]]+)\]\]/gi;
const HAS_TYPEANS_TAG = /\[\[type:[^\]]+\]\]/i;
const HAS_TYPEANS_INPUT = /\bid\s*=\s*["']?typeans\b/i;
const HAS_AV_TAG = /\[(?:sound:|anki:tts|anki:play)/i;
const PLAY_TAG_REGEX = /\[anki:play:(q|a):(\d+)\]/g;

/** Minimum ms after starting platform TTS during which stopAudio() will still issue platformTtsStop(). */
const TTS_STOP_WINDOW_MS = 30_000;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Whether the question side of this card has a type-in-answer box. */
function frontHasTypeAnswer(data: { rawFront: string; qHtml: string }): boolean {
  return HAS_TYPEANS_TAG.test(data.rawFront) || HAS_TYPEANS_INPUT.test(data.qHtml);
}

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

function concatTemplateNodes(
  nodes: anki.RenderCardResponse['questionNodes'] | undefined
): string {
  if (!nodes || nodes.length === 0) return '';
  return nodes
    .map((n) => n.text ?? n.replacement?.currentText ?? '')
    .join('');
}

function replacePlayTags(html: string, hidePlayButtons: boolean): string {
  if (!html) return '';
  return html.replace(PLAY_TAG_REGEX, (_full, side: string, idx: string) => {
    if (hidePlayButtons) return '';
    return `<a class="replay-button soundLink tappable" href="#" data-myamgi-sound="${side}:${idx}" aria-label="오디오 재생"><svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="28"/><path d="M26 20 L46 32 L26 44 Z"/></svg></a>`;
  });
}

function replaceFrontTypeInput(html: string): string {
  return html.replace(
    TYPEANS_REGEX,
    '<input id="typeans" type="text" enterkeyhint="done" class="tappable" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="정답을 입력하세요..." />'
  );
}

function formatDurationKo(millis: number): string {
  const totalSecs = Math.max(0, Math.round(millis / 1000));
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

function ratingToIntervalIndex(rating: anki.Rating): number {
  switch (rating) {
    case anki.Rating.AGAIN:
      return 0;
    case anki.Rating.HARD:
      return 1;
    case anki.Rating.GOOD:
      return 2;
    case anki.Rating.EASY:
      return 3;
    default:
      return 2;
  }
}

type LoadMode = 'reset' | 'quiet';

function canUndoInStudy(
  status: { undo?: string | null; lastStep?: number | null } | null | undefined
): boolean {
  return Boolean(status?.undo) && !anki.isSelectDeckUndoStatus(status);
}

/**
 * Recovers an undone card when it was answered while the backend's study queue was dropped
 * (e.g. after a background sync + `refreshShownCard`). In Anki's Rust backend, answering
 * without an active queue records no queue snapshot on the undo entry, so `undo()` reverts
 * the card in SQLite but leaves the post-answer queue in memory pointing at the next card.
 * Only called when the undo stack is already empty so `resetStudyQueue()` loses no history.
 */
async function recoverUndoneCardInQueue(
  cardId: number,
  fetchLimit: number
): Promise<{ queued: anki.QueuedCards; undoStatus: anki.UndoStatus | null } | null> {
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
    anki.getQueuedCards(fetchLimit, false),
    anki.undoStatus().catch(() => null),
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
    anki.undoStatus().catch(() => null),
  ]);
  return {
    queued: withRestoredTopCard(rebuilt, freshCard, states),
    undoStatus: finalUndo ?? freshUndo,
  };
}

export const StudyView: React.FC<StudyViewProps> = ({ deckId }) => {
  const {
    info,
    prefs,
    setPref,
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
  const session = useMemo(() => getSessionProgress(deckId), [deckId]);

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
  const timerSpanRef = useRef<HTMLSpanElement | null>(null);
  const lastDisplayedSecsRef = useRef<number>(0);
  const frameReadyRef = useRef(false);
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
  const cardActiveMsRef = useRef<number>(0);
  const cardResumeAtRef = useRef<number | null>(Date.now());
  const speedFocusFiredRef = useRef<boolean>(false);

  // Tracks whether we had an active card in this session before reaching Congrats
  const hadActiveCardRef = useRef<boolean>(false);

  const feedbackTimerRef = useRef<number | null>(null);
  const feedbackSeqRef = useRef<number>(1);

  const deckConfigCacheRef = useRef<Map<number, Promise<anki.DeckConfig['config'] | null>>>(
    new Map()
  );
  const notetypeCacheRef = useRef<Map<number, Promise<anki.Notetype | null>>>(new Map());
  const preparedCacheRef = useRef<
    Map<
      number,
      { hidePlayBtns: boolean; intervalsStale?: boolean; result: Promise<PreparedCardData> }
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
  const [microFeedback, setMicroFeedback] = useState<MicroFeedback | null>(null);

  // Congrats state (when queue is empty)
  const [congratsData, setCongratsData] = useState<anki.CongratsInfoResponse | null>(null);
  const [todayStats, setTodayStats] = useState<{
    answerCount: number;
    answerMillis: number;
  }>({ answerCount: 0, answerMillis: 0 });
  // The backend's "studied N cards in M minutes today" sentence for the end-of-queue screen.
  const [studiedTodayText, setStudiedTodayText] = useState<string>('');
  const [deckTotalCards, setDeckTotalCards] = useState<number | null>(null);
  const [nextDueDeck, setNextDueDeck] = useState<NextDueDeck | null>(null);
  const [nextLearnTargetMs, setNextLearnTargetMs] = useState<number | null>(null);
  const [waitSecsLeft, setWaitSecsLeft] = useState<number>(0);
  const [celebrateCongrats, setCelebrateCongrats] = useState(false);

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
  const [customPreset, setCustomPreset] = useState<
    'newLimitDelta' | 'reviewLimitDelta' | 'forgotDays' | 'reviewAheadDays' | 'previewDays'
  >('newLimitDelta');
  const [customVal, setCustomVal] = useState('10');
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

  const showMicroFeedback = useCallback(
    (text: string, tone: MicroFeedback['tone']) => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      const id = feedbackSeqRef.current++;
      setMicroFeedback({ id, text, tone });
      feedbackTimerRef.current = window.setTimeout(() => {
        feedbackTimerRef.current = null;
        setMicroFeedback((cur) => (cur && cur.id === id ? null : cur));
      }, isEink ? 2400 : 1900);
    },
    [isEink]
  );

  const setShowAnswerSync = useCallback((value: boolean) => {
    showAnswerRef.current = value;
    setShowAnswer(value);
  }, []);

  const updateTimerDisplay = useCallback((secs: number, force = false) => {
    if (!force && secs === lastDisplayedSecsRef.current) return;
    lastDisplayedSecsRef.current = secs;
    const el = timerSpanRef.current;
    if (el) {
      el.textContent = `${secs}초`;
      el.setAttribute('aria-label', `이 카드를 본 시간 ${secs}초`);
    }
  }, []);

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

  const getCardElapsedMs = useCallback(() => {
    const running =
      cardResumeAtRef.current !== null
        ? Math.max(0, Date.now() - cardResumeAtRef.current)
        : 0;
    return cardActiveMsRef.current + running;
  }, []);

  const resetCardTimer = useCallback(() => {
    cardActiveMsRef.current = 0;
    const visible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
    cardResumeAtRef.current = visible ? Date.now() : null;
    speedFocusFiredRef.current = false;
    updateTimerDisplay(0, true);
    setSpeedFocusTriggered(false);
  }, [updateTimerDisplay]);

  // Unified preference resolvers from studyPrefs.ts
  const twoButtonMode = useMemo(() => resolveTwoButtonMode(prefs, info), [prefs, info]);
  const tapToFlip = useMemo(() => resolveTapToFlip(prefs), [prefs]);
  const swipeEnabled = useMemo(() => resolveSwipeGrading(prefs, info), [prefs, info]);
  const soundEnabled = useMemo(
    () => !isEink && resolveSoundEffects(prefs, info),
    [prefs, info, isEink]
  );
  const hapticsEnabled = useMemo(
    () => !isEink && resolveHaptics(prefs, info),
    [prefs, info, isEink]
  );
  const keepScreenOn = useMemo(() => resolveKeepScreenOn(prefs, info), [prefs, info]);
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
  const volumeKeysEnabled = useMemo(() => {
    if (typeof prefs['study.volumeKeys'] === 'boolean') {
      return prefs['study.volumeKeys'] as boolean;
    }
    return Boolean(info?.eink);
  }, [prefs, info?.eink]);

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

  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const hapticsEnabledRef = useRef(hapticsEnabled);
  hapticsEnabledRef.current = hapticsEnabled;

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
            await new Promise<void>((resolve) => {
              const audio = new Audio(
                `/media/${encodeURIComponent(tag.soundOrVideo!)}`
              );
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
          } else if (tag.tts) {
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
    [stopAudio]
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
      const nid = anki.toNumber(notetypeId);
      if (!nid) return null;
      const cached = notetypeCacheRef.current.get(nid);
      if (cached) return cached;
      const request = anki.getNotetype(nid).catch(() => {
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
      if (cached && cached.hidePlayBtns === hidePlayBtns) {
        if (!cached.intervalsStale) return cached.result;
        // Static rendered card fields (html/css/avTags/note/fields/deckConfig) are unchanged;
        // only recompute intervals when an answered card immediately reappears in the queue.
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
          intervalsStale: false,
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
        const cardDeckId = anki.toNumber(qCard.card?.deckId) || deckId;

        const [rendered, note, deckConfig, intervalsRaw] = await Promise.all([
          anki.renderExistingCard(cid, false, false),
          anki.getNote(noteId),
          getDeckConfigCached(cardDeckId),
          qCard.states
            ? anki.describeNextStates(qCard.states).catch(() => [])
            : Promise.resolve([]),
        ]);

        const rawFront = concatTemplateNodes(rendered.questionNodes);
        const rawBack = concatTemplateNodes(rendered.answerNodes);

        const [qAv, aAv, notetype] = await Promise.all([
          HAS_AV_TAG.test(rawFront)
            ? anki.extractAvTags(rawFront, true)
            : Promise.resolve({
                text: rawFront,
                avTags: [] as anki.ExtractAvTagsResponse['avTags'],
              }),
          HAS_AV_TAG.test(rawBack)
            ? anki.extractAvTags(rawBack, false)
            : Promise.resolve({
                text: rawBack,
                avTags: [] as anki.ExtractAvTagsResponse['avTags'],
              }),
          HAS_TYPEANS_TAG.test(rawBack) ? getNotetypeCached(note.notetypeId) : null,
        ]);

        const qHtml = replaceFrontTypeInput(
          replacePlayTags(qAv.text ?? '', hidePlayBtns)
        );
        const aHtmlTemplate = replacePlayTags(aAv.text ?? '', hidePlayBtns);
        const intervals = intervalsRaw.map(stripBidiIsolates);

        return {
          cardId: cid,
          rawFront,
          css: rendered.css ?? '',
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
      preparedCacheRef.current.set(cid, { hidePlayBtns, intervalsStale: false, result });
      try {
        return await result;
      } catch (err) {
        if (preparedCacheRef.current.get(cid)?.result === result) {
          preparedCacheRef.current.delete(cid);
        }
        throw err;
      }
    },
    [deckId, getDeckConfigCached, getNotetypeCached]
  );

  const sendFrontToFrame = useCallback(
    (data: PreparedCardData) => {
      lastAnswerPayloadRef.current = null;
      cardFrameRef.current?.render({
        side: 'question',
        bodyClass: 'card amgi-study-question',
        html: data.qHtml,
        preloadAnswerHtml: data.aHtmlTemplate,
        css: data.css,
        theme: resolvedTheme,
        fontScale,
        lineHeight,
        tapToFlip,
        hanjaEnabled,
        swipeEnabled: false,
        bottomInset: data.qAvTags.length > 0 ? 64 : 0,
      });
    },
    [resolvedTheme, fontScale, lineHeight, tapToFlip, hanjaEnabled]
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
      });
    },
    [resolvedTheme, fontScale, lineHeight, hanjaEnabled, swipeEnabled, isEink, whiteboardOpen]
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
        anki.undoStatus().catch(() => null),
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
        setCanUndo(canUndoInStudy(undoRes));
        setCanRedo(Boolean(undoRes.redo));
      }
      return true;
    },
    []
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
        expandGoal?: boolean;
        expectedTopCardId?: number;
        prefetchedQueued?: anki.QueuedCards;
      }
    ) => {
      const gen = ++loadGenRef.current;
      const isStale = () => gen !== loadGenRef.current;
      if (!preserveCurrentCache) {
        preparedCacheRef.current.clear();
      }
      try {
        const shownId = currentCardIdRef.current;
        if (mode === 'quiet' && shownId !== null) {
          const kept = await refreshShownCard(shownId, isStale);
          if (kept || isStale()) return;
        }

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
            anki.getStudyDeck(deckId),
            anki.getPreferences().catch(() => null),
          ]);
          if (isStale()) return;
          deckObj = fetchedDeck;
          prefsRes = fetchedPrefs;
          deckObjCacheRef.current = { deckId, deck: deckObj };
          if (prefsRes) {
            ankiPrefsCacheRef.current = prefsRes;
          }
        }

        const fetchLimit = info?.eink ? 2 : 3;
        const [initialQRes, initialUndoRes] = await Promise.all([
          opts?.prefetchedQueued
            ? Promise.resolve(opts.prefetchedQueued)
            : anki.getQueuedCards(fetchLimit, false),
          knownUndoStatus === undefined ? anki.undoStatus().catch(() => null) : knownUndoStatus,
        ]);
        if (isStale()) return;

        let qRes = initialQRes;
        let undoRes = initialUndoRes;
        const expectedId = opts?.expectedTopCardId;
        const topId =
          qRes.cards?.[0]?.card?.id !== undefined ? anki.toNumber(qRes.cards[0].card.id) : null;
        if (expectedId !== undefined && topId !== expectedId && !undoRes?.undo) {
          const recovered = await recoverUndoneCardInQueue(expectedId, fetchLimit).catch(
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
          setDeckName(shortTitle);
          setAnkiPrefs(prefsRes);
          setQueued(qRes);
          setCanUndo(canUndoInStudy(undoRes));
          setCanRedo(Boolean(undoRes?.redo));
        };

        const cards = qRes.cards ?? [];
        const queueRemaining =
          (qRes.newCount ?? 0) + (qRes.learningCount ?? 0) + (qRes.reviewCount ?? 0);
        if (opts?.expandGoal) {
          session.updateGoal(queueRemaining);
        } else {
          session.start(queueRemaining);
        }
        syncSessionState();

        if (cards.length === 0) {
          const [cg, g, studied, tree] = await Promise.all([
            anki.congratsInfo().catch(() => null),
            anki
              .graphs(deckObj.name ? anki.buildSearchTerm('deck', deckObj.name) : '', 1)
              .catch(() => null),
            anki.studiedToday().catch(() => ''),
            anki.deckTree().catch(() => null),
          ]);
          if (isStale()) return;
          applyCommon();
          const completedNow = hadActiveCardRef.current && session.stats().answered > 0;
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
          setStudiedTodayText(studied);
          setDeckTotalCards(findDeckTotalCards(tree, deckId));
          setNextDueDeck(findNextDueDeck(tree, deckId));
          setTodayStats({
            answerCount: g?.today?.answerCount ?? 0,
            answerMillis: g?.today?.answerMillis ?? 0,
          });
          const secsWait = cg?.secsUntilNextLearn ?? 0;
          if (secsWait > 0) {
            setNextLearnTargetMs(Date.now() + secsWait * 1000);
            setWaitSecsLeft(secsWait);
          } else {
            setNextLearnTargetMs(null);
            setWaitSecsLeft(0);
          }
          setCelebrateCongrats(completedNow && !isEinkRef.current);
          if (completedNow) {
            playStudySound('complete', { enabled: soundEnabledRef.current });
            triggerHaptic('complete', hapticsEnabledRef.current);
          }
          setLoading(false);
          return;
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

        applyCommon();
        hadActiveCardRef.current = true;
        currentCardIdRef.current = firstId;
        shownCardRef.current = firstCard.card ?? null;
        lastAnswerPayloadRef.current = null;
        revealingRef.current = false;
        setPrepared(firstPrepared);
        setShowAnswerSync(false);
        resetSwipeVisual();
        setCanScrollDown(false);
        setNextLearnTargetMs(null);
        setWaitSecsLeft(0);
        setCelebrateCongrats(false);
        setActiveFlag((firstCard.card?.flags ?? 0) & 0b111);
        setIsMarked((firstPrepared.note.tags ?? []).includes('marked'));
        resetCardTimer();
        setLoading(false);

        // Send question immediately if iframe ready
        if (frameReadyRef.current) {
          sendFrontToFrame(firstPrepared);
        }

        // Auto-play front audio if allowed
        const deckDisableAutoplay = Boolean(firstPrepared.deckConfig?.disableAutoplay);
        if (autoPlayAudio && !deckDisableAutoplay && firstPrepared.qAvTags.length > 0) {
          void playAvTagList(firstPrepared.qAvTags);
        }

        // Background pre-render next 1-2 cards
        for (let i = 1; i < cards.length; i++) {
          void prepareQueuedCard(cards[i], hidePlayBtns).catch(() => undefined);
        }
      } catch (err) {
        if (isStale()) return;
        const message =
          err instanceof Error ? err.message : '학습 카드를 불러오지 못했습니다.';
        if (mode === 'quiet' && currentCardIdRef.current !== null) {
          // Keep the card on screen; a background refresh failing is not fatal.
          showToast(message, 'error');
          return;
        }
        setError(message);
        setLoading(false);
      }
    },
    [
      deckId,
      info?.eink,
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
  const loadedDeckIdRef = useRef<number | null>(null);
  const loadedVersionRef = useRef(collectionVersion);
  useEffect(() => {
    if (loadedDeckIdRef.current !== deckId) {
      deckConfigCacheRef.current.clear();
      notetypeCacheRef.current.clear();
      deckObjCacheRef.current = null;
      ankiPrefsCacheRef.current = null;
      loadedVersionRef.current = collectionVersion;
      loadedDeckIdRef.current = deckId;
      hadActiveCardRef.current = false;
      const snap = session.snapshot();
      if (snap.goal > 0 && snap.passed >= snap.goal) {
        session.reset();
        syncSessionState();
      }
      stopAudio();
      currentCardIdRef.current = null;
      lastAnswerPayloadRef.current = null;
      setLoading(true);
      void loadQueueAndActiveCard(false, 'reset', undefined, { forceMetaRefresh: true });
    } else if (loadedVersionRef.current !== collectionVersion && !answeringRef.current) {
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
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      stopAudio();
      setCardInputFocused(false);
    };
  }, [stopAudio, setCardInputFocused]);

  // The type-answer box lives in the card iframe; the frame reports its focus. Clear the
  // flag whenever no card frame is on screen.
  const frameVisible = !loading && !error && prepared !== null;
  useEffect(() => {
    if (!frameVisible) {
      frameReadyRef.current = false;
      setCardInputFocused(false);
    }
  }, [frameVisible, setCardInputFocused]);

  // Active card from the top of queue
  const activeCard = queued?.cards?.[0] ?? null;

  // Pomodoro: a faint "N분" beside the deck name, and a break panel in place of the card.
  const pomodoroPrefs = useMemo(() => pomodoroSettings(prefs), [prefs]);
  const pomodoro = usePomodoro(pomodoroPrefs, frameVisible && activeCard !== null, !showAnswer);
  const onBreak = pomodoro?.phase === 'break' || pomodoro?.phase === 'breakOver';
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

  // Stop audio immediately when entering a break; restart card timer when leaving a break.
  const wasOnBreakRef = useRef(false);
  useEffect(() => {
    if (onBreak && !wasOnBreakRef.current) {
      frameReadyRef.current = false;
      stopAudio();
      if (cardResumeAtRef.current !== null) {
        cardActiveMsRef.current += Math.max(0, Date.now() - cardResumeAtRef.current);
        cardResumeAtRef.current = null;
      }
    } else if (wasOnBreakRef.current && !onBreak) {
      resetCardTimer();
    }
    wasOnBreakRef.current = onBreak;
  }, [onBreak, stopAudio, resetCardTimer]);

  const onBreakRef = useRef(onBreak);
  onBreakRef.current = onBreak;
  const hasActiveCardRef = useRef(activeCard !== null);
  hasActiveCardRef.current = activeCard !== null;

  // Pause card elapsed timer whenever app is hidden (e.g. Hanja lookup overlay or app switch)
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (cardResumeAtRef.current !== null) {
          cardActiveMsRef.current += Math.max(0, Date.now() - cardResumeAtRef.current);
          cardResumeAtRef.current = null;
        }
      } else if (!onBreakRef.current && hasActiveCardRef.current) {
        if (cardResumeAtRef.current === null) {
          cardResumeAtRef.current = Date.now();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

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

  // Live 1-second countdown for `congratsData.secsUntilNextLearn` -> auto-reload at 0
  useEffect(() => {
    if (activeCard || loading || error || nextLearnTargetMs === null) return;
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
  }, [activeCard, loading, error, nextLearnTargetMs, loadQueueAndActiveCard]);

  const showTimer = Boolean(prepared?.deckConfig?.showTimer);
  const capSecs = prepared?.deckConfig?.capAnswerTimeToSecs ?? 60;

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
    (data: PreparedCardData, answerHtml: string) => {
      // The card may have changed while we were waiting.
      if (currentCardIdRef.current !== data.cardId || showAnswerRef.current) return;
      setShowAnswerSync(true);
      setSpeedFocusTriggered(false);
      resetSwipeVisual();
      triggerHaptic('flip', hapticsEnabled);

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
      if (autoPlayAudio && !deckDisableAutoplay && data.aAvTags.length > 0) {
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
      hapticsEnabled,
      sendAnswerToFrame,
      autoPlayAudio,
      playAvTagList,
    ]
  );

  const handleShowAnswer = useCallback(
    (explicitTyped?: string) => {
      if (!prepared || showAnswerRef.current || revealingRef.current) return;
      if (currentCardIdRef.current !== prepared.cardId) return;

      if (interruptAudio) {
        stopAudio();
      }

      const needsTypeAnswer =
        frontHasTypeAnswer(prepared) || HAS_TYPEANS_TAG.test(prepared.aHtmlTemplate);
      if (!needsTypeAnswer) {
        // Synchronous fast path: showAnswerRef.current flips immediately so a 0ms Space -> 1/2/3/4
        // Bluetooth keyboard sequence never drops the rating key on a microtask race.
        revealAnswerNow(prepared, prepared.aHtmlTemplate);
        return;
      }

      revealingRef.current = true;
      const cardId = prepared.cardId;
      const data = prepared;
      void (async () => {
        try {
          let typed = explicitTyped;
          if (typed === undefined && frontHasTypeAnswer(data)) {
            typed = (await cardFrameRef.current?.getTypedAnswer()) ?? '';
          }
          const answerHtml = await resolveTypeAnswerHtml(data, typed ?? '');
          revealAnswerNow(data, answerHtml);
        } finally {
          if (currentCardIdRef.current === cardId) {
            revealingRef.current = false;
          }
        }
      })();
    },
    [
      prepared,
      interruptAudio,
      stopAudio,
      revealAnswerNow,
      resolveTypeAnswerHtml,
    ]
  );

  // Sync timer DOM text when timer visibility turns on mid-card
  useEffect(() => {
    if (!showTimer) return;
    updateTimerDisplay(Math.min(capSecs, Math.floor(getCardElapsedMs() / 1000)), true);
  }, [showTimer, capSecs, prepared?.cardId, getCardElapsedMs, updateTimerDisplay]);

  // Card timer + Speed Focus reminder loop (question side only, pauses while hidden or dialog open)
  useEffect(() => {
    if (!activeCard || onBreak || showAnswer) return;
    if (!showTimer && speedFocusSecs <= 0) return;

    const tickTimer = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const elapsedMs = getCardElapsedMs();
      if (showTimer) {
        updateTimerDisplay(Math.min(capSecs, Math.floor(elapsedMs / 1000)));
      }
      if (
        speedFocusSecs > 0 &&
        !speedFocusFiredRef.current &&
        !hasOpenModal() &&
        elapsedMs >= speedFocusSecs * 1000
      ) {
        speedFocusFiredRef.current = true;
        setSpeedFocusTriggered(true);
        playStudySound('nudge', { enabled: soundEnabledRef.current });
        triggerHaptic('flip', hapticsEnabledRef.current);
        if (speedFocusAutoReveal) {
          handleShowAnswer();
        }
      }
    };

    const id = window.setInterval(tickTimer, 500);
    return () => window.clearInterval(id);
  }, [
    activeCard,
    onBreak,
    showAnswer,
    showTimer,
    capSecs,
    speedFocusSecs,
    speedFocusAutoReveal,
    getCardElapsedMs,
    updateTimerDisplay,
    handleShowAnswer,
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
      if (!activeCard || !activeCard.card || !activeCard.states) return;
      const cid = activeCard.card.id!;
      const cidNum = anki.toNumber(cid);
      if (cidNum !== currentCardIdRef.current) return;
      answeringRef.current = true;
      setAnswering(true);
      resetSwipeVisual();
      // Anything loading in the background now describes a stale queue.
      loadGenRef.current++;
      stopAudio();

      // Compute micro-feedback & play sound/haptics synchronously inside user gesture
      const ratingKey = ratingToKey(rating);
      const passed = rating !== anki.Rating.AGAIN;
      const wasPendingRedemption = session.isPendingRedemption(cidNum);
      const projectedCombo = session.predictNextCombo(ratingKey);
      const hitMilestone =
        (rating === anki.Rating.GOOD || rating === anki.Rating.EASY) &&
        isComboMilestone(projectedCombo);
      const graduatedMature = isMatureGraduation(
        activeCard.states,
        rating,
        prepared?.intervals?.[ratingToIntervalIndex(rating)]
      );

      if (hitMilestone) {
        playStudySound('milestone', { enabled: soundEnabled });
        triggerHaptic('milestone', hapticsEnabled);
        showMicroFeedback(`${projectedCombo}연속 정답!`, 'milestone');
      } else if (wasPendingRedemption && passed) {
        playStudySound('easy', { enabled: soundEnabled, combo: Math.max(2, projectedCombo) });
        triggerHaptic('good', hapticsEnabled);
        showMicroFeedback('방금 틀린 카드 해결!', 'good');
      } else if (graduatedMature) {
        playStudySound('milestone', { enabled: soundEnabled });
        triggerHaptic('milestone', hapticsEnabled);
        showMicroFeedback('장기 기억 달성!', 'mature');
      } else {
        playStudySound(ratingKey, { enabled: soundEnabled, combo: projectedCombo });
        triggerHaptic(passed ? 'good' : 'again', hapticsEnabled);
      }

      try {
        const msTaken = getCardElapsedMs();
        await anki.answerCard(
          cid,
          activeCard.states,
          rating,
          msTaken,
          prepared?.deckConfig?.capAnswerTimeToSecs
        );
        // A review to upload: the automatic sync on hide uses its short interval again.
        markLocalActivity();
        // The answered card may come straight back (learning step); keep static rendered fields
        // cached and mark only scheduling intervals stale so re-shows avoid a 6-RPC cache miss.
        currentCardIdRef.current = null;
        const cachedEntry = preparedCacheRef.current.get(cidNum);
        if (cachedEntry) {
          cachedEntry.intervalsStale = true;
        }
        // Link to Anki's undo step in parallel with fetching the updated queue.
        const fetchLimit = info?.eink ? 2 : 3;
        const [status, prefetchedQueued] = await Promise.all([
          anki.undoStatus().catch(() => null),
          anki.getQueuedCards(fetchLimit, false).catch(() => null),
        ]);
        session.record(cidNum, passed, status?.lastStep, {
          rating: ratingKey,
          msTaken,
        });
        syncSessionState();
        await loadQueueAndActiveCard(true, 'reset', status, {
          prefetchedQueued: prefetchedQueued ?? undefined,
        });
      } catch (err) {
        if (err instanceof anki.AnkiError) {
          // The backend refused the answer: the card changed under the reviewer (edited or
          // reviewed elsewhere, the day rolled over). Nothing was saved, so show what the
          // queue holds now instead of leaving a card that can never be answered.
          showToast(
            '채점을 저장하지 못해 카드를 다시 불러왔습니다. 한 번 더 채점해 주세요.',
            'info'
          );
          preparedCacheRef.current.delete(cidNum);
          await loadQueueAndActiveCard(true, 'reset');
        } else {
          showToast(
            err instanceof Error ? err.message : '답변을 저장하지 못했습니다.',
            'error'
          );
        }
      } finally {
        answeringRef.current = false;
        setAnswering(false);
      }
    },
    [
      activeCard,
      prepared,
      info?.eink,
      session,
      soundEnabled,
      hapticsEnabled,
      showMicroFeedback,
      getCardElapsedMs,
      resetSwipeVisual,
      stopAudio,
      syncSessionState,
      loadQueueAndActiveCard,
      showToast,
      markLocalActivity,
    ]
  );

  const handleUndo = useCallback(async () => {
    if (answeringRef.current || onBreak) return;
    answeringRef.current = true;
    loadGenRef.current++;
    stopAudio();
    setAnswering(true);
    try {
      const beforeStatus = await anki.undoStatus().catch(() => null);
      if (beforeStatus && !canUndoInStudy(beforeStatus)) {
        setCanUndo(false);
        setCanRedo(Boolean(beforeStatus.redo));
        showToast('되돌릴 수 있는 작업이 없습니다.', 'info');
        return;
      }
      const result = await anki.undo();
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
        showToast('되돌릴 수 있는 작업이 없습니다.', 'info');
      } else {
        showToast(message || '되돌릴 수 있는 작업이 없습니다.', 'error');
      }
    } finally {
      answeringRef.current = false;
      setAnswering(false);
    }
  }, [onBreak, session, syncSessionState, stopAudio, loadQueueAndActiveCard, showToast, markLocalActivity]);

  const handleRedo = useCallback(async () => {
    if (!canRedo || answeringRef.current || onBreak) return;
    answeringRef.current = true;
    loadGenRef.current++;
    stopAudio();
    setAnswering(true);
    try {
      const result = await anki.redo();
      session.redo(result.counter, result.newStatus?.lastStep ?? undefined);
      syncSessionState();
      markLocalActivity();
      showToast('작업을 다시 실행했습니다.', 'info');
      await loadQueueAndActiveCard(false, 'reset');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '다시 실행할 작업이 없습니다.',
        'error'
      );
    } finally {
      answeringRef.current = false;
      setAnswering(false);
    }
  }, [canRedo, onBreak, session, syncSessionState, stopAudio, loadQueueAndActiveCard, showToast, markLocalActivity]);

  const undoToastAction = useMemo(
    () => ({ label: '되돌리기', onClick: handleUndo }),
    [handleUndo]
  );

  const handleSetFlag = useCallback(
    async (flag: number) => {
      const cid = activeCard?.card?.id;
      if (cid == null) return;
      const nextFlag = activeFlag === flag && flag !== 0 ? 0 : flag;
      try {
        await anki.setFlag([cid], nextFlag);
        markLocalActivity();
        setCanUndo(true);
        setCanRedo(false);
        setActiveFlag(nextFlag);
        setFlagPickerOpen(false);
        const label = FLAG_OPTIONS.find((f) => f.flag === nextFlag)?.label ?? '깃발';
        showToast(
          nextFlag === 0 ? '깃발을 해제했습니다.' : `${label} 깃발을 표시했습니다.`,
          'info'
        );
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '깃발을 바꾸지 못했습니다.',
          'error'
        );
      }
    },
    [activeCard, activeFlag, markLocalActivity, showToast]
  );

  const handleToggleMark = useCallback(async () => {
    const nid = activeCard?.card?.noteId;
    if (nid == null) return;
    try {
      if (isMarked) {
        await anki.removeNoteTags([nid], 'marked');
        setIsMarked(false);
        showToast('별표 표시를 해제했습니다.', 'info');
      } else {
        await anki.addNoteTags([nid], 'marked');
        setIsMarked(true);
        showToast('노트에 별표를 표시했습니다.', 'info');
      }
      if (activeCard?.card?.id != null) {
        preparedCacheRef.current.delete(anki.toNumber(activeCard.card.id));
      }
      markLocalActivity();
      setCanUndo(true);
      setCanRedo(false);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '별표를 변경하지 못했습니다.',
        'error'
      );
    }
  }, [activeCard, isMarked, markLocalActivity, showToast]);

  const handleReplayAudio = useCallback(() => {
    if (!prepared) return;
    const tags = showAnswer ? prepared.aAvTags : prepared.qAvTags;
    if (tags.length > 0) {
      void playAvTagList(tags);
    } else {
      showToast('이 카드에는 재생할 오디오가 없습니다.', 'info');
    }
  }, [prepared, showAnswer, playAvTagList, showToast]);

  const handleBuryCard = useCallback(async () => {
    if (answeringRef.current) return;
    const cid = activeCard?.card?.id;
    if (cid == null) return;
    answeringRef.current = true;
    setAnswering(true);
    loadGenRef.current++;
    stopAudio();
    try {
      await anki.buryOrSuspendCards([cid], [], anki.BuryOrSuspendMode.BURY_USER);
      markLocalActivity();
      currentCardIdRef.current = null;
      showToast('이 카드를 내일까지 숨겼습니다.', 'info', undoToastAction);
      await loadQueueAndActiveCard(false, 'reset');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '카드를 숨기지 못했습니다.',
        'error'
      );
    } finally {
      answeringRef.current = false;
      setAnswering(false);
    }
  }, [activeCard, stopAudio, markLocalActivity, loadQueueAndActiveCard, showToast, undoToastAction]);

  const handleBuryNote = useCallback(async () => {
    if (answeringRef.current) return;
    const nid = activeCard?.card?.noteId;
    if (nid == null) return;
    answeringRef.current = true;
    setAnswering(true);
    loadGenRef.current++;
    stopAudio();
    try {
      await anki.buryOrSuspendCards([], [nid], anki.BuryOrSuspendMode.BURY_USER);
      markLocalActivity();
      currentCardIdRef.current = null;
      showToast('이 노트의 카드를 내일까지 숨겼습니다.', 'info', undoToastAction);
      await loadQueueAndActiveCard(false, 'reset');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '노트를 숨기지 못했습니다.',
        'error'
      );
    } finally {
      answeringRef.current = false;
      setAnswering(false);
    }
  }, [activeCard, stopAudio, markLocalActivity, loadQueueAndActiveCard, showToast, undoToastAction]);

  const handleSuspendCard = useCallback(async () => {
    if (answeringRef.current) return;
    const cid = activeCard?.card?.id;
    if (cid == null) return;
    answeringRef.current = true;
    setAnswering(true);
    loadGenRef.current++;
    stopAudio();
    try {
      await anki.buryOrSuspendCards([cid], [], anki.BuryOrSuspendMode.SUSPEND);
      markLocalActivity();
      currentCardIdRef.current = null;
      showToast('카드를 일시 중지했습니다.', 'info', undoToastAction);
      await loadQueueAndActiveCard(false, 'reset');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '카드를 일시 중지하지 못했습니다.',
        'error'
      );
    } finally {
      answeringRef.current = false;
      setAnswering(false);
    }
  }, [activeCard, stopAudio, markLocalActivity, loadQueueAndActiveCard, showToast, undoToastAction]);

  const handleSuspendNote = useCallback(async () => {
    if (answeringRef.current) return;
    const nid = activeCard?.card?.noteId;
    if (nid == null) return;
    answeringRef.current = true;
    setAnswering(true);
    loadGenRef.current++;
    stopAudio();
    try {
      await anki.buryOrSuspendCards([], [nid], anki.BuryOrSuspendMode.SUSPEND);
      markLocalActivity();
      currentCardIdRef.current = null;
      showToast('이 노트의 모든 카드를 일시 중지했습니다.', 'info', undoToastAction);
      await loadQueueAndActiveCard(false, 'reset');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '노트를 일시 중지하지 못했습니다.',
        'error'
      );
    } finally {
      answeringRef.current = false;
      setAnswering(false);
    }
  }, [activeCard, stopAudio, markLocalActivity, loadQueueAndActiveCard, showToast, undoToastAction]);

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

  const handleConfirmForget = async () => {
    const cid = activeCard?.card?.id;
    if (cid == null) return;
    setBusyModal(true);
    stopAudio();
    try {
      await anki.forgetCards([cid], forgetRestorePos, forgetResetCounts, true, 1);
      markLocalActivity();
      setForgetOpen(false);
      showToast('카드를 새 카드 상태로 되돌렸습니다.', 'success');
      await loadQueueAndActiveCard(false, 'reset');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '카드를 초기화하지 못했습니다.',
        'error'
      );
    } finally {
      setBusyModal(false);
    }
  };

  const openSetDueDialog = async () => {
    try {
      const prev = await anki.getConfigString(anki.ConfigKeyString.SET_DUE_REVIEWER);
      setDueDaysInput(prev || '0');
    } catch {
      setDueDaysInput('0');
    }
    setDueDialogOpen(true);
  };

  const handleConfirmSetDue = async (e: React.FormEvent) => {
    e.preventDefault();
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
      await anki.setDueDate([cid], days, anki.ConfigKeyString.SET_DUE_REVIEWER);
      markLocalActivity();
      setDueDialogOpen(false);
      showToast('복습 날짜를 변경했습니다.', 'success');
      await loadQueueAndActiveCard(false, 'reset');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '복습 날짜를 바꾸지 못했습니다.',
        'error'
      );
    } finally {
      setBusyModal(false);
    }
  };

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

  const handleConfirmDeleteNote = async () => {
    const nid = activeCard?.card?.noteId;
    if (nid == null) return;
    setBusyModal(true);
    stopAudio();
    try {
      await anki.removeNotes([nid], []);
      markLocalActivity();
      setDeleteConfirmOpen(false);
      showToast('노트를 삭제했습니다.', 'success');
      await loadQueueAndActiveCard(false, 'reset');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '노트를 삭제하지 못했습니다.',
        'error'
      );
    } finally {
      setBusyModal(false);
    }
  };

  const handleReviewMissedNow = useCallback(async () => {
    if (busyModal) return;
    setBusyModal(true);
    try {
      await anki.customStudy({ deckId, forgotDays: 1 });
      markLocalActivity();
      bumpCollection();
      const filteredId = await anki.customStudySessionDeckId();
      if (filteredId && filteredId !== deckId) {
        resetSessionProgress(filteredId);
        navigate(`#/study/${filteredId}`);
      } else {
        session.reset();
        syncSessionState();
        await loadQueueAndActiveCard(false, 'reset', undefined, { forceMetaRefresh: true });
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '틀린 카드 복습을 시작하지 못했습니다.',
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
    session,
    syncSessionState,
    loadQueueAndActiveCard,
    showToast,
  ]);

  const leaveStudy = useCallback(() => {
    stopAudio();
    if (!activeCard) {
      resetSessionProgress(deckId);
    }
    goBack('#/decks', { force: true });
  }, [stopAudio, activeCard, deckId, goBack]);

  // Android back: open sheets/dialogs (flag picker, menu, shortcuts, forms, card info)
  // are closed by SheetOrDialog itself before this runs. The whiteboard is an overlay,
  // not a sheet, so close it here before leaving the session.
  useEffect(() => {
    return registerBackHandler(() => {
      if (whiteboardOpen) {
        setWhiteboardOpen(false);
        return true;
      }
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
        case 'editNote': {
          const nid = activeCard?.card?.noteId;
          if (nid === undefined) return false;
          stopAudio();
          navigate(`#/note/${anki.toNumber(nid)}?from=study`);
          return true;
        }
        case 'mark':
          void handleToggleMark();
          return true;
        case 'buryCard':
          void handleBuryCard();
          return true;
        case 'buryNote':
          void handleBuryNote();
          return true;
        case 'suspendCard':
          void handleSuspendCard();
          return true;
        case 'suspendNote':
          void handleSuspendNote();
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
      handleBuryCard,
      handleBuryNote,
      handleSuspendCard,
      handleSuspendNote,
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
    }): boolean => {
      if (hasOpenModal()) return false;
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
            resetSessionProgress(deckId);
            window.location.replace(`#/study/${nextDueDeck.deckId}`);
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
  const { passed, goal } = progress;
  const progressPct = goal ? Math.min(100, Math.floor((100 * passed) / goal)) : 0;
  const progressLabel = `이번 학습 목표 ${goal}장 중 맞힌 카드 ${passed}장`;

  const remainingDueCount = queued
    ? (queued.newCount ?? 0) + (queued.learningCount ?? 0) + (queued.reviewCount ?? 0)
    : 0;

  const estimatedRemainingLabel = useMemo(() => {
    if (sessionStats.answered < 3 || remainingDueCount <= 0) return null;
    return formatEstimatedRemainingKo(sessionStats.rollingAvgMs, remainingDueCount);
  }, [sessionStats.answered, sessionStats.rollingAvgMs, remainingDueCount]);

  const isCurrentCardRedemption =
    prepared !== null && sessionStats.pendingRedemptionIds.has(prepared.cardId);

  const canSwipeNow = swipeEnabled && showAnswer && !isEink && !whiteboardOpen && !answering;
  const canSwipeNowRef = useRef(canSwipeNow);
  canSwipeNowRef.current = canSwipeNow;

  const handleFrameReady = useCallback(() => {
    frameReadyRef.current = true;
    if (!prepared) return;
    if (
      showAnswerRef.current &&
      lastAnswerPayloadRef.current &&
      lastAnswerPayloadRef.current.cardId === prepared.cardId
    ) {
      sendAnswerToFrame(lastAnswerPayloadRef.current, prepared.aAvTags.length);
    } else if (!showAnswerRef.current) {
      sendFrontToFrame(prepared);
    }
  }, [prepared, sendAnswerToFrame, sendFrontToFrame]);

  const handleCardTap = useCallback(() => {
    if (!showAnswerRef.current && tapToFlip) {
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
        { queue: 0, label: '새', name: '새 카드', value: queued.newCount ?? 0, tone: 'new' },
        { queue: 1, label: '학', name: '학습 중', value: queued.learningCount ?? 0, tone: 'learn' },
        { queue: 2, label: '복', name: '복습', value: queued.reviewCount ?? 0, tone: 'review' },
      ]
    : [];
  // QueuedCards.Queue: 0 new, 1 learning, 2 review.
  const activeCountQueue: number = activeQueue;

  const flagLabel = FLAG_OPTIONS.find((f) => f.flag === activeFlag)?.label ?? '깃발 없음';
  const focusRoundStats = onBreak ? session.focusRoundStats() : null;

  // Answer-button hints: the first key bound to each action (none when unbound).
  const keyHint = (action: StudyActionId): string => {
    const first = keyBindings[action]?.[0];
    return first ? tokenLabel(first) : '';
  };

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
      onClick={() => void handleRate(rating)}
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
  const congratsStreak = computeCongratsStreak(homeStreak, completedToday);

  return (
    <div className="amgi-study-screen">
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
              aria-label="이번 학습에서 맞힌 카드"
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
            {passed}/{goal}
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
            {sessionStats.combo >= 3 && !onBreak && (
              <span
                className="amgi-study-combo tabular"
                aria-label={`${sessionStats.combo}연속 정답`}
              >
                {!isEink && <IconFlameFilled size={13} />}
                <span>{sessionStats.combo}연속</span>
              </span>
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
                      {isEink && <span className="amgi-study-count-label">{c.label}</span>}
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
      {loading ? (
        <LoadingState fill label="카드를 불러오는 중…" />
      ) : error ? (
        <div className="amgi-study-congrats-wrap">
          <div className="amgi-study-error-box">
            <ErrorState
              title="학습 화면을 불러오지 못했습니다"
              message={error}
              onRetry={() => {
                deckObjCacheRef.current = null;
                ankiPrefsCacheRef.current = null;
                setLoading(true);
                void loadQueueAndActiveCard(false, 'reset', undefined, {
                  forceMetaRefresh: true,
                });
              }}
            />
          </div>
        </div>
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
          <div className={`amgi-study-congrats ${celebrateCongrats ? 'is-celebrating' : ''}`}>
            <span
              className={`amgi-study-congrats-check ${isEmptyDeck ? 'is-empty' : ''}`}
              aria-hidden="true"
            >
              {isEmptyDeck ? (
                <IconDeck size={48} strokeWidth={2.4} />
              ) : (
                <IconCheck size={52} strokeWidth={3.2} />
              )}
              {celebrateCongrats && !isEink && (
                <span className="amgi-study-burst" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                  <span />
                  <span />
                  <span />
                </span>
              )}
            </span>

            <h2 className="amgi-study-congrats-title">
              {isEmptyDeck
                ? '아직 카드가 없어요'
                : completedToday
                  ? '오늘 학습 완료!'
                  : '오늘 복습할 카드가 없어요'}
            </h2>

            <p className="amgi-study-congrats-text">
              {isEmptyDeck
                ? `${deckName} 덱에 첫 노트를 추가해서 학습을 시작해 보세요.`
                : completedToday
                  ? studiedTodayText || `${deckName} 덱의 오늘 카드를 모두 마쳤습니다.`
                  : `${deckName} 덱은 지금 복습할 카드가 없습니다. 다른 덱을 이어서 보거나 맞춤 학습을 해보세요.`}
            </p>

            {/* Session Summary Card */}
            {sessionStats.answered > 0 && (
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
                {congratsStreak.days > 0 && (
                  <div className="amgi-study-summary-streak">
                    <IconFlameFilled size={16} />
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
            )}

            {todayStats.answerCount > 0 && (
              <div className="amgi-study-congrats-chips tabular">
                <span className="amgi-chip amgi-chip-review">
                  오늘 {todayStats.answerCount.toLocaleString()}장
                </span>
                <span className="amgi-chip amgi-chip-new">
                  {formatDurationKo(todayStats.answerMillis)}
                </span>
              </div>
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
                  void anki
                    .unburyDeck(deckId, anki.UnburyDeckMode.ALL)
                    .then(() => {
                      markLocalActivity();
                      return loadQueueAndActiveCard(false, 'reset', undefined, {
                        expandGoal: true,
                      });
                    })
                    .catch((err) =>
                      showToast(
                        err instanceof Error ? err.message : '숨긴 카드를 불러오지 못했습니다.',
                        'error'
                      )
                    );
                }}
              >
                미룬 카드 다시 보기
              </button>
            )}

            <div className="amgi-study-congrats-actions">
              {isEmptyDeck ? (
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
                  {sessionStats.missedCardIds.size > 0 && (
                    <button
                      type="button"
                      className="amgi-btn amgi-btn-blue amgi-btn-lg amgi-btn-block"
                      disabled={busyModal}
                      onClick={() => void handleReviewMissedNow()}
                    >
                      <IconRefresh size={20} />
                      <span className="tabular">
                        방금 틀린 {sessionStats.missedCardIds.size}장만 복습
                      </span>
                    </button>
                  )}

                  {nextDueDeck && (
                    <button
                      type="button"
                      className="amgi-btn amgi-btn-primary amgi-btn-lg amgi-btn-block amgi-study-next-deck-btn"
                      onClick={() => {
                        resetSessionProgress(deckId);
                        window.location.replace(`#/study/${nextDueDeck.deckId}`);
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
                    onClick={() => setCustomOpen(true)}
                  >
                    <IconSpark size={20} />
                    <span>맞춤 학습</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
          <main className="amgi-study-stage">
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

              {/* Top-left subtle redemption / micro-feedback indicators */}
              {(isCurrentCardRedemption || microFeedback) && (
                <div className="amgi-study-card-top-left">
                  {isCurrentCardRedemption && !microFeedback && (
                    <span className="amgi-study-redemption-chip" aria-label="방금 틀린 카드 다시 도전">
                      <IconRefresh size={13} />
                      <span>다시 도전</span>
                    </span>
                  )}
                  {microFeedback && (
                    <span
                      key={microFeedback.id}
                      role="status"
                      aria-live="polite"
                      className={`amgi-study-feedback-chip amgi-study-feedback-${microFeedback.tone}`}
                    >
                      {microFeedback.tone === 'mature' ? (
                        <IconAward size={14} />
                      ) : microFeedback.tone === 'milestone' ? (
                        <IconFlameFilled size={14} />
                      ) : (
                        <IconCheck size={14} />
                      )}
                      <span>{microFeedback.text}</span>
                    </span>
                  )}
                </div>
              )}

              {/* Top-right 1-tap clickable mark & flag badges + timer */}
              {(activeFlag > 0 || isMarked || showTimer) && (
                <div className="amgi-study-card-top-right">
                  {showTimer && (
                    <span
                      ref={timerSpanRef}
                      className="amgi-study-timer tabular"
                      aria-label="이 카드를 본 시간 0초"
                    >
                      0초
                    </span>
                  )}

                  {isMarked && (
                    <button
                      type="button"
                      className="amgi-study-badge-btn amgi-study-mark compact"
                      data-compact="true"
                      aria-label="별표 표시 해제"
                      title="별표 표시 해제 (*)"
                      onClick={() => void handleToggleMark()}
                    >
                      <IconStar size={20} strokeWidth={2.2} />
                    </button>
                  )}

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
                </div>
              )}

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

              <div className="amgi-study-frame-wrap">
                <CardFrame
                  ref={cardFrameRef}
                  theme={resolvedTheme}
                  fontScale={fontScale}
                  lineHeight={lineHeight}
                  tapToFlip={!showAnswer && tapToFlip}
                  hanjaEnabled={hanjaEnabled}
                  swipeEnabled={canSwipeNow}
                  bottomInset={frameBottomInset}
                  onFrameReady={handleFrameReady}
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

              {/* Bottom floating pills: Audio replay/stop, Speed Focus nudge, Touch scroll cue */}
              {(currentSideAvTags.length > 0 ||
                (speedFocusTriggered && !showAnswer) ||
                (canScrollDown && !whiteboardOpen)) && (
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

                  {canScrollDown && !whiteboardOpen && (
                    <button
                      type="button"
                      className="amgi-study-scroll-hint compact"
                      data-compact="true"
                      aria-label="아래 내용 보기"
                      onClick={() => cardFrameRef.current?.scrollCard('down', false)}
                    >
                      ↓ 아래에 더 있어요
                    </button>
                  )}
                </div>
              )}

              <WhiteboardOverlay
                ref={whiteboardRef}
                open={whiteboardOpen}
                cardKey={prepared.cardId}
                theme={resolvedTheme}
                penOnly={whiteboardPenOnly}
                onPenOnlyChange={handleWhiteboardPenOnlyChange}
                showGrid={whiteboardGrid}
                onShowGridChange={handleWhiteboardShowGridChange}
                onClose={handleWhiteboardClose}
              />
            </div>
          </main>

          {/* Bottom answer bar */}
          <footer className="amgi-answer-bar">
            <div className="amgi-answer-bar-inner">
              {!showAnswer ? (
                <button
                  type="button"
                  className="amgi-btn amgi-btn-primary amgi-btn-lg amgi-btn-block amgi-show-answer-btn"
                  onClick={() => void handleShowAnswer()}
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
        </>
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
                const nid = activeCard?.card?.noteId;
                if (nid !== undefined) {
                  stopAudio();
                  navigate(`#/note/${anki.toNumber(nid)}?from=study`);
                }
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
                  <span className="amgi-action-item-desc">방금 되돌린 작업을 다시 적용합니다 (Ctrl+Shift+Z)</span>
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
                <span className="amgi-action-item-desc">지금 보이는 면의 소리를 다시 들려줍니다 (R)</span>
              </span>
            </button>

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                void handleBuryCard();
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconEye size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>카드 숨기기</span>
                <span className="amgi-action-item-desc">내일까지 이 카드를 건너뜁니다 (-)</span>
              </span>
            </button>

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                void handleBuryNote();
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconEye size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>노트 숨기기</span>
                <span className="amgi-action-item-desc">같은 노트의 다른 카드도 내일까지 숨깁니다 (=)</span>
              </span>
            </button>

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                void handleSuspendCard();
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconRefresh size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>카드 일시 중지</span>
                <span className="amgi-action-item-desc">직접 풀기 전까지 이 카드가 나오지 않습니다 (@)</span>
              </span>
            </button>

            <button
              type="button"
              className="amgi-action-item"
              onClick={() => {
                setOverflowOpen(false);
                void handleSuspendNote();
              }}
            >
              <span className="amgi-action-item-icon" aria-hidden="true">
                <IconRefresh size={20} />
              </span>
              <span className="amgi-action-item-text">
                <span>노트 전체 일시 중지</span>
                <span className="amgi-action-item-desc">이 노트에 속한 모든 카드를 일시 중지합니다 (!)</span>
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
          onSubmit={(e) => void handleConfirmSetDue(e)}
        >
          <div className="amgi-field-group">
            <label className="amgi-field-label" htmlFor="set-due-days-input">
              며칠 뒤로 지정할까요?
            </label>
            <input
              id="set-due-days-input"
              type="text"
              className="amgi-input tabular"
              autoFocus
              value={dueDaysInput}
              onChange={(e) => setDueDaysInput(e.target.value)}
              placeholder="예: 0 (오늘), 3 (3일 뒤), 1-7 (무작위), 7! (간격 재설정)"
            />
            <span className="amgi-field-hint">
              <code>0</code>=오늘, <code>3</code>=3일 뒤, <code>1-7</code>=1~7일 사이 무작위,{' '}
              <code>7!</code>=간격도 7일로 재설정
            </span>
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
          되돌리기(Ctrl+Z)로 복구할 수 있습니다.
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

      {/* Custom Study Modal from Congrats Screen */}
      {customOpen && (
      <SheetOrDialog
        open
        onClose={() => {
          if (!busyModal) setCustomOpen(false);
        }}
        title="맞춤 학습"
        subtitle={deckName}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busyModal}
              onClick={() => setCustomOpen(false)}
            >
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-primary"
              disabled={busyModal}
              onClick={() => {
                const parsed = Math.floor(Number(customVal.trim()));
                if (!customVal.trim() || !Number.isFinite(parsed) || parsed < 1) {
                  showToast('1 이상의 숫자를 입력해 주세요.', 'error');
                  return;
                }
                const val = Math.min(9999, parsed);
                setBusyModal(true);
                const req: Parameters<typeof anki.customStudy>[0] =
                  customPreset === 'newLimitDelta'
                    ? { deckId, newLimitDelta: val }
                    : customPreset === 'reviewLimitDelta'
                      ? { deckId, reviewLimitDelta: val }
                      : customPreset === 'forgotDays'
                        ? { deckId, forgotDays: val }
                        : customPreset === 'reviewAheadDays'
                          ? { deckId, reviewAheadDays: val }
                          : { deckId, previewDays: val };

                void anki
                  .customStudy(req)
                  .then(async () => {
                    setCustomOpen(false);
                    markLocalActivity();
                    deckObjCacheRef.current = null;
                    if (
                      customPreset === 'newLimitDelta' ||
                      customPreset === 'reviewLimitDelta'
                    ) {
                      // Bump afterwards: its quiet reload would supersede this one and
                      // leave the session goal unexpanded.
                      await loadQueueAndActiveCard(false, 'reset', undefined, {
                        forceMetaRefresh: true,
                        expandGoal: true,
                      });
                      bumpCollection();
                    } else {
                      bumpCollection();
                      const filteredId = await anki.customStudySessionDeckId();
                      if (filteredId && filteredId !== deckId) {
                        resetSessionProgress(filteredId);
                        navigate(`#/study/${filteredId}`);
                      } else {
                        session.reset();
                        syncSessionState();
                        await loadQueueAndActiveCard(false, 'reset', undefined, {
                          forceMetaRefresh: true,
                        });
                      }
                    }
                  })
                  .catch((err) =>
                    showToast(
                      err instanceof Error ? err.message : '맞춤 학습을 시작하지 못했습니다.',
                      'error'
                    )
                  )
                  .finally(() => setBusyModal(false));
              }}
            >
              {busyModal ? '준비 중...' : '맞춤 학습 시작'}
            </button>
          </>
        }
      >
        <div className="amgi-modal-form">
          <button
            type="button"
            className={`amgi-radio-card ${customPreset === 'newLimitDelta' ? 'active' : ''}`}
            onClick={() => {
              setCustomPreset('newLimitDelta');
              setCustomVal('10');
            }}
          >
            <span className="amgi-radio-card-title">오늘 새 카드 더 공부하기</span>
          </button>
          <button
            type="button"
            className={`amgi-radio-card ${customPreset === 'reviewLimitDelta' ? 'active' : ''}`}
            onClick={() => {
              setCustomPreset('reviewLimitDelta');
              setCustomVal('20');
            }}
          >
            <span className="amgi-radio-card-title">오늘 복습 카드 더 공부하기</span>
          </button>
          <button
            type="button"
            className={`amgi-radio-card ${customPreset === 'forgotDays' ? 'active' : ''}`}
            onClick={() => {
              setCustomPreset('forgotDays');
              setCustomVal('1');
            }}
          >
            <span className="amgi-radio-card-title">최근 틀린 카드 다시 보기</span>
          </button>
          <button
            type="button"
            className={`amgi-radio-card ${customPreset === 'reviewAheadDays' ? 'active' : ''}`}
            onClick={() => {
              setCustomPreset('reviewAheadDays');
              setCustomVal('1');
            }}
          >
            <span className="amgi-radio-card-title">미리 복습하기</span>
          </button>
          <button
            type="button"
            className={`amgi-radio-card ${customPreset === 'previewDays' ? 'active' : ''}`}
            onClick={() => {
              setCustomPreset('previewDays');
              setCustomVal('1');
            }}
          >
            <span className="amgi-radio-card-title">최근 새 카드 미리 보기</span>
          </button>

          <div className="amgi-field-group">
            <label className="amgi-field-label" htmlFor="study-cs-val">
              {customPreset === 'newLimitDelta' || customPreset === 'reviewLimitDelta'
                ? '추가할 카드 수'
                : '일수 (일)'}
            </label>
            <input
              id="study-cs-val"
              type="number"
              min={1}
              max={9999}
              className="amgi-input tabular"
              value={customVal}
              onChange={(e) => setCustomVal(e.target.value)}
            />
          </div>
        </div>
      </SheetOrDialog>
      )}
    </div>
  );
};

export default StudyView;
