import { retryLabel } from '../jlpt/InlineRetry';

// Draft Korean copy for the remaining plan, keyed by stable ids for Neon polish
// (docs/REMAINING_PLAN.md). Add new user-facing text here with an id first.
export const copy = {
  'read.retry': retryLabel,
  'read.stale': '이전에 불러온 내용이에요.',
  'jlpt.readFailed': 'JLPT 학습 기록을 불러오지 못했어요.',
  'jlpt.clockSaveFailed': '속도 측정 시작일을 저장하지 못했어요.',
  'jlpt.historyRetry': '달성 기록을 확인하지 못했어요.',
} as const;
