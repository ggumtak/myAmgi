import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as anki from '../../anki';
import { toNumber, UpdateDeckConfigsMode } from '../../anki';
import { useApp } from '../../context/AppContext';
import {
  ErrorState,
  IconArrowLeft,
  IconCheck,
  IconSpark,
  LoadingState,
  SectionCard,
  SettingRow,
  SheetOrDialog,
  Switch,
  hasOpenModal,
  useToast,
} from '../../ui';
import { AnkiIframeView } from '../shared/AnkiIframeView';
import {
  LEARN_STEP_PRESETS,
  QUICK_PRESETS,
  RELEARN_STEP_PRESETS,
  applyTouchedDraft,
  clampIntDraft,
  configsForSave,
  countSubdecks,
  formatIntervalDaysHint,
  formatStepsToText,
  getRetentionGuide,
  getReviewOrderOptions,
  hasInterdaySteps,
  matchingQuickPresetId,
  parseStepsText,
  stepMaxInterval,
  type DraftKey,
  type QuickPreset,
} from './deckOptionsLogic';
import { inTurn } from '../../collectionTurn';
import { copy } from '../../copy/edits';
import { Disclosure } from './Disclosure';
import './options.css';

function parseDateToMs(dateStr: string | null | undefined): number {
  if (!dateStr || !dateStr.trim()) return 0;
  const parsed = Date.parse(dateStr.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export const DeckOptionsView: React.FC<{ deckId: number }> = ({ deckId }) => {
  const { bumpCollection, goBack, registerBackHandler } = useApp();
  const { showToast } = useToast();

  const [data, setData] = useState<anki.DeckConfigsForUpdate | null>(null);
  const [subdeckCount, setSubdeckCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorLog, setLoadErrorLog] = useState<string | undefined>(undefined);

  const [selectedConfigId, setSelectedConfigId] = useState<number>(1);
  const selectedConfigIdRef = useRef(selectedConfigId);
  selectedConfigIdRef.current = selectedConfigId;
  const [pendingPresetId, setPendingPresetId] = useState<number | null>(null);
  const [applyToSubdecks, setApplyToSubdecks] = useState(false);

  // Editable numeric fields (paired with string drafts so typing/backspacing never fights)
  const [newPerDay, setNewPerDay] = useState(20);
  const [newPerDayDraft, setNewPerDayDraft] = useState('20');
  const [reviewsPerDay, setReviewsPerDay] = useState(200);
  const [reviewsPerDayDraft, setReviewsPerDayDraft] = useState('200');
  const [learnStepsText, setLearnStepsText] = useState('1m 10m');
  const [relearnStepsText, setRelearnStepsText] = useState('10m');

  const [fsrsEnabled, setFsrsEnabled] = useState(false);
  const [initialFsrsEnabled, setInitialFsrsEnabled] = useState(false);
  const [desiredRetentionPct, setDesiredRetentionPct] = useState(90);
  const [maxReviewInterval, setMaxReviewInterval] = useState(36500);
  const [maxReviewIntervalDraft, setMaxReviewIntervalDraft] = useState('36500');
  const [optimizedParams, setOptimizedParams] = useState<number[] | null>(null);
  const [optimizeStatusMsg, setOptimizeStatusMsg] = useState<string | null>(null);
  const [optimizing, setOptimizing] = useState(false);
  const [computingRetention, setComputingRetention] = useState(false);

  // Display order
  const [newGatherPriority, setNewGatherPriority] = useState(0);
  const [newSortOrder, setNewSortOrder] = useState(0);
  const [newMix, setNewMix] = useState(0);
  const [reviewOrder, setReviewOrder] = useState(0);

  // Lapses / Leech
  const [leechThreshold, setLeechThreshold] = useState(8);
  const [leechThresholdDraft, setLeechThresholdDraft] = useState('8');
  const [leechAction, setLeechAction] = useState(1);

  const [buryNew, setBuryNew] = useState(false);
  const [buryReviews, setBuryReviews] = useState(false);
  const [buryInterdayLearning, setBuryInterdayLearning] = useState(false);

  const [disableAutoplay, setDisableAutoplay] = useState(false);
  const [skipQuestionAudio, setSkipQuestionAudio] = useState(false);
  const [showTimer, setShowTimer] = useState(false);
  const [stopTimerOnAnswer, setStopTimerOnAnswer] = useState(false);
  const [capAnswerSecs, setCapAnswerSecs] = useState(60);
  const [capAnswerSecsDraft, setCapAnswerSecsDraft] = useState('60');

  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [showOfficialIframe, setShowOfficialIframe] = useState(false);
  // Inner-config keys the user edited since the draft was last hydrated. Only these are
  // written back on save, so display normalisation never changes untouched settings.
  const touchedRef = useRef<Set<DraftKey>>(new Set());

  const touch = useCallback((...keys: DraftKey[]) => {
    for (const k of keys) touchedRef.current.add(k);
    setDirty(true);
  }, []);

  const hydrateDraftFromConfig = useCallback(
    (
      cfg: anki.DeckConfig['config'] | undefined,
      fallbackLimits?: anki.DeckConfigsForUpdate['currentDeck']
    ) => {
      touchedRef.current = new Set();
      const loadedNew = cfg?.newPerDay ?? 20;
      const loadedReviews = cfg?.reviewsPerDay ?? 200;
      setNewPerDay(loadedNew);
      setNewPerDayDraft(String(loadedNew));
      setReviewsPerDay(loadedReviews);
      setReviewsPerDayDraft(String(loadedReviews));
      setLearnStepsText(formatStepsToText(cfg?.learnSteps));
      setRelearnStepsText(formatStepsToText(cfg?.relearnSteps));

      const rawRet = cfg?.desiredRetention ?? fallbackLimits?.limits?.desiredRetention ?? 0.9;
      const pct = Math.min(97, Math.max(70, Math.round(rawRet * 100)));
      setDesiredRetentionPct(pct);
      const loadedMaxIvl = Math.max(1, Math.min(36500, cfg?.maximumReviewInterval ?? 36500));
      setMaxReviewInterval(loadedMaxIvl);
      setMaxReviewIntervalDraft(String(loadedMaxIvl));
      setOptimizedParams(null);
      setOptimizeStatusMsg(null);

      setNewGatherPriority(cfg?.newCardGatherPriority ?? 0);
      setNewSortOrder(cfg?.newCardSortOrder ?? 0);
      setNewMix(cfg?.newMix ?? 0);
      setReviewOrder(cfg?.reviewOrder ?? 0);

      const loadedLeech = Math.max(2, Math.min(99, cfg?.leechThreshold ?? 8));
      setLeechThreshold(loadedLeech);
      setLeechThresholdDraft(String(loadedLeech));
      setLeechAction(cfg?.leechAction ?? 1);

      setBuryNew(Boolean(cfg?.buryNew));
      setBuryReviews(Boolean(cfg?.buryReviews));
      setBuryInterdayLearning(Boolean(cfg?.buryInterdayLearning));

      setDisableAutoplay(Boolean(cfg?.disableAutoplay));
      setSkipQuestionAudio(Boolean(cfg?.skipQuestionWhenReplayingAnswer));
      setShowTimer(Boolean(cfg?.showTimer));
      setStopTimerOnAnswer(Boolean(cfg?.stopTimerOnAnswer));
      const loadedCap = Math.max(10, Math.min(600, cfg?.capAnswerTimeToSecs ?? 60));
      setCapAnswerSecs(loadedCap);
      setCapAnswerSecsDraft(String(loadedCap));
    },
    []
  );

  const loadOptions = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setLoadErrorLog(undefined);
    try {
      const [res, deckNames] = await Promise.all([
        anki.getDeckConfigsForUpdate(deckId),
        anki.getDeckNames(false, true).catch(() => null),
      ]);
      setData(res);
      const childCount = deckNames ? countSubdecks(res.currentDeck?.name, deckNames) : null;
      setSubdeckCount(childCount);

      const targetConfigId = toNumber(res.currentDeck?.configId, 1);
      const matched =
        res.allConfig?.find((c) => toNumber(c.config?.id) === targetConfigId) ??
        res.allConfig?.[0];
      const matchedId = toNumber(matched?.config?.id, targetConfigId);
      setSelectedConfigId(matchedId);
      setPendingPresetId(null);
      setApplyToSubdecks(false);

      const fsrsOn = Boolean(res.fsrs);
      setFsrsEnabled(fsrsOn);
      setInitialFsrsEnabled(fsrsOn);

      const cfg = matched?.config?.config ?? res.defaults?.config;
      hydrateDraftFromConfig(cfg, res.currentDeck);
      setDirty(false);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : '덱 설정을 불러오는 중 오류가 발생했습니다.'
      );
      setLoadErrorLog(err instanceof Error ? err.stack || err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [deckId, hydrateDraftFromConfig]);

  useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  useEffect(() => {
    if (!showOfficialIframe) return;
    return registerBackHandler(() => {
      setShowOfficialIframe(false);
      void loadOptions();
      return true;
    });
  }, [showOfficialIframe, registerBackHandler, loadOptions]);

  useEffect(() => {
    if (showOfficialIframe || !dirty) return;
    return registerBackHandler(() => {
      setDiscardOpen(true);
      return true;
    });
  }, [showOfficialIframe, dirty, registerBackHandler]);

  const activeEntry = useMemo(() => {
    if (!data?.allConfig?.length) return null;
    return (
      data.allConfig.find((c) => toNumber(c.config?.id) === selectedConfigId) ??
      data.allConfig[0]
    );
  }, [data, selectedConfigId]);

  const activeConfig = activeEntry?.config ?? null;
  const activeUseCount = activeEntry?.useCount ?? 1;

  const learnStepsParsed = useMemo(() => parseStepsText(learnStepsText), [learnStepsText]);
  const relearnStepsParsed = useMemo(
    () => parseStepsText(relearnStepsText),
    [relearnStepsText]
  );

  const showLearnInterdayWarn =
    fsrsEnabled && learnStepsParsed.valid && hasInterdaySteps(learnStepsParsed.steps);
  const showRelearnInterdayWarn =
    fsrsEnabled && relearnStepsParsed.valid && hasInterdaySteps(relearnStepsParsed.steps);

  const resolvedNewPerDay = clampIntDraft(newPerDayDraft, newPerDay, 0, 9999);
  const resolvedReviewsPerDay = clampIntDraft(reviewsPerDayDraft, reviewsPerDay, 0, 9999);
  const resolvedMaxInterval = clampIntDraft(maxReviewIntervalDraft, maxReviewInterval, 1, 36500);
  const resolvedLeechThreshold = clampIntDraft(leechThresholdDraft, leechThreshold, 2, 99);
  const resolvedCapAnswerSecs = clampIntDraft(capAnswerSecsDraft, capAnswerSecs, 10, 600);

  const activeQuickPresetId = useMemo(
    () =>
      learnStepsParsed.valid && relearnStepsParsed.valid
        ? matchingQuickPresetId({
            newPerDay: resolvedNewPerDay,
            reviewsPerDay: resolvedReviewsPerDay,
            learnSteps: learnStepsParsed.steps,
            relearnSteps: relearnStepsParsed.steps,
            fsrsEnabled,
            desiredRetentionPct,
          })
        : null,
    [
      resolvedNewPerDay,
      resolvedReviewsPerDay,
      learnStepsParsed,
      relearnStepsParsed,
      fsrsEnabled,
      desiredRetentionPct,
    ]
  );

  const applyPresetSelection = useCallback(
    (nextConfigId: number) => {
      setSelectedConfigId(nextConfigId);
      const matched = data?.allConfig?.find((c) => toNumber(c.config?.id) === nextConfigId);
      if (matched?.config?.config) {
        hydrateDraftFromConfig(matched.config.config, data?.currentDeck);
      }
      setDirty(true);
    },
    [data, hydrateDraftFromConfig]
  );

  const handleSelectPreset = (nextConfigId: number) => {
    if (nextConfigId === selectedConfigId) return;
    if (dirty) {
      setPendingPresetId(nextConfigId);
      return;
    }
    applyPresetSelection(nextConfigId);
  };

  const handleApplyQuickPreset = (preset: QuickPreset) => {
    setNewPerDay(preset.newPerDay);
    setNewPerDayDraft(String(preset.newPerDay));
    setReviewsPerDay(preset.reviewsPerDay);
    setReviewsPerDayDraft(String(preset.reviewsPerDay));
    setLearnStepsText(formatStepsToText(preset.learnSteps));
    setRelearnStepsText(formatStepsToText(preset.relearnSteps));
    const touchedKeys: DraftKey[] = ['newPerDay', 'reviewsPerDay', 'learnSteps', 'relearnSteps'];
    // Only modify desiredRetention when FSRS is enabled.
    if (fsrsEnabled) {
      setDesiredRetentionPct(Math.round(preset.desiredRetention * 100));
      touchedKeys.push('desiredRetention');
    }
    touch(...touchedKeys);
    showToast(`‘${preset.title}’ 추천 값을 채웠습니다. 오른쪽 위 ‘저장’을 눌러 주세요.`, 'info');
  };

  const handleOptimizeFsrs = async () => {
    if (!activeConfig?.config || optimizing) return;
    const configId = selectedConfigId;
    if (!relearnStepsParsed.valid) {
      showToast('다시 외우는 간격을 먼저 올바르게 입력해 주세요. (예: 10m)', 'error');
      return;
    }
    setOptimizing(true);
    setOptimizeStatusMsg(null);
    try {
      const inner = activeConfig.config;
      const currentParams =
        optimizedParams ??
        (inner.fsrsParams_6 && inner.fsrsParams_6.length > 0
          ? inner.fsrsParams_6
          : inner.fsrsParams_5 && inner.fsrsParams_5.length > 0
            ? inner.fsrsParams_5
            : inner.fsrsParams_4 && inner.fsrsParams_4.length > 0
              ? inner.fsrsParams_4
              : []);
      const search = inner.paramSearch?.trim() || `preset:"${activeConfig.name || 'Default'}"`;
      const res = await anki.computeFsrsWeights({
        search,
        currentParams,
        ignoreRevlogsBeforeMs: parseDateToMs(inner.ignoreRevlogsBeforeDate),
        numOfRelearningSteps: relearnStepsParsed.steps.length,
        healthCheck: Boolean(data?.fsrsHealthCheck),
      });

      // The result belongs to the preset it was computed for.
      if (selectedConfigIdRef.current !== configId) return;
      const count = res.fsrsItems ?? 0;
      if (res.params && res.params.length > 0) {
        setOptimizedParams(res.params);
        setDirty(true);
        setOptimizeStatusMsg(
          `학습 기록 ${count.toLocaleString('ko-KR')}건을 분석해 맞춤 간격을 계산했습니다. ‘저장’을 누르면 적용됩니다.`
        );
      } else {
        setOptimizeStatusMsg(
          `아직 복습 기록이 부족합니다(${count.toLocaleString('ko-KR')}건). 카드가 더 쌓이면 자동으로 더 정확해집니다.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('부족') || msg.includes('enough') || msg.includes('review')) {
        setOptimizeStatusMsg(
          '아직 복습 기록이 부족합니다. 카드가 더 쌓이면 자동으로 더 정확해집니다.'
        );
      } else {
        setOptimizeStatusMsg(
          msg || '복습 기록을 분석하지 못했습니다. 기록이 더 쌓인 뒤 다시 시도해 주세요.'
        );
      }
    } finally {
      setOptimizing(false);
    }
  };

  const handleComputeOptimalRetention = async () => {
    if (!activeConfig?.config || computingRetention) return;
    const configId = selectedConfigId;
    setComputingRetention(true);
    setOptimizeStatusMsg(null);
    try {
      const inner = activeConfig.config;
      const currentParams =
        optimizedParams ??
        (inner.fsrsParams_6 && inner.fsrsParams_6.length > 0
          ? inner.fsrsParams_6
          : inner.fsrsParams_5 && inner.fsrsParams_5.length > 0
            ? inner.fsrsParams_5
            : inner.fsrsParams_4 && inner.fsrsParams_4.length > 0
              ? inner.fsrsParams_4
              : []);
      const search = inner.paramSearch?.trim() || `preset:"${activeConfig.name || 'Default'}"`;
      const optimal = await anki.computeOptimalRetention({
        params: currentParams,
        desiredRetention: Number((desiredRetentionPct / 100).toFixed(2)),
        deckSize: 1000,
        daysToSimulate: 365,
        newLimit: Math.max(1, resolvedNewPerDay),
        reviewLimit: Math.max(1, resolvedReviewsPerDay),
        maxInterval: Math.max(1, resolvedMaxInterval),
        search,
        newCardsIgnoreReviewLimit: Boolean(data?.newCardsIgnoreReviewLimit),
        easyDaysPercentages: inner.easyDaysPercentages ?? [1, 1, 1, 1, 1, 1, 1],
        reviewOrder,
        suspendAfterLapseCount: leechAction === 0 ? resolvedLeechThreshold : 0,
        historicalRetention: inner.historicalRetention ?? 0.9,
        learningStepCount: learnStepsParsed.steps.length,
        relearningStepCount: relearnStepsParsed.steps.length,
      });
      if (selectedConfigIdRef.current !== configId) return;
      const pct = Math.min(97, Math.max(70, Math.round(optimal * 100)));
      setDesiredRetentionPct(pct);
      touch('desiredRetention');
      setOptimizeStatusMsg(
        `최소 시간으로 최대 암기 효율을 내는 추천 목표 기억률은 ${pct}%입니다.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setOptimizeStatusMsg(
        msg || '복습 기록이 더 쌓이면 최적 목표 기억률을 계산할 수 있습니다.'
      );
    } finally {
      setComputingRetention(false);
    }
  };

  const handleSave = useCallback(async () => {
    if (!data || !activeConfig || saving) return;
    if (!learnStepsParsed.valid || !relearnStepsParsed.valid) {
      showToast(
        !learnStepsParsed.valid
          ? '처음 외우는 간격 형식을 확인해 주세요. (예: 1m 10m)'
          : '다시 외우는 간격 형식을 확인해 주세요. (예: 10m)',
        'error'
      );
      return;
    }

    const finalNewPerDay = clampIntDraft(newPerDayDraft, newPerDay, 0, 9999);
    const finalReviewsPerDay = clampIntDraft(reviewsPerDayDraft, reviewsPerDay, 0, 9999);
    const finalMaxInterval = clampIntDraft(maxReviewIntervalDraft, maxReviewInterval, 1, 36500);
    const finalLeechThreshold = clampIntDraft(leechThresholdDraft, leechThreshold, 2, 99);
    const finalCapAnswerSecs = clampIntDraft(capAnswerSecsDraft, capAnswerSecs, 10, 600);

    setNewPerDay(finalNewPerDay);
    setNewPerDayDraft(String(finalNewPerDay));
    setReviewsPerDay(finalReviewsPerDay);
    setReviewsPerDayDraft(String(finalReviewsPerDay));
    setMaxReviewInterval(finalMaxInterval);
    setMaxReviewIntervalDraft(String(finalMaxInterval));
    setLeechThreshold(finalLeechThreshold);
    setLeechThresholdDraft(String(finalLeechThreshold));
    setCapAnswerSecs(finalCapAnswerSecs);
    setCapAnswerSecsDraft(String(finalCapAnswerSecs));

    setSaving(true);
    try {
      const targetConfigId = toNumber(activeConfig.id);
      const retentionDecimal = Number((desiredRetentionPct / 100).toFixed(2));
      const effectiveApplySubdecks = subdeckCount === 0 ? false : applyToSubdecks;

      const saved = await inTurn(async () => {
        const stored = await anki.getDeckConfigsForUpdate(deckId);
        const configs = configsForSave(data, stored, targetConfigId, (inner) => {
          const nextInner = applyTouchedDraft(
            inner,
            {
              newPerDay: finalNewPerDay,
              reviewsPerDay: finalReviewsPerDay,
              learnSteps: learnStepsParsed.steps,
              relearnSteps: relearnStepsParsed.steps,
              desiredRetention: retentionDecimal,
              maximumReviewInterval: finalMaxInterval,
              newCardGatherPriority: newGatherPriority,
              newCardSortOrder: newSortOrder,
              newMix,
              reviewOrder,
              leechThreshold: finalLeechThreshold,
              leechAction,
              buryNew,
              buryReviews,
              buryInterdayLearning,
              disableAutoplay,
              skipQuestionWhenReplayingAnswer: skipQuestionAudio,
              showTimer,
              stopTimerOnAnswer,
              capAnswerTimeToSecs: finalCapAnswerSecs,
            },
            touchedRef.current
          );

          if (optimizedParams && optimizedParams.length > 0) {
            if (optimizedParams.length >= 21 || (inner.fsrsParams_6?.length ?? 0) > 0) {
              nextInner.fsrsParams_6 = optimizedParams;
            } else {
              nextInner.fsrsParams_5 = optimizedParams;
            }
          }

          return nextInner;
        });
        if (!configs) return false;

        await anki.updateDeckConfigs({
          targetDeckId: deckId,
          // Anki assigns the LAST config to targetDeckId (and children when APPLY_TO_CHILDREN).
          configs,
          removedConfigIds: [],
          mode: effectiveApplySubdecks
            ? UpdateDeckConfigsMode.UPDATE_DECK_CONFIGS_MODE_APPLY_TO_CHILDREN
            : UpdateDeckConfigsMode.UPDATE_DECK_CONFIGS_MODE_NORMAL,
          cardStateCustomizer: stored.cardStateCustomizer ?? '',
          limits: stored.currentDeck?.limits ?? undefined,
          newCardsIgnoreReviewLimit: Boolean(stored.newCardsIgnoreReviewLimit),
          fsrs: fsrsEnabled === initialFsrsEnabled ? Boolean(stored.fsrs) : fsrsEnabled,
          applyAllParentLimits: Boolean(stored.applyAllParentLimits),
          fsrsReschedule: false,
          fsrsHealthCheck: Boolean(stored.fsrsHealthCheck),
        });
        return true;
      });
      if (!saved) {
        showToast(copy['options.changed'], 'error');
        return;
      }

      bumpCollection();
      showToast(
        effectiveApplySubdecks
          ? '학습 옵션을 저장하고 하위 덱에도 적용했습니다.'
          : '학습 옵션을 저장했습니다.',
        'success'
      );
      setDirty(false);
      goBack(`#/deck/${deckId}`, { force: true });
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '학습 옵션을 저장하지 못했습니다.',
        'error'
      );
    } finally {
      setSaving(false);
    }
  }, [
    data,
    activeConfig,
    saving,
    learnStepsParsed,
    relearnStepsParsed,
    newPerDayDraft,
    newPerDay,
    reviewsPerDayDraft,
    reviewsPerDay,
    maxReviewIntervalDraft,
    maxReviewInterval,
    leechThresholdDraft,
    leechThreshold,
    capAnswerSecsDraft,
    capAnswerSecs,
    desiredRetentionPct,
    subdeckCount,
    applyToSubdecks,
    newGatherPriority,
    newSortOrder,
    newMix,
    reviewOrder,
    leechAction,
    buryNew,
    buryReviews,
    buryInterdayLearning,
    disableAutoplay,
    skipQuestionAudio,
    showTimer,
    stopTimerOnAnswer,
    optimizedParams,
    deckId,
    fsrsEnabled,
    initialFsrsEnabled,
    bumpCollection,
    showToast,
    goBack,
  ]);

  // Ctrl+S / Cmd+S shortcut to save options from anywhere on the screen
  useEffect(() => {
    if (showOfficialIframe) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasOpenModal()) return;
      if (e.isComposing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (dirty && !saving && !loading && !loadError) {
          void handleSave();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showOfficialIframe, dirty, saving, loading, loadError, handleSave]);

  if (showOfficialIframe) {
    return (
      <AnkiIframeView
        path={`/deck-options/${deckId}`}
        title="학습 옵션으로 돌아가기"
        onClose={() => {
          setShowOfficialIframe(false);
          void loadOptions();
        }}
      />
    );
  }

  const deckName = data?.currentDeck?.name || '덱';
  const limits = data?.currentDeck?.limits;
  const daysSinceOpt = data?.daysSinceLastFsrsOptimize ?? 0;
  const retentionGuide = getRetentionGuide(desiredRetentionPct);
  const reviewOrderOptions = getReviewOrderOptions(reviewOrder);
  const showSubdeckOption = subdeckCount === null || subdeckCount > 0;
  const advancedHint = showSubdeckOption
    ? '하위 덱 · 최대 간격 · 표시 순서 · 미루기 · 소리'
    : '최대 간격 · 표시 순서 · 거머리 · 미루기 · 소리';

  return (
    <div className="amgi-options-shell">
      <header className="amgi-topbar has-back">
        <div className="amgi-topbar-left">
          <button
            type="button"
            className="amgi-btn amgi-btn-ghost amgi-btn-icon"
            onClick={() => goBack(`#/deck/${deckId}`)}
            aria-label="뒤로 가기"
          >
            <IconArrowLeft size={20} />
          </button>
          <div className="amgi-options-topbar-title-wrap">
            <h1 className="amgi-topbar-title">학습 옵션</h1>
            <span className="amgi-options-deck-sub">{deckName}</span>
          </div>
        </div>
        <div className="amgi-topbar-right amgi-topbar-actions">
          <button
            type="button"
            className={`amgi-btn amgi-btn-sm amgi-options-save-btn ${
              dirty ? 'amgi-btn-primary is-dirty' : 'amgi-btn-secondary is-clean'
            }`}
            data-dirty={dirty ? 'true' : undefined}
            disabled={!dirty || loading || saving || Boolean(loadError)}
            onClick={() => void handleSave()}
          >
            {!saving && <IconCheck size={16} />}
            <span>{saving ? '저장 중…' : dirty ? '저장' : '저장됨'}</span>
          </button>
        </div>
      </header>

      <main className="amgi-options-body">
        {loading ? (
          <LoadingState label="덱 옵션을 불러오는 중…" />
        ) : loadError ? (
          <>
            <ErrorState
              title="덱 설정을 불러오지 못했습니다"
              message={loadError}
              errorLog={loadErrorLog}
              onRetry={() => void loadOptions()}
            />
            <div className="amgi-card amgi-options-escape">
              <p className="amgi-options-escape-hint">
                문제가 계속되면 Anki 기본 설정 화면을 바로 열 수 있습니다.
              </p>
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary"
                onClick={() => setShowOfficialIframe(true)}
              >
                Anki 원본 고급 설정 열기
              </button>
            </div>
          </>
        ) : (
          <>
            {/* Preset selector + shared-preset warning */}
            <SectionCard title="프리셋">
              {(data?.allConfig?.length ?? 0) > 1 ? (
                <div className="amgi-options-subrow">
                  <label htmlFor="opt-preset-select" className="amgi-options-subrow-label">
                    현재 프리셋
                  </label>
                  <select
                    id="opt-preset-select"
                    className="amgi-select"
                    value={selectedConfigId}
                    disabled={optimizing || computingRetention}
                    onChange={(e) => handleSelectPreset(Number(e.target.value))}
                  >
                    {(data?.allConfig ?? []).map((entry) => {
                      const cid = toNumber(entry.config?.id);
                      const count = entry.useCount ?? 0;
                      return (
                        <option key={cid} value={cid}>
                          {entry.config?.name || '기본'} ({count}개 덱 사용)
                        </option>
                      );
                    })}
                  </select>
                </div>
              ) : (
                <div className="amgi-options-subrow">
                  <div className="amgi-options-subrow-top">
                    <span className="amgi-options-subrow-label">현재 프리셋</span>
                    <span className="amgi-options-subrow-value">
                      {activeConfig?.name || 'Default'} ({activeUseCount}개 덱)
                    </span>
                  </div>
                </div>
              )}

              {activeUseCount > 1 && (
                <div className="amgi-options-inline-note" role="note">
                  이 프리셋은 <strong>{activeUseCount}개 덱</strong>이 함께 써요. 저장하면 모두
                  함께 바뀌어요.
                </div>
              )}
            </SectionCard>

            {/* Promoted Quick-start Recommended Presets */}
            <SectionCard title="빠른 추천 설정">
              <div className="amgi-options-subrow">
                <span className="amgi-options-subrow-desc">
                  학습 목적에 맞는 추천 값을 한 번에 채워요
                </span>
                <div className="amgi-preset-strip" role="group" aria-label="빠른 추천 설정">
                  {QUICK_PRESETS.map((preset) => {
                    const active = activeQuickPresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`amgi-chip amgi-preset-chip ${active ? 'is-active' : ''}`}
                        aria-pressed={active}
                        onClick={() => handleApplyQuickPreset(preset)}
                      >
                        <span className="amgi-preset-chip-title">{preset.title}</span>
                        <span className="amgi-preset-chip-counts">{preset.subtitle}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </SectionCard>

            {/* Group 1: 하루 학습량 */}
            <SectionCard title="하루 학습량">
              <div className="amgi-options-subrow">
                <div className="amgi-options-subrow-top">
                  <label htmlFor="opt-new-per-day" className="amgi-options-subrow-label">
                    하루 새 카드
                  </label>
                  <div className="amgi-num-stepper">
                    <button
                      type="button"
                      className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-num-step-btn"
                      aria-label="하루 새 카드 줄이기"
                      onClick={() => {
                        const next = Math.max(0, resolvedNewPerDay - 5);
                        setNewPerDay(next);
                        setNewPerDayDraft(String(next));
                        touch('newPerDay');
                      }}
                      data-compact="true"
                    >
                      −
                    </button>
                    <input
                      id="opt-new-per-day"
                      type="text"
                      inputMode="numeric"
                      className="amgi-input amgi-num-step-input"
                      value={newPerDayDraft}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[^\d]/g, '');
                        setNewPerDayDraft(raw);
                        if (raw !== '') setNewPerDay(Number(raw));
                        touch('newPerDay');
                      }}
                      onBlur={() => {
                        const clamped = clampIntDraft(newPerDayDraft, newPerDay, 0, 9999);
                        setNewPerDay(clamped);
                        setNewPerDayDraft(String(clamped));
                      }}
                    />
                    <button
                      type="button"
                      className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-num-step-btn"
                      aria-label="하루 새 카드 늘리기"
                      onClick={() => {
                        const next = Math.min(9999, resolvedNewPerDay + 5);
                        setNewPerDay(next);
                        setNewPerDayDraft(String(next));
                        touch('newPerDay');
                      }}
                      data-compact="true"
                    >
                      +
                    </button>
                  </div>
                </div>
                <span className="amgi-options-subrow-desc">보통 10~30장</span>
              </div>
              {limits?.newTodayActive && (
                <div className="amgi-options-inline-note">
                  <span className="amgi-options-today-badge">
                    오늘만 {limits.newToday ?? resolvedNewPerDay}장으로 임시 변경됨
                  </span>
                </div>
              )}

              <div className="amgi-options-subrow">
                <div className="amgi-options-subrow-top">
                  <label htmlFor="opt-reviews-per-day" className="amgi-options-subrow-label">
                    하루 최대 복습
                  </label>
                  <div className="amgi-num-stepper">
                    <button
                      type="button"
                      className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-num-step-btn"
                      aria-label="하루 최대 복습 줄이기"
                      onClick={() => {
                        const next = Math.max(0, resolvedReviewsPerDay - 20);
                        setReviewsPerDay(next);
                        setReviewsPerDayDraft(String(next));
                        touch('reviewsPerDay');
                      }}
                      data-compact="true"
                    >
                      −
                    </button>
                    <input
                      id="opt-reviews-per-day"
                      type="text"
                      inputMode="numeric"
                      className="amgi-input amgi-num-step-input"
                      value={reviewsPerDayDraft}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[^\d]/g, '');
                        setReviewsPerDayDraft(raw);
                        if (raw !== '') setReviewsPerDay(Number(raw));
                        touch('reviewsPerDay');
                      }}
                      onBlur={() => {
                        const clamped = clampIntDraft(reviewsPerDayDraft, reviewsPerDay, 0, 9999);
                        setReviewsPerDay(clamped);
                        setReviewsPerDayDraft(String(clamped));
                      }}
                    />
                    <button
                      type="button"
                      className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-num-step-btn"
                      aria-label="하루 최대 복습 늘리기"
                      onClick={() => {
                        const next = Math.min(9999, resolvedReviewsPerDay + 20);
                        setReviewsPerDay(next);
                        setReviewsPerDayDraft(String(next));
                        touch('reviewsPerDay');
                      }}
                      data-compact="true"
                    >
                      +
                    </button>
                  </div>
                </div>
                <span className="amgi-options-subrow-desc">새 카드의 10배쯤 권장</span>
              </div>
              {limits?.reviewTodayActive && (
                <div className="amgi-options-inline-note">
                  <span className="amgi-options-today-badge">
                    오늘만 {limits.reviewToday ?? resolvedReviewsPerDay}장으로 임시 변경됨
                  </span>
                </div>
              )}
            </SectionCard>

            {/* Group 2: 학습 간격 (learning / relearning steps + 1-tap presets) */}
            <SectionCard title="학습 간격">
              <div className="amgi-options-subrow">
                <label htmlFor="opt-learn-steps" className="amgi-options-subrow-label">
                  처음 외우는 간격
                </label>
                <span className="amgi-options-subrow-desc">
                  새 카드 · 단위: s=초, m=분, h=시간, d=일 (예: 1m 10m)
                </span>
                <input
                  id="opt-learn-steps"
                  type="text"
                  className="amgi-input amgi-steps-input"
                  value={learnStepsText}
                  onChange={(e) => {
                    setLearnStepsText(e.target.value);
                    touch('learnSteps');
                  }}
                  placeholder="1m 10m"
                  autoCapitalize="none"
                  spellCheck={false}
                />
                <div className="amgi-step-preset-strip" role="group" aria-label="처음 외우는 간격 빠른 선택">
                  {LEARN_STEP_PRESETS.map((chip) => {
                    const active = learnStepsText.trim() === chip.value;
                    return (
                      <button
                        key={chip.label}
                        type="button"
                        className={`amgi-chip amgi-step-preset-chip ${active ? 'is-active' : ''}`}
                        aria-pressed={active}
                        onClick={() => {
                          setLearnStepsText(chip.value);
                          touch('learnSteps');
                        }}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>
                {!learnStepsParsed.valid && (
                  <span className="amgi-options-error-hint">
                    예시처럼 숫자+단위(1m 10m)로 입력해 주세요.
                  </span>
                )}
                {showLearnInterdayWarn && (
                  <span className="amgi-options-warn-hint">
                    FSRS 사용 중에는 1일(1d) 이상 단계를 넣지 않는 것이 좋아요. 1일 미만으로 두거나
                    비워 두면 FSRS가 자동으로 계산해요.
                  </span>
                )}
              </div>

              <div className="amgi-options-subrow">
                <label htmlFor="opt-relearn-steps" className="amgi-options-subrow-label">
                  다시 외우는 간격
                </label>
                <span className="amgi-options-subrow-desc">
                  틀린 카드 · 단위: s=초, m=분, h=시간, d=일 (예: 10m)
                </span>
                <input
                  id="opt-relearn-steps"
                  type="text"
                  className="amgi-input amgi-steps-input"
                  value={relearnStepsText}
                  onChange={(e) => {
                    setRelearnStepsText(e.target.value);
                    touch('relearnSteps');
                  }}
                  placeholder="10m"
                  autoCapitalize="none"
                  spellCheck={false}
                />
                <div className="amgi-step-preset-strip" role="group" aria-label="다시 외우는 간격 빠른 선택">
                  {RELEARN_STEP_PRESETS.map((chip) => {
                    const active = relearnStepsText.trim() === chip.value;
                    return (
                      <button
                        key={chip.label}
                        type="button"
                        className={`amgi-chip amgi-step-preset-chip ${active ? 'is-active' : ''}`}
                        aria-pressed={active}
                        onClick={() => {
                          setRelearnStepsText(chip.value);
                          touch('relearnSteps');
                        }}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>
                {!relearnStepsParsed.valid && (
                  <span className="amgi-options-error-hint">
                    예시처럼 숫자+단위(10m)로 입력해 주세요.
                  </span>
                )}
                {showRelearnInterdayWarn && (
                  <span className="amgi-options-warn-hint">
                    FSRS 사용 중에는 1일(1d) 이상 단계를 넣지 않는 것이 좋아요. 1일 미만으로 두거나
                    비워 두면 FSRS가 자동으로 계산해요.
                  </span>
                )}
              </div>
            </SectionCard>

            {/* Group 3: FSRS 스마트 복습 */}
            <SectionCard title="FSRS 스마트 복습">
              <SettingRow
                label="FSRS 켜기"
                description="기억 곡선을 자동 학습해요 · 컬렉션 전체에 적용돼요"
                htmlFor="opt-fsrs-enabled"
                control={
                  <Switch
                    id="opt-fsrs-enabled"
                    checked={fsrsEnabled}
                    onChange={(next) => {
                      setFsrsEnabled(next);
                      setDirty(true);
                    }}
                  />
                }
              />

              {fsrsEnabled && !initialFsrsEnabled && (
                <div className="amgi-options-inline-note">
                  기존 일정은 그대로 두고, 앞으로 학습하는 카드부터 FSRS로 계산해요.
                </div>
              )}

              {fsrsEnabled && (
                <>
                  <div className="amgi-options-subrow">
                    <div className="amgi-options-subrow-top">
                      <label htmlFor="opt-retention-slider" className="amgi-options-subrow-label">
                        목표 기억률
                      </label>
                      <span className="amgi-retention-badge">{desiredRetentionPct}%</span>
                    </div>
                    <div className="amgi-retention-control">
                      <button
                        type="button"
                        className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-retention-step-btn"
                        aria-label="목표 기억률 1% 낮추기"
                        disabled={desiredRetentionPct <= 70}
                        onClick={() => {
                          setDesiredRetentionPct((v) => Math.max(70, v - 1));
                          touch('desiredRetention');
                        }}
                        data-compact="true"
                      >
                        −
                      </button>
                      <input
                        id="opt-retention-slider"
                        type="range"
                        min={70}
                        max={97}
                        step={1}
                        className="amgi-retention-slider"
                        value={desiredRetentionPct}
                        onChange={(e) => {
                          setDesiredRetentionPct(Number(e.target.value));
                          touch('desiredRetention');
                        }}
                      />
                      <button
                        type="button"
                        className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-retention-step-btn"
                        aria-label="목표 기억률 1% 높이기"
                        disabled={desiredRetentionPct >= 97}
                        onClick={() => {
                          setDesiredRetentionPct((v) => Math.min(97, v + 1));
                          touch('desiredRetention');
                        }}
                        data-compact="true"
                      >
                        +
                      </button>
                    </div>
                    <div className={`amgi-retention-guide is-${retentionGuide.level}`}>
                      <span className="amgi-retention-guide-pill">{retentionGuide.badge}</span>
                      <span className="amgi-retention-guide-text">{retentionGuide.detail}</span>
                    </div>
                    <span className="amgi-retention-scale">
                      85% 가벼움 · 90% 균형 추천 · 94%+ 복습량 크게 증가
                    </span>
                  </div>

                  <div className="amgi-options-subrow">
                    <div className="amgi-options-subrow-top">
                      <span className="amgi-options-subrow-label">내 학습 기록으로 최적화</span>
                    </div>
                    <span className="amgi-options-subrow-desc">
                      {daysSinceOpt > 0
                        ? `마지막 최적화 ${daysSinceOpt}일 전 · 복습 기록으로 맞춤 간격을 계산해요`
                        : '지금까지의 복습 기록을 분석해 내 기억 패턴에 맞춰요'}
                    </span>
                    <div className="amgi-options-btn-row">
                      <button
                        type="button"
                        className="amgi-btn amgi-btn-secondary"
                        disabled={optimizing || computingRetention}
                        onClick={() => void handleOptimizeFsrs()}
                      >
                        <IconSpark size={16} />
                        <span>{optimizing ? '기록 분석 중…' : '내 학습 기록으로 최적화'}</span>
                      </button>
                      <button
                        type="button"
                        className="amgi-btn amgi-btn-secondary"
                        disabled={optimizing || computingRetention}
                        onClick={() => void handleComputeOptimalRetention()}
                      >
                        <span>
                          {computingRetention ? '계산 중…' : '최적 기억률 계산'}
                        </span>
                      </button>
                    </div>
                    {optimizeStatusMsg && (
                      <span className="amgi-options-subrow-desc is-strong">
                        {optimizeStatusMsg}
                      </span>
                    )}
                  </div>
                </>
              )}
            </SectionCard>

            {/* Everything else: collapsed until tapped (state lives in this component). */}
            <Disclosure
              className="amgi-options-advanced"
              title="고급 설정"
              hint={advancedHint}
            >
              <div className="amgi-options-advanced-body">
                {showSubdeckOption && (
                  <SectionCard title="적용 범위">
                    <SettingRow
                      label="하위 덱 모두에 적용"
                      description={
                        subdeckCount !== null && subdeckCount > 0
                          ? `저장할 때 하위 덱 ${subdeckCount}개에도 같은 프리셋을 적용해요`
                          : '하위 덱이 있으면 저장할 때 같은 프리셋을 함께 적용해요'
                      }
                      htmlFor="opt-apply-subdecks"
                      control={
                        <Switch
                          id="opt-apply-subdecks"
                          checked={applyToSubdecks}
                          onChange={(next) => {
                            setApplyToSubdecks(next);
                            setDirty(true);
                          }}
                        />
                      }
                    />
                  </SectionCard>
                )}

                {/* Advanced: 최대 복습 간격 */}
                <SectionCard title="복습 간격">
                  <div className="amgi-options-subrow">
                    <div className="amgi-options-subrow-top">
                      <label htmlFor="opt-max-interval" className="amgi-options-subrow-label">
                        최대 복습 간격(일)
                      </label>
                      <div className="amgi-num-stepper">
                        <button
                          type="button"
                          className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-num-step-btn"
                          aria-label="최대 복습 간격 줄이기"
                          disabled={resolvedMaxInterval <= 1}
                          onClick={() => {
                            const next = stepMaxInterval(resolvedMaxInterval, -1);
                            setMaxReviewInterval(next);
                            setMaxReviewIntervalDraft(String(next));
                            touch('maximumReviewInterval');
                          }}
                          data-compact="true"
                        >
                          −
                        </button>
                        <input
                          id="opt-max-interval"
                          type="text"
                          inputMode="numeric"
                          className="amgi-input amgi-num-step-input is-wide"
                          value={maxReviewIntervalDraft}
                          onChange={(e) => {
                            const raw = e.target.value.replace(/[^\d]/g, '');
                            setMaxReviewIntervalDraft(raw);
                            if (raw !== '') setMaxReviewInterval(Number(raw));
                            touch('maximumReviewInterval');
                          }}
                          onBlur={() => {
                            const clamped = clampIntDraft(
                              maxReviewIntervalDraft,
                              maxReviewInterval,
                              1,
                              36500
                            );
                            setMaxReviewInterval(clamped);
                            setMaxReviewIntervalDraft(String(clamped));
                          }}
                        />
                        <button
                          type="button"
                          className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-num-step-btn"
                          aria-label="최대 복습 간격 늘리기"
                          disabled={resolvedMaxInterval >= 36500}
                          onClick={() => {
                            const next = stepMaxInterval(resolvedMaxInterval, 1);
                            setMaxReviewInterval(next);
                            setMaxReviewIntervalDraft(String(next));
                            touch('maximumReviewInterval');
                          }}
                          data-compact="true"
                        >
                          +
                        </button>
                      </div>
                    </div>
                    <span className="amgi-options-subrow-desc">
                      {formatIntervalDaysHint(resolvedMaxInterval)}
                    </span>
                  </div>
                </SectionCard>

                {/* Group 4: 카드 표시 순서 (Display Order) */}
                <SectionCard title="카드 표시 순서">
                  <div className="amgi-options-subrow">
                    <label htmlFor="opt-new-gather" className="amgi-options-subrow-label">
                      새 카드 수집 순서
                    </label>
                    <span className="amgi-options-subrow-desc">
                      오늘 배울 새 카드를 어떤 기준으로 골라올지 정해요
                    </span>
                    <select
                      id="opt-new-gather"
                      className="amgi-select"
                      value={newGatherPriority}
                      onChange={(e) => {
                        setNewGatherPriority(Number(e.target.value));
                        touch('newCardGatherPriority');
                      }}
                    >
                      <option value={0}>덱 순서대로</option>
                      <option value={1}>먼저 추가한 카드부터 (오름차순)</option>
                      <option value={2}>최근 추가한 카드부터 (내림차순)</option>
                      <option value={3}>무작위 노트</option>
                      <option value={4}>무작위 카드</option>
                      <option value={5}>덱 순서 + 무작위 노트</option>
                    </select>
                  </div>

                  <div className="amgi-options-subrow">
                    <label htmlFor="opt-new-sort" className="amgi-options-subrow-label">
                      새 카드 정렬 순서
                    </label>
                    <span className="amgi-options-subrow-desc">
                      골라온 새 카드를 어떤 순서로 보여줄지 정해요
                    </span>
                    <select
                      id="opt-new-sort"
                      className="amgi-select"
                      value={newSortOrder}
                      onChange={(e) => {
                        setNewSortOrder(Number(e.target.value));
                        touch('newCardSortOrder');
                      }}
                    >
                      <option value={0}>카드 템플릿 순서대로</option>
                      <option value={1}>수집 순서 그대로 유지</option>
                      <option value={2}>템플릿 순 + 무작위</option>
                      <option value={3}>무작위 노트 + 템플릿 순</option>
                      <option value={4}>완전 무작위</option>
                    </select>
                  </div>

                  <div className="amgi-options-subrow">
                    <label htmlFor="opt-new-mix" className="amgi-options-subrow-label">
                      새 카드와 복습 순서
                    </label>
                    <span className="amgi-options-subrow-desc">
                      새 카드와 복습 카드를 섞거나 앞뒤로 나눠서 봐요
                    </span>
                    <select
                      id="opt-new-mix"
                      className="amgi-select"
                      value={newMix}
                      onChange={(e) => {
                        setNewMix(Number(e.target.value));
                        touch('newMix');
                      }}
                    >
                      <option value={0}>복습 카드와 섞어서 표시</option>
                      <option value={1}>복습 완료 후 새 카드 표시</option>
                      <option value={2}>새 카드 먼저 표시</option>
                    </select>
                  </div>

                  <div className="amgi-options-subrow">
                    <label htmlFor="opt-review-order" className="amgi-options-subrow-label">
                      복습 카드 정렬 순서
                    </label>
                    <span className="amgi-options-subrow-desc">
                      예정된 복습 카드를 어떤 우선순위로 보여줄지 정해요
                    </span>
                    <select
                      id="opt-review-order"
                      className="amgi-select"
                      value={reviewOrder}
                      onChange={(e) => {
                        setReviewOrder(Number(e.target.value));
                        touch('reviewOrder');
                      }}
                    >
                      {reviewOrderOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </SectionCard>

                {/* Group 5: 거머리 카드 (Lapses / Leech) */}
                <SectionCard title="거머리 카드 (반복 오답)">
                  <div className="amgi-options-subrow">
                    <div className="amgi-options-subrow-top">
                      <label htmlFor="opt-leech-threshold" className="amgi-options-subrow-label">
                        거머리 기준 횟수
                      </label>
                      <div className="amgi-num-stepper">
                        <button
                          type="button"
                          className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-num-step-btn"
                          aria-label="거머리 기준 횟수 줄이기"
                          onClick={() => {
                            const next = Math.max(2, resolvedLeechThreshold - 1);
                            setLeechThreshold(next);
                            setLeechThresholdDraft(String(next));
                            touch('leechThreshold');
                          }}
                          data-compact="true"
                        >
                          −
                        </button>
                        <input
                          id="opt-leech-threshold"
                          type="text"
                          inputMode="numeric"
                          className="amgi-input amgi-num-step-input"
                          value={leechThresholdDraft}
                          onChange={(e) => {
                            const raw = e.target.value.replace(/[^\d]/g, '');
                            setLeechThresholdDraft(raw);
                            if (raw !== '') setLeechThreshold(Number(raw));
                            touch('leechThreshold');
                          }}
                          onBlur={() => {
                            const clamped = clampIntDraft(
                              leechThresholdDraft,
                              leechThreshold,
                              2,
                              99
                            );
                            setLeechThreshold(clamped);
                            setLeechThresholdDraft(String(clamped));
                          }}
                        />
                        <button
                          type="button"
                          className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-num-step-btn"
                          aria-label="거머리 기준 횟수 늘리기"
                          onClick={() => {
                            const next = Math.min(99, resolvedLeechThreshold + 1);
                            setLeechThreshold(next);
                            setLeechThresholdDraft(String(next));
                            touch('leechThreshold');
                          }}
                          data-compact="true"
                        >
                          +
                        </button>
                      </div>
                    </div>
                    <span className="amgi-options-subrow-desc">
                      이 횟수만큼 반복해서 틀리면 거머리 카드로 표시해요
                    </span>
                  </div>

                  <div className="amgi-options-subrow">
                    <label htmlFor="opt-leech-action" className="amgi-options-subrow-label">
                      거머리 카드 처리 방법
                    </label>
                    <select
                      id="opt-leech-action"
                      className="amgi-select"
                      value={leechAction}
                      onChange={(e) => {
                        setLeechAction(Number(e.target.value));
                        touch('leechAction');
                      }}
                    >
                      <option value={1}>태그만 붙이고 계속 학습</option>
                      <option value={0}>자동으로 일시중단</option>
                    </select>
                  </div>
                </SectionCard>

                {/* Group 6: 같은 날 카드 미루기 */}
                <SectionCard title="같은 날 카드 미루기">
                  <SettingRow
                    label="같은 노트 새 카드 미루기"
                    description="같은 노트의 다른 새 카드는 내일로 미뤄요"
                    htmlFor="opt-bury-new"
                    control={
                      <Switch
                        id="opt-bury-new"
                        checked={buryNew}
                        onChange={(next) => {
                          setBuryNew(next);
                          touch('buryNew');
                        }}
                      />
                    }
                  />
                  <SettingRow
                    label="같은 노트 복습 미루기"
                    description="같은 노트의 다른 복습 카드는 내일로 미뤄요"
                    htmlFor="opt-bury-reviews"
                    control={
                      <Switch
                        id="opt-bury-reviews"
                        checked={buryReviews}
                        onChange={(next) => {
                          setBuryReviews(next);
                          touch('buryReviews');
                        }}
                      />
                    }
                  />
                  <SettingRow
                    label="같은 노트의 학습 카드 미루기"
                    description="학습 중인 같은 노트의 다른 카드도 내일로 미뤄요"
                    htmlFor="opt-bury-interday"
                    control={
                      <Switch
                        id="opt-bury-interday"
                        checked={buryInterdayLearning}
                        onChange={(next) => {
                          setBuryInterdayLearning(next);
                          touch('buryInterdayLearning');
                        }}
                      />
                    }
                  />
                </SectionCard>

                {/* Group 7: 소리 및 시간 측정 */}
                <SectionCard title="소리 및 시간 측정">
                  <SettingRow
                    label="소리 자동 재생 끄기"
                    description="이 덱의 카드를 열어도 음성이 자동으로 재생되지 않아요"
                    htmlFor="opt-disable-autoplay"
                    control={
                      <Switch
                        id="opt-disable-autoplay"
                        checked={disableAutoplay}
                        onChange={(next) => {
                          setDisableAutoplay(next);
                          touch('disableAutoplay');
                        }}
                      />
                    }
                  />
                  <SettingRow
                    label="다시 들을 때 앞면 소리 생략"
                    description="정답 화면에서 소리를 다시 들을 때 뒷면 소리만 재생해요"
                    htmlFor="opt-skip-question-audio"
                    control={
                      <Switch
                        id="opt-skip-question-audio"
                        checked={skipQuestionAudio}
                        onChange={(next) => {
                          setSkipQuestionAudio(next);
                          touch('skipQuestionWhenReplayingAnswer');
                        }}
                      />
                    }
                  />
                  <SettingRow
                    label="다른 Anki 앱에서 카드 타이머 표시"
                    description="동기화할 덱 설정이에요. myAmgi에서는 항상 카드마다 걸린 시간을 표시해요."
                    htmlFor="opt-show-timer"
                    control={
                      <Switch
                        id="opt-show-timer"
                        checked={showTimer}
                        onChange={(next) => {
                          setShowTimer(next);
                          touch('showTimer');
                        }}
                      />
                    }
                  />
                  <SettingRow
                    label="다른 Anki 앱에서 정답 확인 시 멈춤"
                    description="동기화할 덱 설정이에요. myAmgi에서는 항상 정답을 열 때 멈춰요."
                    htmlFor="opt-stop-timer-answer"
                    control={
                      <Switch
                        id="opt-stop-timer-answer"
                        checked={stopTimerOnAnswer}
                        onChange={(next) => {
                          setStopTimerOnAnswer(next);
                          touch('stopTimerOnAnswer');
                        }}
                      />
                    }
                  />
                  <div className="amgi-options-subrow">
                    <div className="amgi-options-subrow-top">
                      <label htmlFor="opt-cap-answer-secs" className="amgi-options-subrow-label">
                        최대 기록 시간(초)
                      </label>
                      <div className="amgi-num-stepper">
                        <button
                          type="button"
                          className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-num-step-btn"
                          aria-label="최대 기록 시간 줄이기"
                          onClick={() => {
                            const next = Math.max(10, resolvedCapAnswerSecs - 10);
                            setCapAnswerSecs(next);
                            setCapAnswerSecsDraft(String(next));
                            touch('capAnswerTimeToSecs');
                          }}
                          data-compact="true"
                        >
                          −
                        </button>
                        <input
                          id="opt-cap-answer-secs"
                          type="text"
                          inputMode="numeric"
                          className="amgi-input amgi-num-step-input"
                          value={capAnswerSecsDraft}
                          onChange={(e) => {
                            const raw = e.target.value.replace(/[^\d]/g, '');
                            setCapAnswerSecsDraft(raw);
                            if (raw !== '') setCapAnswerSecs(Number(raw));
                            touch('capAnswerTimeToSecs');
                          }}
                          onBlur={() => {
                            const clamped = clampIntDraft(
                              capAnswerSecsDraft,
                              capAnswerSecs,
                              10,
                              600
                            );
                            setCapAnswerSecs(clamped);
                            setCapAnswerSecsDraft(String(clamped));
                          }}
                        />
                        <button
                          type="button"
                          className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-num-step-btn"
                          aria-label="최대 기록 시간 늘리기"
                          onClick={() => {
                            const next = Math.min(600, resolvedCapAnswerSecs + 10);
                            setCapAnswerSecs(next);
                            setCapAnswerSecsDraft(String(next));
                            touch('capAnswerTimeToSecs');
                          }}
                          data-compact="true"
                        >
                          +
                        </button>
                      </div>
                    </div>
                    <span className="amgi-options-subrow-desc">
                      정답을 열기까지 걸린 시간 중 최대 이 시간까지만 통계에 기록해요 (10~600초)
                    </span>
                  </div>
                </SectionCard>

                {/* Bottom Escape Hatch: official deck options page */}
                <div className="amgi-card amgi-options-escape">
                  <p className="amgi-options-escape-hint">
                    쉬는 요일, 고급 간격 계산 등 모든 설정
                  </p>
                  <button
                    type="button"
                    className="amgi-btn amgi-btn-secondary"
                    onClick={() => setShowOfficialIframe(true)}
                  >
                    Anki 원본 고급 설정 열기
                  </button>
                </div>
              </div>
            </Disclosure>
          </>
        )}
      </main>

      {/* Preset switch guard when dirty */}
      <SheetOrDialog
        open={pendingPresetId !== null}
        onClose={() => setPendingPresetId(null)}
        title="프리셋을 바꿀까요?"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              onClick={() => setPendingPresetId(null)}
            >
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-danger"
              onClick={() => {
                if (pendingPresetId !== null) {
                  applyPresetSelection(pendingPresetId);
                }
                setPendingPresetId(null);
              }}
            >
              변경 사항 버리고 바꾸기
            </button>
          </>
        }
      >
        <p className="amgi-prose amgi-sheet-text">
          아직 저장하지 않은 변경 사항이 있어요. 다른 프리셋으로 바꾸면 지금 수정한 내용이
          사라집니다.
        </p>
      </SheetOrDialog>

      {/* Unsaved exit dialog with 저장 후 나가기 */}
      <SheetOrDialog
        open={discardOpen}
        onClose={() => setDiscardOpen(false)}
        title="저장하지 않은 변경 사항이 있어요"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              onClick={() => setDiscardOpen(false)}
            >
              계속 편집
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-danger"
              onClick={() => {
                setDiscardOpen(false);
                setDirty(false);
                goBack(`#/deck/${deckId}`, { force: true });
              }}
            >
              버리고 나가기
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-primary"
              disabled={saving}
              onClick={() => {
                setDiscardOpen(false);
                void handleSave();
              }}
            >
              {saving ? '저장 중…' : '저장 후 나가기'}
            </button>
          </>
        }
      >
        <p className="amgi-prose amgi-sheet-text">
          변경한 학습 옵션을 저장하고 나갈까요, 아니면 버리고 나갈까요?
        </p>
      </SheetOrDialog>
    </div>
  );
};
