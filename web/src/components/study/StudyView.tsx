import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as anki from '../../anki';
import * as host from '../../host';
import { useApp } from '../../context/AppContext';
import { CardFrame, type CardFrameHandle } from '../shared/CardFrame';
import { WhiteboardOverlay } from './WhiteboardOverlay';
import {
  ActionMenu,
  ErrorState,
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
  IconRedo,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconSpark,
  IconStar,
  IconTrash,
  IconUndo,
  IconVolume,
  LoadingState,
  SheetOrDialog,
  Switch,
  useToast,
} from '../../ui';
import { resolveTwoButtonMode } from '../../studyPrefs';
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
import { SessionProgress } from './sessionProgress';
import { isSameStudyCard, withFreshTopCard } from './shownCard';
import { POMODORO_ENABLED_PREF, pomodoroSettings, usePomodoro } from './pomodoro';
import { RaidLoot } from '../raid/RaidLoot';
import { RaidStrip } from '../raid/RaidStrip';
import { RAID_ENABLED_PREF, raidEnabled } from '../raid/raidStore';
import { useRaidReviewer } from '../raid/useRaidReviewer';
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
const PLAY_TAG_REGEX = /\[anki:play:(q|a):(\d+)\]/g;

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
    '<input id="typeans" type="text" class="tappable" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="정답을 입력하세요..." />'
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

function formatWaitKo(secs: number): string {
  const s = Math.max(0, Math.round(secs));
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}분`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h}시간 ${remM}분` : `${h}시간`;
}

type LoadMode = 'reset' | 'quiet';

export const StudyView: React.FC<StudyViewProps> = ({ deckId }) => {
  const {
    info,
    prefs,
    setPref,
    resolvedTheme,
    collectionVersion,
    bumpCollection,
    markLocalActivity,
    navigate,
    goBack,
    registerBackHandler,
    registerKeyHandler,
    setCardInputFocused,
  } = useApp();
  const { showToast } = useToast();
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

  const cardFrameRef = useRef<CardFrameHandle | null>(null);
  const frameReadyRef = useRef(false);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioAbortRef = useRef<{ aborted: boolean }>({ aborted: false });
  const ttsActiveRef = useRef(false);
  const cardStartMsRef = useRef<number>(Date.now());
  const deckConfigCacheRef = useRef<Map<number, Promise<anki.DeckConfig['config'] | null>>>(
    new Map()
  );
  const preparedCacheRef = useRef<Map<number, { hidePlayBtns: boolean; result: Promise<PreparedCardData> }>>(new Map());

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
  const [session] = useState(() => new SessionProgress());
  const [progress, setProgress] = useState(() => session.snapshot());
  const [whiteboardOpen, setWhiteboardOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [activeFlag, setActiveFlag] = useState(0);
  const [isMarked, setIsMarked] = useState(false);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const [elapsedSecs, setElapsedSecs] = useState(0);

  // Congrats state (when queue is empty)
  const [congratsData, setCongratsData] = useState<anki.CongratsInfoResponse | null>(
    null
  );
  const [todayStats, setTodayStats] = useState<{
    answerCount: number;
    answerMillis: number;
  }>({ answerCount: 0, answerMillis: 0 });
  // The backend's "studied N cards in M minutes today" sentence for the end-of-queue screen.
  const [studiedTodayText, setStudiedTodayText] = useState<string>('');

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

  const setShowAnswerSync = useCallback((value: boolean) => {
    showAnswerRef.current = value;
    setShowAnswer(value);
  }, []);

  const twoButtonMode = useMemo(() => resolveTwoButtonMode(prefs, info), [prefs, info]);

  const tapToFlip = prefs['study.tapToFlip'] === true;
  const leftHandedMode = prefs['study.leftHanded'] === true;
  const volumeKeysEnabled = useMemo(() => {
    if (typeof prefs['study.volumeKeys'] === 'boolean') {
      return prefs['study.volumeKeys'] as boolean;
    }
    return Boolean(info?.eink);
  }, [prefs, info?.eink]);

  const autoPlayAudio = prefs['study.autoPlayAudio'] !== false;
  const hanjaEnabled = prefs['study.hanjaTap'] !== false;
  const fontScale =
    typeof prefs['study.fontScale'] === 'number' ? (prefs['study.fontScale'] as number) : 1;
  const lineHeight =
    typeof prefs['study.lineHeight'] === 'number'
      ? (prefs['study.lineHeight'] as number)
      : 1.55;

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
    if (ttsActiveRef.current) {
      ttsActiveRef.current = false;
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
            try {
              await host.host.platformTts({
                text: tag.tts.fieldText ?? '',
                lang: tag.tts.lang ?? undefined,
                rate: tag.tts.speed || undefined,
              });
            } catch {
              // Ignore unsupported/failed TTS
            } finally {
              ttsActiveRef.current = false;
            }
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
      const request = anki.getDeckConfigsForUpdate(targetDeckId).then(res => {
        const cfgId = anki.toNumber(res.currentDeck?.configId);
        return res.allConfig?.find(c => anki.toNumber(c.config?.id) === cfgId)?.config?.config
          ?? res.defaults?.config ?? null;
      }).catch(() => {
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

  const prepareQueuedCard = useCallback(
    async (
      qCard: NonNullable<anki.QueuedCards['cards']>[number],
      hidePlayBtns: boolean
    ): Promise<PreparedCardData> => {
      const cid = anki.toNumber(qCard.card?.id);
      const cached = preparedCacheRef.current.get(cid);
      if (cached && cached.hidePlayBtns === hidePlayBtns) return cached.result;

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
          anki.extractAvTags(rawFront, true),
          anki.extractAvTags(rawBack, false),
          HAS_TYPEANS_TAG.test(rawBack) ? anki.getNotetype(note.notetypeId) : null,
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
      preparedCacheRef.current.set(cid, { hidePlayBtns, result });
      try {
        return await result;
      } catch (error) {
        if (preparedCacheRef.current.get(cid)?.result === result) preparedCacheRef.current.delete(cid);
        throw error;
      }
    },
    [deckId, getDeckConfigCached]
  );

  const sendFrontToFrame = useCallback(
    (data: PreparedCardData) => {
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
      });
    },
    [resolvedTheme, fontScale, lineHeight, tapToFlip, hanjaEnabled]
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
        setCanUndo(Boolean(undoRes.undo));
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
    async (preserveCurrentCache = false, mode: LoadMode = 'reset',
      knownUndoStatus?: Awaited<ReturnType<typeof anki.undoStatus>> | null) => {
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
        await anki.setCurrentDeck(deckId);
        const fetchLimit = info?.eink ? 2 : 3;
        const [deckObj, prefsRes, qRes, undoRes] = await Promise.all([
          anki.getDeck(deckId),
          anki.getPreferences().catch(() => null),
          anki.getQueuedCards(fetchLimit, false),
          knownUndoStatus === undefined ? anki.undoStatus().catch(() => null) : knownUndoStatus,
        ]);
        if (isStale()) return;

        const shortTitle = deckObj.name?.split('::').pop() || deckObj.name || '학습';
        const applyCommon = () => {
          setError(null);
          setDeckName(shortTitle);
          setAnkiPrefs(prefsRes);
          setQueued(qRes);
          setCanUndo(Boolean(undoRes?.undo));
          setCanRedo(Boolean(undoRes?.redo));
        };

        const cards = qRes.cards ?? [];
        session.start((qRes.newCount ?? 0) + (qRes.learningCount ?? 0) + (qRes.reviewCount ?? 0));
        setProgress(session.snapshot());
        if (cards.length === 0) {
          const [cg, g, studied] = await Promise.all([
            anki.congratsInfo().catch(() => null),
            anki
              .graphs(deckObj.name ? `deck:"${deckObj.name}"` : '', 1)
              .catch(() => null),
            anki.studiedToday().catch(() => ''),
          ]);
          if (isStale()) return;
          applyCommon();
          currentCardIdRef.current = null;
          shownCardRef.current = null;
          revealingRef.current = false;
          setPrepared(null);
          setShowAnswerSync(false);
          setActiveFlag(0);
          setIsMarked(false);
          setCongratsData(cg);
          setStudiedTodayText(studied);
          setTodayStats({
            answerCount: g?.today?.answerCount ?? 0,
            answerMillis: g?.today?.answerMillis ?? 0,
          });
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
        currentCardIdRef.current = firstId;
        shownCardRef.current = firstCard.card ?? null;
        revealingRef.current = false;
        setPrepared(firstPrepared);
        setShowAnswerSync(false);
        setActiveFlag((firstCard.card?.flags ?? 0) & 0b111);
        setIsMarked((firstPrepared.note.tags ?? []).includes('marked'));
        cardStartMsRef.current = Date.now();
        setElapsedSecs(0);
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
      prepareQueuedCard,
      refreshShownCard,
      sendFrontToFrame,
      autoPlayAudio,
      playAvTagList,
      setShowAnswerSync,
      showToast,
    ]
  );

  // Entry / deck change: full load with the loading screen. A later collection change
  // (sync finished, an official page saved) refreshes quietly: the card on screen stays.
  const loadedDeckIdRef = useRef<number | null>(null);
  useEffect(() => {
    deckConfigCacheRef.current.clear();
    if (loadedDeckIdRef.current !== deckId) {
      loadedDeckIdRef.current = deckId;
      stopAudio();
      currentCardIdRef.current = null;
      setLoading(true);
      void loadQueueAndActiveCard(false, 'reset');
    } else {
      void loadQueueAndActiveCard(false, 'quiet');
    }
  }, [deckId, collectionVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    return () => {
      // Invalidate in-flight loads and release shell state on leave.
      loadGenRef.current++;
      loadedDeckIdRef.current = null;
      stopAudio();
      setCardInputFocused(false);
    };
  }, [stopAudio, setCardInputFocused]);

  // The type-answer box lives in the card iframe; the frame reports its focus. Clear the
  // flag whenever no card frame is on screen.
  const frameVisible = !loading && !error && prepared !== null;
  useEffect(() => {
    if (!frameVisible) setCardInputFocused(false);
  }, [frameVisible, setCardInputFocused]);

  // Card timer when deck config showTimer is enabled
  const activeCard = queued?.cards?.[0] ?? null;

  // Pomodoro: a faint "N분" beside the deck name, and a break panel in place of the card.
  const pomodoroPrefs = useMemo(() => pomodoroSettings(prefs), [prefs]);
  const pomodoro = usePomodoro(pomodoroPrefs, frameVisible && activeCard !== null, !showAnswer);
  const onBreak = pomodoro?.phase === 'break' || pomodoro?.phase === 'breakOver';
  const togglePomodoro = useCallback(() => {
    const next = !pomodoroPrefs.enabled;
    void setPref(POMODORO_ENABLED_PREF, next);
    showToast(
      next
        ? `뽀모도로 켬 · ${pomodoroPrefs.focusMin}분 집중, ${pomodoroPrefs.breakMin}분 휴식`
        : '뽀모도로 끔',
      'info'
    );
  }, [pomodoroPrefs, setPref, showToast]);
  // 기억 레이드: null while it is off, and then the reviewer is exactly as without it.
  const raid = useRaidReviewer({ canRedo, cardAudioPlaying: isAudioPlaying });
  const raidOn = raidEnabled(prefs, info);

  // The card was not being looked at during the break: its time starts over.
  const wasOnBreakRef = useRef(false);
  useEffect(() => {
    if (wasOnBreakRef.current && !onBreak) {
      cardStartMsRef.current = Date.now();
      setElapsedSecs(0);
    }
    wasOnBreakRef.current = onBreak;
  }, [onBreak]);

  const showTimer = Boolean(prepared?.deckConfig?.showTimer);
  const capSecs = prepared?.deckConfig?.capAnswerTimeToSecs ?? 60;

  useEffect(() => {
    if (!activeCard || !showTimer || onBreak) return;
    // The on-screen timer always stops once the answer is shown (owner's request,
    // 2026-11-30); the time saved with the review still runs until the card is rated.
    if (showAnswer) return;
    const id = window.setInterval(() => {
      const secs = Math.min(
        capSecs,
        Math.floor((Date.now() - cardStartMsRef.current) / 1000)
      );
      setElapsedSecs(secs);
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeCard, showTimer, showAnswer, capSecs, onBreak]);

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
        const expectedPlain = stripHtmlTags(expectedSource);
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

  const handleShowAnswer = useCallback(
    async (explicitTyped?: string) => {
      if (!prepared || showAnswerRef.current || revealingRef.current) return;
      if (currentCardIdRef.current !== prepared.cardId) return;
      revealingRef.current = true;
      const cardId = prepared.cardId;
      try {
        if (ankiPrefs?.reviewing?.interruptAudioWhenAnswering !== false) {
          stopAudio();
        }

        let typed = explicitTyped;
        if (typed === undefined && frontHasTypeAnswer(prepared)) {
          typed = (await cardFrameRef.current?.getTypedAnswer()) ?? '';
        }

        const answerHtml = await resolveTypeAnswerHtml(prepared, typed ?? '');
        // The card may have changed while we were waiting.
        if (currentCardIdRef.current !== cardId || showAnswerRef.current) return;
        setShowAnswerSync(true);

        cardFrameRef.current?.render({
          side: 'answer',
          html: answerHtml,
          css: prepared.css,
          theme: resolvedTheme,
          fontScale,
          lineHeight,
          tapToFlip: false,
          hanjaEnabled,
        });

        const deckDisableAutoplay = Boolean(prepared.deckConfig?.disableAutoplay);
        if (autoPlayAudio && !deckDisableAutoplay && prepared.aAvTags.length > 0) {
          const skipQ = Boolean(prepared.deckConfig?.skipQuestionWhenReplayingAnswer);
          const tagsToPlay = skipQ
            ? prepared.aAvTags.filter(
                (t) =>
                  !prepared.qAvTags.some(
                    (qt) => qt.soundOrVideo && qt.soundOrVideo === t.soundOrVideo
                  )
              )
            : prepared.aAvTags;
          if (tagsToPlay.length > 0) {
            void playAvTagList(tagsToPlay);
          }
        }
      } finally {
        if (currentCardIdRef.current === cardId) {
          revealingRef.current = false;
        }
      }
    },
    [
      prepared,
      ankiPrefs,
      stopAudio,
      resolveTypeAnswerHtml,
      setShowAnswerSync,
      resolvedTheme,
      fontScale,
      lineHeight,
      hanjaEnabled,
      autoPlayAudio,
      playAvTagList,
    ]
  );

  const handleRate = useCallback(
    async (rating: anki.Rating) => {
      if (answeringRef.current || !showAnswerRef.current) return;
      if (!activeCard || !activeCard.card || !activeCard.states) return;
      const cid = activeCard.card.id!;
      if (anki.toNumber(cid) !== currentCardIdRef.current) return;
      answeringRef.current = true;
      setAnswering(true);
      // Anything loading in the background now describes a stale queue.
      loadGenRef.current++;
      stopAudio();
      try {
        const msTaken = Date.now() - cardStartMsRef.current;
        await anki.answerCard(
          cid,
          activeCard.states,
          rating,
          msTaken,
          prepared?.deckConfig?.capAnswerTimeToSecs
        );
        // A review to upload: the automatic sync on hide uses its short interval again.
        markLocalActivity();
        // The answered card may come straight back (learning step); it is a new review.
        currentCardIdRef.current = null;
        preparedCacheRef.current.delete(anki.toNumber(cid));
        // Link to Anki's undo step so undoing a flag or edit never undoes a grade here.
        const status = await anki.undoStatus().catch(() => null);
        session.record(anki.toNumber(cid), rating !== anki.Rating.AGAIN, status?.lastStep);
        setProgress(session.snapshot());
        raid?.answer(activeCard.card, rating, msTaken, status?.lastStep);
        await loadQueueAndActiveCard(true, 'reset', status);
      } catch (err) {
        if (err instanceof anki.AnkiError) {
          // The backend refused the answer: the card changed under the reviewer (edited or
          // reviewed elsewhere, the day rolled over). Nothing was saved, so show what the
          // queue holds now instead of leaving a card that can never be answered.
          showToast('채점을 저장하지 못해 카드를 다시 불러왔습니다. 한 번 더 채점해 주세요.', 'info');
          preparedCacheRef.current.delete(anki.toNumber(cid));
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
    [activeCard, prepared, stopAudio, loadQueueAndActiveCard, showToast, markLocalActivity, raid]
  );

  const handleUndo = useCallback(async () => {
    if (!canUndo || answeringRef.current) return;
    answeringRef.current = true;
    loadGenRef.current++;
    stopAudio();
    setAnswering(true);
    try {
      const result = await anki.undo();
      session.undo(result.counter, result.newStatus?.lastStep ?? undefined);
      setProgress(session.snapshot());
      raid?.undo(result.counter, result.newStatus?.lastStep ?? undefined);
      preparedCacheRef.current.clear();
      showToast('방금 한 작업을 되돌렸습니다.', 'info');
      await loadQueueAndActiveCard(false);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '되돌릴 수 있는 작업이 없습니다.',
        'error'
      );
    } finally {
      answeringRef.current = false;
      setAnswering(false);
    }
  }, [canUndo, stopAudio, loadQueueAndActiveCard, showToast, raid]);

  const handleRedo = useCallback(async () => {
    if (!canRedo || answeringRef.current) return;
    answeringRef.current = true;
    loadGenRef.current++;
    stopAudio();
    setAnswering(true);
    try {
      const result = await anki.redo();
      session.redo(result.counter, result.newStatus?.lastStep ?? undefined);
      setProgress(session.snapshot());
      raid?.redo(result.counter, result.newStatus?.lastStep ?? undefined);
      preparedCacheRef.current.clear();
      showToast('작업을 다시 실행했습니다.', 'info');
      await loadQueueAndActiveCard(false);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '다시 실행할 작업이 없습니다.',
        'error'
      );
    } finally {
      answeringRef.current = false;
      setAnswering(false);
    }
  }, [canRedo, stopAudio, loadQueueAndActiveCard, showToast, raid]);

  const undoToastAction = useMemo(
    () => ({
      label: '되돌리기',
      onClick: async () => {
        try {
          const result = await anki.undo();
          session.undo(result.counter, result.newStatus?.lastStep ?? undefined);
          setProgress(session.snapshot());
          raid?.undo(result.counter, result.newStatus?.lastStep ?? undefined);
          preparedCacheRef.current.clear();
          await loadQueueAndActiveCard(false);
          showToast('작업을 되돌렸습니다.', 'info');
        } catch {
          showToast('되돌리지 못했습니다.', 'error');
        }
      },
    }),
    [loadQueueAndActiveCard, showToast, raid]
  );

  const handleSetFlag = useCallback(
    async (flag: number) => {
      const cid = activeCard?.card?.id;
      if (cid == null) return;
      const nextFlag = activeFlag === flag && flag !== 0 ? 0 : flag;
      try {
        await anki.setFlag([cid], nextFlag);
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
    [activeCard, activeFlag, showToast]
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
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '별표를 변경하지 못했습니다.',
        'error'
      );
    }
  }, [activeCard, isMarked, showToast]);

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
    const cid = activeCard?.card?.id;
    if (cid == null) return;
    stopAudio();
    try {
      await anki.buryOrSuspendCards([cid], [], anki.BuryOrSuspendMode.BURY_USER);
      showToast('이 카드를 내일까지 숨겼습니다.', 'info', undoToastAction);
      await loadQueueAndActiveCard(false);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '카드를 숨기지 못했습니다.',
        'error'
      );
    }
  }, [activeCard, stopAudio, loadQueueAndActiveCard, showToast, undoToastAction]);

  const handleBuryNote = useCallback(async () => {
    const nid = activeCard?.card?.noteId;
    if (nid == null) return;
    stopAudio();
    try {
      await anki.buryOrSuspendCards([], [nid], anki.BuryOrSuspendMode.BURY_USER);
      showToast('이 노트의 카드를 내일까지 숨겼습니다.', 'info', undoToastAction);
      await loadQueueAndActiveCard(false);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '노트를 숨기지 못했습니다.',
        'error'
      );
    }
  }, [activeCard, stopAudio, loadQueueAndActiveCard, showToast, undoToastAction]);

  const handleSuspendCard = useCallback(async () => {
    const cid = activeCard?.card?.id;
    if (cid == null) return;
    stopAudio();
    try {
      await anki.buryOrSuspendCards([cid], [], anki.BuryOrSuspendMode.SUSPEND);
      showToast('카드를 일시 중지했습니다.', 'info', undoToastAction);
      await loadQueueAndActiveCard(false);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '카드를 일시 중지하지 못했습니다.',
        'error'
      );
    }
  }, [activeCard, stopAudio, loadQueueAndActiveCard, showToast, undoToastAction]);

  const handleSuspendNote = useCallback(async () => {
    const nid = activeCard?.card?.noteId;
    if (nid == null) return;
    stopAudio();
    try {
      await anki.buryOrSuspendCards([], [nid], anki.BuryOrSuspendMode.SUSPEND);
      showToast('이 노트의 모든 카드를 일시 중지했습니다.', 'info', undoToastAction);
      await loadQueueAndActiveCard(false);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '노트를 일시 중지하지 못했습니다.',
        'error'
      );
    }
  }, [activeCard, stopAudio, loadQueueAndActiveCard, showToast, undoToastAction]);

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
      setForgetOpen(false);
      showToast('카드를 새 카드 상태로 되돌렸습니다.', 'success');
      await loadQueueAndActiveCard(false);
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
      const prev = await anki.getConfigString(
        anki.ConfigKeyString.SET_DUE_REVIEWER
      );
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
      setDueDialogOpen(false);
      showToast('복습 날짜를 변경했습니다.', 'success');
      await loadQueueAndActiveCard(false);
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
      setDeleteConfirmOpen(false);
      showToast('노트를 삭제했습니다.', 'success');
      await loadQueueAndActiveCard(false);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '노트를 삭제하지 못했습니다.',
        'error'
      );
    } finally {
      setBusyModal(false);
    }
  };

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
        if (!opts.repeat) void handleSetFlag(flag);
        return true;
      }

      const action = keyIndex.get(token);
      if (!action) return false;
      if (!volumeKeysEnabled && VOLUME_KEY_TOKENS.includes(token)) return false;
      // Resting: no key may flip or grade the card behind the break panel.
      if (onBreak && action !== 'pomodoro' && action !== 'help') return true;

      if (action === 'scrollUp' || action === 'scrollDown') {
        cardFrameRef.current?.scrollCard(action === 'scrollUp' ? 'up' : 'down', Boolean(opts.repeat));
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
          void handleUndo();
          return true;
        case 'redo':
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
          cardFrameRef.current?.hanjaKey('open');
          return true;
        case 'hanjaNext':
          cardFrameRef.current?.hanjaKey('next');
          return true;
        case 'hanjaPrev':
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
      if (document.querySelector('[role="dialog"]')) return false;
      if (!activeCard || ev.alt) return false;
      return handleStudyKeyAction(ev.key, {
        code: ev.code,
        shift: ev.shift,
        ctrl: ev.ctrl,
        meta: ev.meta,
        repeat: ev.repeat,
        source: 'keyboard',
      });
    },
    [activeCard, handleStudyKeyAction]
  );

  // Window keyboard listener
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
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
  }, [handleKeyboardShortcut]);

  // Host SSE hardware key listener
  useEffect(() => {
    return registerKeyHandler((ev) => {
      if (document.querySelector('[role="dialog"]')) return false;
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
  const isEink = resolvedTheme === 'eink';

  const { passed, goal } = progress;
  // With the raid on, its combo (which 끈기 can keep through an Again) is the one shown.
  const combo = raid ? raid.gauges.combo : progress.combo;
  const gritSeq = raid?.fx?.outcome?.grit ? raid.fx.seq : 0;
  const progressPct = goal ? Math.floor(100 * passed / goal) : 0;
  const progressLabel = `이번 학습 목표 ${goal}장 중 맞힌 카드 ${passed}장`;

  const queueCounts: Array<{ queue: number; label: string; name: string; value: number; tone: string }> =
    queued
      ? [
          { queue: 0, label: '새', name: '새 카드', value: queued.newCount ?? 0, tone: 'new' },
          { queue: 1, label: '학', name: '학습 중', value: queued.learningCount ?? 0, tone: 'learn' },
          { queue: 2, label: '복', name: '복습', value: queued.reviewCount ?? 0, tone: 'review' },
        ]
      : [];
  // QueuedCards.Queue: 0 new, 1 learning, 2 review.
  const activeCountQueue: number = activeQueue;

  const flagLabel = FLAG_OPTIONS.find((f) => f.flag === activeFlag)?.label ?? '깃발 없음';

  // Answer-button hints: the first key bound to each action (none when unbound).
  const keyHint = (action: StudyActionId): string => {
    const first = keyBindings[action]?.[0];
    return first ? tokenLabel(first) : '';
  };

  const renderRateButton = (
    rating: anki.Rating,
    tone: 'again' | 'hard' | 'good' | 'easy',
    label: string,
    keyHint: string,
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
      {keyHint && (
        <span className="amgi-rate-key" aria-hidden="true">
          {keyHint}
        </span>
      )}
    </button>
  );

  return (
    <div className="amgi-study-screen">
      <header className="amgi-study-topbar">
        <button
          type="button"
          className="amgi-btn amgi-btn-ghost amgi-btn-icon amgi-study-top-btn"
          aria-label="학습 끝내기"
          title="학습 끝내기"
          onClick={() => {
            stopAudio();
            // The on-screen close button always leaves; Android back closes overlays first.
            goBack('#/decks', { force: true });
          }}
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

        {activeCard && <span className="amgi-study-counts tabular" aria-hidden="true">{passed}/{goal}</span>}

        {combo >= 2 && (
          <span
            key={`${combo}-${gritSeq}`}
            className={`amgi-study-combo tabular ${gritSeq ? 'raid-grit' : ''}`}
            aria-label={`${combo}장 연속 정답`}
            title={`${combo}장 연속 정답`}
          >
            <IconFlameFilled size={22} />
            <span>{combo}</span>
          </span>
        )}

        <button
          type="button"
          className="amgi-btn amgi-btn-ghost amgi-btn-icon amgi-study-top-btn"
          aria-label="되돌리기"
          title="되돌리기 (Ctrl+Z)"
          disabled={!canUndo || answering}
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
            onClick={() => setOverflowOpen(true)}
          >
            <IconMore size={22} strokeWidth={2.2} />
          </button>
        )}
      </header>

      {activeCard && !loading && !error && (
        <div className="amgi-study-info">
          <span className="amgi-study-deck-name">{deckName}</span>
          {pomodoro && !onBreak && (
            <span
              className="amgi-study-pomodoro tabular"
              aria-label={
                pomodoro.phase === 'breakDue'
                  ? '뽀모도로: 이 카드 다음에 쉬는 시간'
                  : `뽀모도로: 쉬는 시간까지 ${pomodoro.minutesLeft}분`
              }
            >
              {pomodoro.phase === 'breakDue' ? '곧 휴식' : `${pomodoro.minutesLeft}분`}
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
      )}

      {/* Main Content Area: Loading / Error / Congrats / Card Stage */}
      {loading ? (
        <LoadingState fill label="카드를 불러오는 중…" />
      ) : error ? (
        <div className="amgi-study-congrats-wrap">
          <div className="amgi-study-error-box">
            <ErrorState
              title="학습 화면을 불러오지 못했습니다"
              message={error}
              onRetry={() => {
                setLoading(true);
                void loadQueueAndActiveCard(false);
              }}
            />
          </div>
        </div>
      ) : pomodoro && onBreak && activeCard && prepared ? (
        <div className="amgi-study-congrats-wrap">
          <div className="amgi-study-break" role="status" aria-live="polite">
            <p className="amgi-study-break-title">
              {pomodoro.phase === 'break' ? '쉬는 시간' : '쉬는 시간 끝'}
            </p>
            <p className="amgi-study-break-text tabular">
              {pomodoro.phase === 'break'
                ? `${pomodoroPrefs.focusMin}분 집중했어요. ${pomodoro.minutesLeft}분 남음`
                : '준비되면 다시 시작하세요.'}
            </p>
            <div className="amgi-study-break-actions">
              <button
                type="button"
                className={`amgi-btn amgi-btn-lg ${
                  pomodoro.phase === 'break' ? 'amgi-btn-secondary' : 'amgi-btn-primary'
                }`}
                onClick={pomodoro.restart}
              >
                {pomodoro.phase === 'break' ? '쉬지 않고 계속' : '다시 시작'}
              </button>
              <button
                type="button"
                className="amgi-btn amgi-btn-ghost amgi-btn-lg"
                onClick={() => {
                  stopAudio();
                  goBack('#/decks', { force: true });
                }}
              >
                학습 끝내기
              </button>
            </div>
          </div>
        </div>
      ) : !activeCard || !prepared ? (
        <div className="amgi-study-congrats-wrap">
          <div className="amgi-study-congrats">
            <span className="amgi-study-congrats-check" aria-hidden="true">
              <IconCheck size={52} strokeWidth={3.2} />
            </span>
            <h2 className="amgi-study-congrats-title">오늘 학습 완료!</h2>
            <p className="amgi-study-congrats-text">
              {studiedTodayText || `${deckName} 덱의 오늘 카드를 모두 마쳤습니다.`}
            </p>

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

            {congratsData && congratsData.secsUntilNextLearn > 0 && (
              <p className="amgi-study-congrats-wait">
                다음 학습 카드가 {formatWaitKo(congratsData.secsUntilNextLearn)} 뒤에 열립니다.
              </p>
            )}

            {(congratsData?.haveSchedBuried || congratsData?.haveUserBuried) && (
              <button
                type="button"
                className="amgi-btn amgi-btn-ghost amgi-btn-sm amgi-study-unbury-btn"
                onClick={() => {
                  void anki
                    .unburyDeck(deckId, anki.UnburyDeckMode.ALL)
                    .then(() => loadQueueAndActiveCard(false))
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

            {raid && <RaidLoot raid={raid} onForge={() => navigate('#/raid')} />}

            <div className="amgi-study-congrats-actions">
              <button
                type="button"
                className="amgi-btn amgi-btn-primary amgi-btn-lg amgi-btn-block"
                onClick={() => navigate('#/decks')}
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
            </div>
          </div>
        </div>
      ) : (
        <>
          {raid && <RaidStrip raid={raid} />}
          <main className="amgi-study-stage">
            <div
              className={`amgi-card amgi-study-card ${activeFlag > 0 ? 'has-flag' : ''}`}
            >
              {activeFlag > 0 && (
                <div
                  className={`amgi-study-flag-stripe amgi-study-flag-stripe-${activeFlag}`}
                  role="img"
                  aria-label={`${flagLabel} 깃발`}
                >
                  {isEink && <span className="amgi-flag-badge">{activeFlag}</span>}
                </div>
              )}

              {isMarked && (
                <span className="amgi-study-mark" role="img" aria-label="별표 표시됨">
                  <IconStar size={22} strokeWidth={2} />
                </span>
              )}

              <div className="amgi-study-frame-wrap">
                <CardFrame
                  ref={cardFrameRef}
                  theme={resolvedTheme}
                  fontScale={fontScale}
                  lineHeight={lineHeight}
                  tapToFlip={!showAnswer && tapToFlip}
                  hanjaEnabled={hanjaEnabled}
                  onFrameReady={() => {
                    frameReadyRef.current = true;
                    if (prepared && !showAnswerRef.current) {
                      sendFrontToFrame(prepared);
                    }
                  }}
                  onCardTap={() => {
                    if (!showAnswerRef.current && tapToFlip) {
                      void handleShowAnswer();
                    }
                  }}
                  onPlaySound={handlePlaySoundTag}
                  onTypeAnsSubmit={(val) => {
                    if (!showAnswerRef.current) {
                      void handleShowAnswer(val);
                    }
                  }}
                  onHanjaLookup={(text, sentence) => {
                    void host.host
                      .hanjaLookup({ text, sentence })
                      .catch(() => undefined);
                  }}
                  onBridgeCommand={handleBridgeCommand}
                  onKey={handleKeyboardShortcut}
                  onInputFocusChange={setCardInputFocused}
                />
              </div>

              {showTimer && (
                <span
                  className={`amgi-study-timer tabular ${isMarked ? 'beside-mark' : ''}`}
                  aria-label={`이 카드를 본 시간 ${elapsedSecs}초`}
                >
                  {elapsedSecs}초
                </span>
              )}

              {currentSideAvTags.length > 0 && (
                <div className="amgi-study-card-pills">
                  {currentSideAvTags.length > 0 && (
                    <button
                      type="button"
                      className={`amgi-study-pill amgi-study-pill-audio ${isAudioPlaying ? 'is-playing' : ''}`}
                      onClick={handleReplayAudio}
                    >
                      <IconVolume size={18} strokeWidth={2.2} />
                      <span>{isAudioPlaying ? '재생 중' : '다시 듣기'}</span>
                    </button>
                  )}
                </div>
              )}

              <WhiteboardOverlay
                open={whiteboardOpen}
                cardKey={prepared.cardId}
                theme={resolvedTheme}
                onClose={() => setWhiteboardOpen(false)}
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

      {/* Flag Picker Sheet */}
      <SheetOrDialog
        open={flagPickerOpen}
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

      {/* Overflow Menu (Anki Complete Study Actions) */}
      <ActionMenu
        open={overflowOpen}
        onClose={() => setOverflowOpen(false)}
        title="학습 도구"
        subtitle={deckName}
        items={[
          ...(canRedo
            ? [
                {
                  id: 'redo',
                  label: '다시 실행',
                  description: '방금 되돌린 작업을 다시 적용합니다 (Ctrl+Shift+Z)',
                  icon: <IconRedo size={18} />,
                  onSelect: () => void handleRedo(),
                },
              ]
            : []),
          {
            id: 'edit-note',
            label: '노트 편집',
            description: '이 카드의 노트를 고칩니다 (E)',
            icon: <IconEdit size={18} />,
            onSelect: () => {
              const nid = activeCard?.card?.noteId;
              if (nid !== undefined) {
                stopAudio();
                navigate(`#/note/${anki.toNumber(nid)}?from=study`);
              }
            },
          },
          {
            id: 'flag',
            label: activeFlag > 0 ? `깃발 · ${flagLabel}` : '깃발',
            description: '카드에 색 깃발을 붙입니다 (Ctrl+1~7)',
            icon: <IconFlag size={18} />,
            onSelect: () => setFlagPickerOpen(true),
          },
          {
            id: 'toggle-mark',
            label: isMarked ? '표시 해제 (별표)' : '표시(별표)',
            description: '노트에 별표를 붙이거나 뗍니다 (*)',
            icon: <IconStar size={18} />,
            onSelect: () => void handleToggleMark(),
          },
          {
            id: 'toggle-whiteboard',
            label: whiteboardOpen ? '필기장 끄기' : '필기장 켜기 (S펜·손글씨)',
            description: '화면 위에 직접 써보며 한자·단어를 연습합니다 (B)',
            icon: <IconPen size={18} />,
            onSelect: () => setWhiteboardOpen((v) => !v),
          },
          {
            id: 'replay-audio',
            label: '오디오 다시 재생',
            description: '지금 보이는 면의 소리를 다시 들려줍니다 (R)',
            icon: <IconVolume size={18} />,
            onSelect: () => handleReplayAudio(),
          },
          {
            id: 'bury-card',
            label: '카드 숨기기',
            description: '내일까지 이 카드를 건너뜁니다 (-)',
            icon: <IconEye size={18} />,
            onSelect: () => void handleBuryCard(),
          },
          {
            id: 'bury-note',
            label: '노트 숨기기',
            description: '같은 노트의 다른 카드도 내일까지 숨깁니다 (=)',
            icon: <IconEye size={18} />,
            onSelect: () => void handleBuryNote(),
          },
          {
            id: 'suspend-card',
            label: '카드 일시 중지',
            description: '직접 풀기 전까지 이 카드가 나오지 않습니다 (@)',
            icon: <IconRefresh size={18} />,
            onSelect: () => void handleSuspendCard(),
          },
          {
            id: 'suspend-note',
            label: '노트 전체 일시 중지',
            description: '이 노트에 속한 모든 카드를 일시 중지합니다 (!)',
            icon: <IconRefresh size={18} />,
            onSelect: () => void handleSuspendNote(),
          },
          {
            id: 'forget-card',
            label: '처음부터 다시',
            description: '이 카드를 새 카드 상태로 초기화합니다',
            icon: <IconRefresh size={18} />,
            onSelect: () => void openForgetDialog(),
          },
          {
            id: 'set-due',
            label: '복습 날짜 지정',
            icon: <IconDeck size={18} />,
            onSelect: () => void openSetDueDialog(),
          },
          {
            id: 'card-info',
            label: '카드 정보',
            icon: <IconSearch size={18} />,
            onSelect: () => {
              const cid = activeCard?.card?.id;
              if (cid !== undefined) setCardInfoId(anki.toNumber(cid));
            },
          },
          {
            id: 'deck-options',
            label: '덱 설정',
            icon: <IconSettings size={18} />,
            onSelect: () => {
              const targetDid = activeCard?.card?.deckId
                ? anki.toNumber(activeCard.card.deckId)
                : deckId;
              stopAudio();
              navigate(`#/deck-options/${targetDid}`);
            },
          },
          {
            id: 'toggle-two-button',
            label: twoButtonMode ? '4버튼 모드로 전환' : '2버튼 모드로 전환',
            description: twoButtonMode
              ? '다시 · 어려움 · 알맞음 · 쉬움 4개 버튼 사용'
              : '모름 · 암기 완료 2개 버튼만 사용',
            icon: <IconSettings size={18} />,
            onSelect: () => {
              void setPref('study.twoButton', !twoButtonMode);
            },
          },
          {
            id: 'toggle-pomodoro',
            label: pomodoroPrefs.enabled ? '뽀모도로 끄기' : '뽀모도로 켜기',
            description: `${pomodoroPrefs.focusMin}분 집중 · ${pomodoroPrefs.breakMin}분 휴식 (설정 › 학습에서 변경)`,
            icon: <IconClock size={18} />,
            onSelect: togglePomodoro,
          },
          {
            id: 'toggle-raid',
            label: raidOn ? '레이드 표시 끄기' : '레이드 표시 켜기',
            description: '답할 때마다 몬스터를 공격하는 기억 레이드',
            icon: <IconSpark size={18} />,
            onSelect: () => void setPref(RAID_ENABLED_PREF, !raidOn),
          },
          {
            id: 'shortcuts-help',
            label: '키보드 단축키 안내',
            icon: <IconKeyboard size={18} />,
            onSelect: () => setShortcutsOpen(true),
          },
          {
            id: 'delete-note',
            label: '노트 삭제',
            icon: <IconTrash size={18} />,
            destructive: true,
            onSelect: () => void openDeleteDialog(),
          },
        ]}
      />

      {/* Keyboard Shortcuts Guide Sheet: the current bindings by group */}
      <SheetOrDialog
        open={shortcutsOpen}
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
              navigate('#/settings/keys');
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

      {/* Forget Card Modal */}
      <SheetOrDialog
        open={forgetOpen}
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

      {/* Set Due Date Modal */}
      <SheetOrDialog
        open={dueDialogOpen}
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

      {/* Delete Note Confirm Modal */}
      <SheetOrDialog
        open={deleteConfirmOpen}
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

      {/* Card Info Modal */}
      <SheetOrDialog
        open={cardInfoId !== null}
        onClose={() => setCardInfoId(null)}
        title="카드 정보"
        maxWidth={640}
      >
        {cardInfoId !== null && (
          <iframe
            className="amgi-cardinfo-frame"
            title="카드 정보"
            src={`/card-info/${cardInfoId}?theme=${encodeURIComponent(resolvedTheme)}`}
          />
        )}
      </SheetOrDialog>

      {/* Custom Study Modal from Congrats Screen */}
      <SheetOrDialog
        open={customOpen}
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
                    bumpCollection();
                    if (
                      customPreset === 'newLimitDelta' ||
                      customPreset === 'reviewLimitDelta'
                    ) {
                      await loadQueueAndActiveCard(false);
                    } else {
                      const filteredId = await anki.customStudySessionDeckId();
                      if (filteredId && filteredId !== deckId) {
                        navigate(`#/study/${filteredId}`);
                      } else {
                        await loadQueueAndActiveCard(false);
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
    </div>
  );
};

export default StudyView;
