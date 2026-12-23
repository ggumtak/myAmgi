import type { AnkiTypes } from '../../anki/generated';
import { toNumber } from '../../anki/rpc';

type DeckConfigsForUpdate = AnkiTypes.deck_config.DeckConfigsForUpdate.$Properties;

export type DeckConfigInner = AnkiTypes.deck_config.DeckConfig.Config.$Properties;

/** Inner deck-config keys the quick options screen can edit. */
export type DraftKey =
  | 'newPerDay'
  | 'reviewsPerDay'
  | 'learnSteps'
  | 'relearnSteps'
  | 'desiredRetention'
  | 'maximumReviewInterval'
  | 'newCardGatherPriority'
  | 'newCardSortOrder'
  | 'newMix'
  | 'reviewOrder'
  | 'leechThreshold'
  | 'leechAction'
  | 'buryNew'
  | 'buryReviews'
  | 'buryInterdayLearning'
  | 'disableAutoplay'
  | 'skipQuestionWhenReplayingAnswer'
  | 'showTimer'
  | 'stopTimerOnAnswer'
  | 'capAnswerTimeToSecs';

/**
 * `UpdateDeckConfigsRequest` assigns the target deck (and, in APPLY_TO_CHILDREN
 * mode, its children) to the LAST config in `configs`. Returns a copy of the list
 * with the selected config moved to the end; the relative order of the others is kept.
 */
export function orderConfigsForSave<T>(configs: readonly T[], isSelected: (c: T) => boolean): T[] {
  const idx = configs.findIndex(isSelected);
  if (idx < 0) return [...configs];
  return [...configs.slice(0, idx), ...configs.slice(idx + 1), configs[idx]];
}

/**
 * The presets to send on save, taken from what is stored now: a sync or a restore can
 * change them while this screen is open, and the engine writes every preset it is given.
 * Null when the edited preset is gone or this deck was given another one meanwhile.
 */
export function configsForSave(
  opened: DeckConfigsForUpdate,
  stored: DeckConfigsForUpdate,
  selectedId: number,
  edit: (inner: DeckConfigInner) => DeckConfigInner
) {
  const presetOf = (v: DeckConfigsForUpdate) => toNumber(v.currentDeck?.configId, 1);
  const isSelected = (c: { id?: unknown }) => toNumber(c.id as number) === selectedId;
  const configs = (stored.allConfig ?? []).flatMap((entry) => entry.config ?? []);
  if (!configs.some(isSelected)) return null;
  if (presetOf(opened) !== presetOf(stored) && selectedId === presetOf(opened)) return null;
  return orderConfigsForSave(
    configs.map((c) => (isSelected(c) ? { ...c, config: edit(c.config ?? {}) } : c)),
    isSelected
  );
}

/**
 * Writes only the draft values whose keys the user actually touched onto the
 * loaded config, so values the screen merely normalised for display (clamped,
 * rounded, defaulted) are saved back unchanged.
 */
export function applyTouchedDraft(
  inner: DeckConfigInner,
  draft: Partial<Record<DraftKey, unknown>>,
  touched: ReadonlySet<DraftKey>
): DeckConfigInner {
  const next: Record<string, unknown> = { ...inner };
  for (const key of touched) {
    if (key in draft) next[key] = draft[key];
  }
  return next as DeckConfigInner;
}

/* --------------------------------------------------------------------------
 * Quick presets, learning steps, numeric draft clamping, FSRS guides
 * ------------------------------------------------------------------------ */

export interface QuickPreset {
  id: string;
  title: string;
  subtitle: string;
  newPerDay: number;
  reviewsPerDay: number;
  learnSteps: number[];
  relearnSteps: number[];
  desiredRetention: number;
}

export const QUICK_PRESETS: readonly QuickPreset[] = [
  {
    id: 'lang',
    title: '어학 · 단어',
    subtitle: '새 카드 20 · 복습 200',
    newPerDay: 20,
    reviewsPerDay: 200,
    learnSteps: [1, 10],
    relearnSteps: [10],
    desiredRetention: 0.9,
  },
  {
    id: 'exam',
    title: '시험 집중',
    subtitle: '새 카드 40 · 복습 400',
    newPerDay: 40,
    reviewsPerDay: 400,
    learnSteps: [1, 10],
    relearnSteps: [10],
    desiredRetention: 0.93,
  },
  {
    id: 'light',
    title: '가벼운 유지',
    subtitle: '새 카드 10 · 복습 100',
    newPerDay: 10,
    reviewsPerDay: 100,
    learnSteps: [10],
    relearnSteps: [10],
    desiredRetention: 0.87,
  },
];

export const LEARN_STEP_PRESETS: ReadonlyArray<{ label: string; value: string }> = [
  { label: '1m 10m', value: '1m 10m' },
  { label: '5m 15m', value: '5m 15m' },
  { label: '10m', value: '10m' },
  { label: 'FSRS 자동(비움)', value: '' },
];

export const RELEARN_STEP_PRESETS: ReadonlyArray<{ label: string; value: string }> = [
  { label: '10m', value: '10m' },
  { label: '15m', value: '15m' },
  { label: 'FSRS 자동(비움)', value: '' },
];

export function formatStepsToText(steps: readonly number[] | null | undefined): string {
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

export function parseStepsText(text: string): { valid: boolean; steps: number[] } {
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

/** True when any learning/relearning step is >= 1 day (1440 minutes), which FSRS discourages. */
export function hasInterdaySteps(steps: readonly number[]): boolean {
  return steps.some((mins) => Number.isFinite(mins) && mins >= 1440);
}

/**
 * Parses a free-typed integer string on blur/save and clamps it to `[min, max]`.
 * Falls back to `fallback` when the input is blank or non-numeric.
 */
export function clampIntDraft(
  raw: string,
  fallback: number,
  min: number,
  max: number
): number {
  const trimmed = raw.trim();
  if (!trimmed) return Math.min(max, Math.max(min, Math.round(fallback)));
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return Math.min(max, Math.max(min, Math.round(fallback)));
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

/** Steps max review interval (days) smoothly by a sensible increment based on current magnitude. */
export function stepMaxInterval(current: number, dir: -1 | 1): number {
  const safe = Math.min(36500, Math.max(1, Math.round(current)));
  let delta = 30;
  if (dir === -1) {
    if (safe > 1095) delta = 365;
    else if (safe > 180) delta = 30;
    else if (safe > 30) delta = 15;
    else delta = 5;
  } else {
    if (safe >= 1095) delta = 365;
    else if (safe >= 180) delta = 30;
    else if (safe >= 30) delta = 15;
    else delta = 5;
  }
  return Math.min(36500, Math.max(1, safe + dir * delta));
}

/** Friendly Korean unit hint for max review interval in days. */
export function formatIntervalDaysHint(days: number): string {
  const safe = Math.min(36500, Math.max(1, Math.round(days)));
  if (safe === 36500) return '36500일 = 약 100년 (기본값 · 사실상 제한 없음)';
  if (safe === 365) return '365일 = 1년';
  if (safe > 365) {
    const years = safe / 365;
    const rounded = years >= 10 ? Math.round(years) : Number(years.toFixed(1));
    return `${safe.toLocaleString('ko-KR')}일 = 약 ${rounded}년`;
  }
  if (safe >= 60) {
    return `${safe}일 = 약 ${Math.round(safe / 30)}개월`;
  }
  return `${safe}일`;
}

export interface RetentionGuide {
  level: 'light' | 'balanced' | 'heavy' | 'extreme';
  badge: string;
  detail: string;
}

/** Live workload & retention guidance for the FSRS target retention slider. */
export function getRetentionGuide(pct: number): RetentionGuide {
  if (pct <= 83) {
    return {
      level: 'light',
      badge: '아주 가벼움',
      detail: '복습량이 가장 적지만 가끔 잊는 카드가 늘 수 있어요',
    };
  }
  if (pct <= 87) {
    return {
      level: 'light',
      badge: '가벼움',
      detail: '85% 전후 · 부담 없이 오래 유지하기 좋아요',
    };
  }
  if (pct <= 91) {
    return {
      level: 'balanced',
      badge: '균형 추천',
      detail: '90% 전후 · 시간 대비 암기 효율이 가장 좋아요',
    };
  }
  if (pct <= 93) {
    return {
      level: 'heavy',
      badge: '시험 대비',
      detail: '기억률을 높게 유지하지만 복습량이 제법 늘어나요',
    };
  }
  return {
    level: 'extreme',
    badge: '복습량 크게 증가',
    detail: '94% 이상은 하루 복습 카드가 급격히 많아져요',
  };
}

function stepsEqual(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 0.001);
}

/** Returns the active quick-preset id when the current draft matches one exactly. */
export function matchingQuickPresetId(state: {
  newPerDay: number;
  reviewsPerDay: number;
  learnSteps: readonly number[];
  relearnSteps: readonly number[];
  fsrsEnabled: boolean;
  desiredRetentionPct: number;
}): string | null {
  for (const preset of QUICK_PRESETS) {
    if (
      state.newPerDay === preset.newPerDay &&
      state.reviewsPerDay === preset.reviewsPerDay &&
      stepsEqual(state.learnSteps, preset.learnSteps) &&
      stepsEqual(state.relearnSteps, preset.relearnSteps) &&
      (!state.fsrsEnabled || state.desiredRetentionPct === Math.round(preset.desiredRetention * 100))
    ) {
      return preset.id;
    }
  }
  return null;
}

export const REVIEW_ORDER_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: '예정일 순 + 무작위' },
  { value: 1, label: '예정일 순 + 덱 순서' },
  { value: 2, label: '덱 순서 + 예정일 순' },
  { value: 3, label: '짧은 복습 간격 먼저' },
  { value: 4, label: '긴 복습 간격 먼저' },
  { value: 5, label: '어려운 카드 먼저 (난이도 낮은 순)' },
  { value: 6, label: '쉬운 카드 먼저 (난이도 높은 순)' },
  { value: 7, label: '기억률 낮은 카드 먼저 (FSRS 추천)' },
  { value: 11, label: '기억률 높은 카드 먼저' },
  { value: 12, label: '상대적 연체 비율 높은 순' },
  { value: 9, label: '먼저 추가한 카드부터' },
  { value: 10, label: '최근 추가한 카드부터' },
  { value: 8, label: '무작위' },
];

/** Returns select options for `reviewOrder`, preserving any unknown enum value safely. */
export function getReviewOrderOptions(
  currentValue: number
): ReadonlyArray<{ value: number; label: string }> {
  if (REVIEW_ORDER_OPTIONS.some((o) => o.value === currentValue)) {
    return REVIEW_ORDER_OPTIONS;
  }
  return [
    ...REVIEW_ORDER_OPTIONS,
    { value: currentValue, label: `Anki 사용자 설정 (${currentValue})` },
  ];
}

/** Counts direct and nested subdecks under `deckName` using Anki's `::` hierarchy separator. */
export function countSubdecks(
  deckName: string | null | undefined,
  allDeckNames: ReadonlyArray<{ name?: string | null }>
): number {
  const base = deckName?.trim();
  if (!base) return 0;
  const prefix = `${base}::`;
  let count = 0;
  for (const entry of allDeckNames) {
    if (entry.name && entry.name.startsWith(prefix)) count += 1;
  }
  return count;
}
