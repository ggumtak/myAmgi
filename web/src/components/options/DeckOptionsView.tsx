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
  useToast,
} from '../../ui';
import { AnkiIframeView } from '../shared/AnkiIframeView';
import { applyTouchedDraft, orderConfigsForSave, type DraftKey } from './deckOptionsLogic';
import { Disclosure } from './Disclosure';
import './options.css';

interface QuickPreset {
  id: string;
  title: string;
  counts: string;
  newPerDay: number;
  reviewsPerDay: number;
  learnSteps: number[];
  relearnSteps: number[];
  desiredRetention: number;
}

const QUICK_PRESETS: QuickPreset[] = [
  {
    id: 'lang',
    title: '어학 · 단어',
    counts: '20 / 200',
    newPerDay: 20,
    reviewsPerDay: 200,
    learnSteps: [1, 10],
    relearnSteps: [10],
    desiredRetention: 0.9,
  },
  {
    id: 'exam',
    title: '시험 집중',
    counts: '40 / 400',
    newPerDay: 40,
    reviewsPerDay: 400,
    learnSteps: [1, 10],
    relearnSteps: [10],
    desiredRetention: 0.93,
  },
  {
    id: 'light',
    title: '가벼운 유지',
    counts: '10 / 100',
    newPerDay: 10,
    reviewsPerDay: 100,
    learnSteps: [10],
    relearnSteps: [10],
    desiredRetention: 0.87,
  },
];

function formatStepsToText(steps: number[] | null | undefined): string {
  if (!steps || steps.length === 0) return '';
  return steps
    .map((mins) => {
      if (mins > 0 && mins < 1) {
        const secs = Math.round(mins * 60);
        return `${secs}s`;
      }
      if (mins >= 1440 && mins % 1440 === 0) {
        return `${mins / 1440}d`;
      }
      if (mins >= 60 && mins % 60 === 0) {
        return `${mins / 60}h`;
      }
      return `${Number(mins.toFixed(2))}m`;
    })
    .join(' ');
}

function parseStepsText(text: string): { valid: boolean; steps: number[] } {
  const trimmed = text.trim();
  if (!trimmed) return { valid: true, steps: [] };
  const tokens = trimmed.split(/[\s,]+/).filter(Boolean);
  const parsed: number[] = [];
  for (const tok of tokens) {
    const m = /^(\d+(?:\.\d+)?)(s|m|h|d)?$/i.exec(tok);
    if (!m) {
      return { valid: false, steps: [] };
    }
    const num = Number(m[1]);
    if (!Number.isFinite(num) || num <= 0) {
      return { valid: false, steps: [] };
    }
    const unit = (m[2] || 'm').toLowerCase();
    let mins = num;
    if (unit === 's') mins = num / 60;
    else if (unit === 'h') mins = num * 60;
    else if (unit === 'd') mins = num * 1440;
    parsed.push(mins);
  }
  return { valid: true, steps: parsed };
}

function getRetentionHint(pct: number): string {
  if (pct <= 83) return '복습 적음 · 가끔 잊을 수 있어요';
  if (pct <= 87) return '가볍게 오래 유지';
  if (pct <= 91) return '권장 균형';
  if (pct <= 94) return '시험 대비용 · 복습 많음';
  return '복습량이 크게 늘어나요';
}

function parseDateToMs(dateStr: string | null | undefined): number {
  if (!dateStr || !dateStr.trim()) return 0;
  const parsed = Date.parse(dateStr.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export const DeckOptionsView: React.FC<{ deckId: number }> = ({ deckId }) => {
  const { bumpCollection, goBack, registerBackHandler } = useApp();
  const { showToast } = useToast();

  const [data, setData] = useState<anki.DeckConfigsForUpdate | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorLog, setLoadErrorLog] = useState<string | undefined>(undefined);

  const [selectedConfigId, setSelectedConfigId] = useState<number>(1);
  const [applyToSubdecks, setApplyToSubdecks] = useState(false);

  // Editable draft fields
  const [newPerDay, setNewPerDay] = useState(20);
  const [reviewsPerDay, setReviewsPerDay] = useState(200);
  const [learnStepsText, setLearnStepsText] = useState('1m 10m');
  const [relearnStepsText, setRelearnStepsText] = useState('10m');

  const [fsrsEnabled, setFsrsEnabled] = useState(false);
  const [initialFsrsEnabled, setInitialFsrsEnabled] = useState(false);
  const [desiredRetentionPct, setDesiredRetentionPct] = useState(90);
  const [maxReviewInterval, setMaxReviewInterval] = useState(36500);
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
  const [leechAction, setLeechAction] = useState(1);

  const [buryNew, setBuryNew] = useState(false);
  const [buryReviews, setBuryReviews] = useState(false);
  const [buryInterdayLearning, setBuryInterdayLearning] = useState(false);

  const [disableAutoplay, setDisableAutoplay] = useState(false);
  const [skipQuestionAudio, setSkipQuestionAudio] = useState(false);
  const [showTimer, setShowTimer] = useState(false);
  const [stopTimerOnAnswer, setStopTimerOnAnswer] = useState(false);
  const [capAnswerSecs, setCapAnswerSecs] = useState(60);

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
      setNewPerDay(cfg?.newPerDay ?? 20);
      setReviewsPerDay(cfg?.reviewsPerDay ?? 200);
      setLearnStepsText(formatStepsToText(cfg?.learnSteps));
      setRelearnStepsText(formatStepsToText(cfg?.relearnSteps));

      const rawRet = cfg?.desiredRetention ?? fallbackLimits?.limits?.desiredRetention ?? 0.9;
      const pct = Math.min(97, Math.max(70, Math.round(rawRet * 100)));
      setDesiredRetentionPct(pct);
      setMaxReviewInterval(Math.max(1, Math.min(36500, cfg?.maximumReviewInterval ?? 36500)));
      setOptimizedParams(null);
      setOptimizeStatusMsg(null);

      setNewGatherPriority(cfg?.newCardGatherPriority ?? 0);
      setNewSortOrder(cfg?.newCardSortOrder ?? 0);
      setNewMix(cfg?.newMix ?? 0);
      setReviewOrder(cfg?.reviewOrder ?? 0);

      setLeechThreshold(Math.max(2, Math.min(99, cfg?.leechThreshold ?? 8)));
      setLeechAction(cfg?.leechAction ?? 1);

      setBuryNew(Boolean(cfg?.buryNew));
      setBuryReviews(Boolean(cfg?.buryReviews));
      setBuryInterdayLearning(Boolean(cfg?.buryInterdayLearning));

      setDisableAutoplay(Boolean(cfg?.disableAutoplay));
      setSkipQuestionAudio(Boolean(cfg?.skipQuestionWhenReplayingAnswer));
      setShowTimer(Boolean(cfg?.showTimer));
      setStopTimerOnAnswer(Boolean(cfg?.stopTimerOnAnswer));
      setCapAnswerSecs(Math.max(10, Math.min(600, cfg?.capAnswerTimeToSecs ?? 60)));
    },
    []
  );

  const loadOptions = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setLoadErrorLog(undefined);
    try {
      const res = await anki.getDeckConfigsForUpdate(deckId);
      setData(res);

      const targetConfigId = toNumber(res.currentDeck?.configId, 1);
      const matched =
        res.allConfig?.find((c) => toNumber(c.config?.id) === targetConfigId) ??
        res.allConfig?.[0];
      const matchedId = toNumber(matched?.config?.id, targetConfigId);
      setSelectedConfigId(matchedId);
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

  const handleSelectPreset = (nextConfigId: number) => {
    setSelectedConfigId(nextConfigId);
    const matched = data?.allConfig?.find((c) => toNumber(c.config?.id) === nextConfigId);
    if (matched?.config?.config) {
      hydrateDraftFromConfig(matched.config.config, data?.currentDeck);
    }
    setDirty(true);
  };

  const handleApplyQuickPreset = (preset: QuickPreset) => {
    setNewPerDay(preset.newPerDay);
    setReviewsPerDay(preset.reviewsPerDay);
    setLearnStepsText(formatStepsToText(preset.learnSteps));
    setRelearnStepsText(formatStepsToText(preset.relearnSteps));
    setDesiredRetentionPct(Math.round(preset.desiredRetention * 100));
    touch('newPerDay', 'reviewsPerDay', 'learnSteps', 'relearnSteps', 'desiredRetention');
    showToast("추천 값을 채웠습니다. 오른쪽 위 '저장'을 눌러 주세요.", 'info');
  };

  const handleOptimizeFsrs = async () => {
    if (!activeConfig?.config || optimizing) return;
    if (!relearnStepsParsed.valid) {
      showToast('틀린 카드 재학습 간격을 먼저 올바르게 입력해 주세요.', 'error');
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

      const count = res.fsrsItems ?? 0;
      if (res.params && res.params.length > 0) {
        setOptimizedParams(res.params);
        setDirty(true);
        setOptimizeStatusMsg(
          `학습 기록 ${count.toLocaleString('ko-KR')}건을 분석해 맞춤 간격을 계산했습니다. '저장'을 누르면 적용됩니다.`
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
        newLimit: Math.max(1, newPerDay),
        reviewLimit: Math.max(1, reviewsPerDay),
        maxInterval: Math.max(1, maxReviewInterval),
        search,
        newCardsIgnoreReviewLimit: Boolean(data?.newCardsIgnoreReviewLimit),
        easyDaysPercentages: inner.easyDaysPercentages ?? [1, 1, 1, 1, 1, 1, 1],
        reviewOrder,
        suspendAfterLapseCount: leechAction === 0 ? leechThreshold : 0,
        historicalRetention: inner.historicalRetention ?? 0.9,
        learningStepCount: learnStepsParsed.steps.length,
        relearningStepCount: relearnStepsParsed.steps.length,
      });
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

  const handleSave = async () => {
    if (!data || !activeConfig || saving) return;
    if (!learnStepsParsed.valid || !relearnStepsParsed.valid) {
      showToast('학습 간격 형식을 확인해 주세요. (예: 1m 10m)', 'error');
      return;
    }

    setSaving(true);
    try {
      const targetConfigId = toNumber(activeConfig.id);
      const retentionDecimal = Number((desiredRetentionPct / 100).toFixed(2));

      const updatedList = (data.allConfig ?? []).map((entry) => {
        const cfg = entry.config;
        if (!cfg) return {};
        if (toNumber(cfg.id) !== targetConfigId) {
          return cfg;
        }
        const inner = cfg.config ?? {};
        const nextInner = applyTouchedDraft(
          inner,
          {
            newPerDay: Math.max(0, Math.min(9999, Math.round(newPerDay))),
            reviewsPerDay: Math.max(0, Math.min(9999, Math.round(reviewsPerDay))),
            learnSteps: learnStepsParsed.steps,
            relearnSteps: relearnStepsParsed.steps,
            desiredRetention: retentionDecimal,
            maximumReviewInterval: Math.max(1, Math.min(36500, Math.round(maxReviewInterval))),
            newCardGatherPriority: newGatherPriority,
            newCardSortOrder: newSortOrder,
            newMix,
            reviewOrder,
            leechThreshold: Math.max(2, Math.min(99, Math.round(leechThreshold))),
            leechAction,
            buryNew,
            buryReviews,
            buryInterdayLearning,
            disableAutoplay,
            skipQuestionWhenReplayingAnswer: skipQuestionAudio,
            showTimer,
            stopTimerOnAnswer,
            capAnswerTimeToSecs: Math.max(10, Math.min(600, Math.round(capAnswerSecs))),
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

        return {
          ...cfg,
          config: nextInner,
        };
      });

      // Anki assigns the LAST config to targetDeckId (and children when APPLY_TO_CHILDREN).
      const orderedConfigs = orderConfigsForSave(
        updatedList,
        (c) => toNumber((c as anki.DeckConfig).id) === targetConfigId
      );

      await anki.updateDeckConfigs({
        targetDeckId: deckId,
        configs: orderedConfigs,
        removedConfigIds: [],
        mode: applyToSubdecks
          ? UpdateDeckConfigsMode.UPDATE_DECK_CONFIGS_MODE_APPLY_TO_CHILDREN
          : UpdateDeckConfigsMode.UPDATE_DECK_CONFIGS_MODE_NORMAL,
        cardStateCustomizer: data.cardStateCustomizer ?? '',
        limits: data.currentDeck?.limits ?? undefined,
        newCardsIgnoreReviewLimit: Boolean(data.newCardsIgnoreReviewLimit),
        fsrs: fsrsEnabled,
        applyAllParentLimits: Boolean(data.applyAllParentLimits),
        fsrsReschedule: false,
        fsrsHealthCheck: Boolean(data.fsrsHealthCheck),
      });

      bumpCollection();
      showToast(
        applyToSubdecks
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
  };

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
            className="amgi-btn amgi-btn-primary amgi-btn-sm amgi-options-save-btn"
            data-dirty={dirty ? 'true' : undefined}
            disabled={loading || saving || Boolean(loadError)}
            onClick={() => void handleSave()}
          >
            {!saving && <IconCheck size={16} />}
            <span>{saving ? '저장 중...' : '저장'}</span>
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
            {/* Preset (switching stays on the main screen) */}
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
                        setNewPerDay((v) => Math.max(0, v - 5));
                        touch('newPerDay');
                      }}
                      data-compact="true"
                    >
                      −
                    </button>
                    <input
                      id="opt-new-per-day"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={9999}
                      className="amgi-input amgi-num-step-input"
                      value={newPerDay}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setNewPerDay(
                          Number.isFinite(val) ? Math.max(0, Math.min(9999, val)) : 0
                        );
                        touch('newPerDay');
                      }}
                    />
                    <button
                      type="button"
                      className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-num-step-btn"
                      aria-label="하루 새 카드 늘리기"
                      onClick={() => {
                        setNewPerDay((v) => Math.min(9999, v + 5));
                        touch('newPerDay');
                      }}
                      data-compact="true"
                    >
                      +
                    </button>
                  </div>
                </div>
                <span className="amgi-options-subrow-desc">
                  보통 10~30장
                </span>
              </div>
              {limits?.newTodayActive && (
                <div className="amgi-options-inline-note">
                  <span className="amgi-options-today-badge">
                    오늘만 {limits.newToday ?? newPerDay}장으로 임시 변경됨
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
                        setReviewsPerDay((v) => Math.max(0, v - 20));
                        touch('reviewsPerDay');
                      }}
                      data-compact="true"
                    >
                      −
                    </button>
                    <input
                      id="opt-reviews-per-day"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={9999}
                      className="amgi-input amgi-num-step-input"
                      value={reviewsPerDay}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setReviewsPerDay(
                          Number.isFinite(val) ? Math.max(0, Math.min(9999, val)) : 0
                        );
                        touch('reviewsPerDay');
                      }}
                    />
                    <button
                      type="button"
                      className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-num-step-btn"
                      aria-label="하루 최대 복습 늘리기"
                      onClick={() => {
                        setReviewsPerDay((v) => Math.min(9999, v + 20));
                        touch('reviewsPerDay');
                      }}
                      data-compact="true"
                    >
                      +
                    </button>
                  </div>
                </div>
                <span className="amgi-options-subrow-desc">
                  새 카드의 10배쯤 권장
                </span>
              </div>
              {limits?.reviewTodayActive && (
                <div className="amgi-options-inline-note">
                  <span className="amgi-options-today-badge">
                    오늘만 {limits.reviewToday ?? reviewsPerDay}장으로 임시 변경됨
                  </span>
                </div>
              )}
            </SectionCard>

            {/* Group 2: 학습 간격 (learning / relearning steps) */}
            <SectionCard title="학습 간격">
              <div className="amgi-options-subrow">
                <label htmlFor="opt-learn-steps" className="amgi-options-subrow-label">
                  처음 외우는 간격
                </label>
                <span className="amgi-options-subrow-desc">새 카드 · 예: 1m 10m</span>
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
                {!learnStepsParsed.valid && (
                  <span className="amgi-options-error-hint">
                    예시처럼 숫자+단위(1m 10m)로 입력해 주세요.
                  </span>
                )}
              </div>

              <div className="amgi-options-subrow">
                <label htmlFor="opt-relearn-steps" className="amgi-options-subrow-label">
                  다시 외우는 간격
                </label>
                <span className="amgi-options-subrow-desc">틀린 카드 · 예: 10m</span>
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
                {!relearnStepsParsed.valid && (
                  <span className="amgi-options-error-hint">
                    예시처럼 숫자+단위(1m 10m)로 입력해 주세요.
                  </span>
                )}
              </div>
            </SectionCard>

            {/* Group 3: 똑똑한 복습 간격 (FSRS) */}
            <SectionCard title="FSRS">
              <SettingRow
                label="FSRS 켜기"
                description="기억 패턴에 맞춰 복습 간격 조절"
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
                  기존 일정은 그대로, 앞으로 학습할 때부터 반영돼요.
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
                    <span className="amgi-options-subrow-desc">
                      {getRetentionHint(desiredRetentionPct)}
                    </span>
                  </div>

                </>
              )}
            </SectionCard>

            {/* Everything else: collapsed until tapped (state lives in this component). */}
            <Disclosure
              className="amgi-options-advanced"
              title="고급 설정"
              hint="추천 설정 · 하위 덱 · 표시 순서 · 미루기 · 소리"
            >
              <div className="amgi-options-advanced-body">
                <SectionCard title="적용 범위">
                  <SettingRow
                    label="하위 덱 모두에 적용"
                    description="저장할 때 하위 덱에도 같은 프리셋 적용"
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

                {/* Quick-start Recommended Presets */}
                <SectionCard title="빠른 추천 설정">
                  <div className="amgi-options-subrow">
                    <div className="amgi-preset-strip">
                      {QUICK_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className="amgi-chip amgi-preset-chip"
                          onClick={() => handleApplyQuickPreset(preset)}
                        >
                          <span className="amgi-preset-chip-title">{preset.title}</span>
                          <span className="amgi-preset-chip-counts">{preset.counts}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </SectionCard>

                {/* Advanced: 복습 간격 (max interval; FSRS optimisation when FSRS is on) */}
                <SectionCard title="복습 간격">
                  <div className="amgi-options-subrow">
                    <div className="amgi-options-subrow-top">
                      <label htmlFor="opt-max-interval" className="amgi-options-subrow-label">
                        최대 복습 간격(일)
                      </label>
                      <input
                        id="opt-max-interval"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={36500}
                        className="amgi-input amgi-num-step-input is-wide"
                        value={maxReviewInterval}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setMaxReviewInterval(
                            Number.isFinite(val) ? Math.max(1, Math.min(36500, val)) : 36500
                          );
                          touch('maximumReviewInterval');
                        }}
                      />
                    </div>
                    <span className="amgi-options-subrow-desc">
                      기본 36500일
                    </span>
                  </div>

                  {fsrsEnabled && (
                    <>
                      <div className="amgi-options-subrow">
                        <div className="amgi-options-subrow-top">
                          <span className="amgi-options-subrow-label">내 기록으로 자동 최적화</span>
                        </div>
                        <span className="amgi-options-subrow-desc">
                          {daysSinceOpt > 0
                            ? `마지막 최적화 ${daysSinceOpt}일 전`
                            : '내 복습 기록으로 간격 맞추기'}
                        </span>
                        <div className="amgi-options-btn-row">
                          <button
                            type="button"
                            className="amgi-btn amgi-btn-secondary"
                            disabled={optimizing || computingRetention}
                            onClick={() => void handleOptimizeFsrs()}
                          >
                            <IconSpark size={16} />
                            <span>{optimizing ? '기록 분석 중...' : '파라미터 최적화'}</span>
                          </button>
                          <button
                            type="button"
                            className="amgi-btn amgi-btn-secondary"
                            disabled={optimizing || computingRetention}
                            onClick={() => void handleComputeOptimalRetention()}
                          >
                            <span>
                              {computingRetention ? '계산 중...' : '최적 기억률 계산'}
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

                {/* Group 4: 카드 표시 순서 (Display Order) */}
                <SectionCard title="카드 표시 순서">
                  <div className="amgi-options-subrow">
                    <label htmlFor="opt-new-gather" className="amgi-options-subrow-label">
                      새 카드 수집 순서
                    </label>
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
                    <select
                      id="opt-review-order"
                      className="amgi-select"
                      value={reviewOrder}
                      onChange={(e) => {
                        setReviewOrder(Number(e.target.value));
                        touch('reviewOrder');
                      }}
                    >
                      <option value={0}>예정일 순 + 무작위</option>
                      <option value={1}>예정일 순 + 덱 순서</option>
                      <option value={2}>덱 순서 + 예정일 순</option>
                      <option value={3}>짧은 복습 간격 먼저</option>
                      <option value={4}>긴 복습 간격 먼저</option>
                      <option value={7}>기억률 낮은 카드 먼저 (FSRS 추천)</option>
                      <option value={11}>기억률 높은 카드 먼저</option>
                      <option value={12}>상대적 연체 비율 높은 순</option>
                      <option value={8}>무작위</option>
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
                            setLeechThreshold((v) => Math.max(2, v - 1));
                            touch('leechThreshold');
                          }}
                          data-compact="true"
                        >
                          −
                        </button>
                        <input
                          id="opt-leech-threshold"
                          type="number"
                          inputMode="numeric"
                          min={2}
                          max={99}
                          className="amgi-input amgi-num-step-input"
                          value={leechThreshold}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setLeechThreshold(
                              Number.isFinite(val) ? Math.max(2, Math.min(99, val)) : 8
                            );
                            touch('leechThreshold');
                          }}
                        />
                        <button
                          type="button"
                          className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-num-step-btn"
                          aria-label="거머리 기준 횟수 늘리기"
                          onClick={() => {
                            setLeechThreshold((v) => Math.min(99, v + 1));
                            touch('leechThreshold');
                          }}
                          data-compact="true"
                        >
                          +
                        </button>
                      </div>
                    </div>
                    <span className="amgi-options-subrow-desc">
                      이만큼 틀리면 거머리로 표시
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
                      <option value={1}>태그만 붙이고 계속 학습 (leech)</option>
                      <option value={0}>자동으로 일시 중단</option>
                    </select>
                  </div>
                </SectionCard>

                {/* Group 6: 같은 날 카드 미루기 */}
                <SectionCard title="같은 날 카드 미루기">
                  <SettingRow
                    label="같은 노트 새 카드 미루기"
                    description="같은 노트의 새 카드는 내일로"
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
                    description="같은 노트의 복습 카드는 내일로"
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
                    label="학습 중인 형제 미루기"
                    description="학습 중인 같은 노트 카드도 내일로"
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

                {/* Group 5: 소리 및 시간 측정 */}
                <SectionCard title="소리 및 시간 측정">
                  <SettingRow
                    label="소리 자동 재생 끄기"
                    description="카드를 열어도 소리 안 나옴"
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
                    label="정답 볼 때 질문 숨기기"
                    description="다시 듣기 때 앞면 소리 생략"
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
                    label="카드 타이머 표시"
                    description="푸는 시간을 화면에 표시"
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
                    label="정답 확인 시 멈춤"
                    description="myAmgi는 항상 멈춰요. 다른 Anki 앱에 적용돼요"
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
                            setCapAnswerSecs((v) => Math.max(10, v - 10));
                            touch('capAnswerTimeToSecs');
                          }}
                          data-compact="true"
                        >
                          −
                        </button>
                        <input
                          id="opt-cap-answer-secs"
                          type="number"
                          inputMode="numeric"
                          min={10}
                          max={600}
                          className="amgi-input amgi-num-step-input"
                          value={capAnswerSecs}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setCapAnswerSecs(
                              Number.isFinite(val) ? Math.max(10, Math.min(600, val)) : 60
                            );
                            touch('capAnswerTimeToSecs');
                          }}
                        />
                        <button
                          type="button"
                          className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-num-step-btn"
                          aria-label="최대 기록 시간 늘리기"
                          onClick={() => {
                            setCapAnswerSecs((v) => Math.min(600, v + 10));
                            touch('capAnswerTimeToSecs');
                          }}
                          data-compact="true"
                        >
                          +
                        </button>
                      </div>
                    </div>
                    <span className="amgi-options-subrow-desc">
                      통계에 기록되는 카드당 최대 시간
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

      <SheetOrDialog
        open={discardOpen}
        onClose={() => setDiscardOpen(false)}
        title="저장하지 않고 나가기"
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
          </>
        }
      >
        <p className="amgi-prose amgi-sheet-text">
          저장하지 않은 학습 옵션 변경 사항을 버리고 나갈까요?
        </p>
      </SheetOrDialog>
    </div>
  );
};
