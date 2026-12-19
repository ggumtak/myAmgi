import { retryLabel } from '../jlpt/InlineRetry';

// Draft Korean copy for the remaining plan, keyed by stable ids for Neon polish
// (docs/REMAINING_PLAN.md). Add new user-facing text here with an id first.
export const copy = {
  'read.retry': retryLabel,
  'read.stale': '최근에 확인한 기록이에요.',
  'jlpt.readFailed': 'JLPT 학습 기록을 불러오지 못했어요.',
  'jlpt.clockSaveFailed': '측정 시작일을 저장하지 못했어요.',
  'jlpt.historyRetry': '달성 기록을 다시 확인해 주세요.',
} as const;
