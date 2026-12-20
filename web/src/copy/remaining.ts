import { retryLabel } from '../jlpt/InlineRetry';

// Draft Korean copy for the remaining plan, keyed by stable ids for Neon polish
// (docs/REMAINING_PLAN.md). Add new user-facing text here with an id first.
export const copy = {
  'read.retry': retryLabel,
  'loop.reviewDone': '지금 할 복습을 마쳤어요.',
  'loop.waitLine': (count: number, minutes: number) => `다시 볼 카드 ${count}장이 ${minutes}분 뒤에 나와요.`,
  'loop.nextReview': (label: string, count: number) => `다음 복습 · ${label} ${count}장`,
  'loop.waitingOnly': '다시 볼 카드를 기다리고 있어요.',
  'loop.newKanji': (count: number) => `새 한자 ${count}자 이어하기`,
  'loop.newWords': (count: number) => `새 단어 ${count}개 이어하기`,
  'loop.newGrammar': (count: number) => `기본 문법 ${count}개 이어하기`,
  'loop.capReached': '오늘 계획한 분량을 마쳤어요.',
  'loop.leave': '오늘의 JLPT로',
  'loop.redWait': (count: number, countdown: string) => `다시 볼 카드 ${count}장이 ${countdown} 뒤에 자동으로 나와요.`,
  'loop.redWaitReady': (count: number) => `다시 볼 카드 ${count}장이 나올 시간이에요.`,
  'loop.redPending': (count: number) => `다시 볼 카드 ${count}장`,
  'loop.redContinue': '이어하기',
  'loop.recheck': '다시 확인',
  'loop.checking': '다음 학습을 확인하고 있어요.',
  'loop.unknown': '다음 학습을 확인하지 못했어요.',
  'loop.order': '새 카드 뒤에 복습이 남았어요.',
  'loop.orderHelp': '남은 복습을 먼저 보려면 덱 설정 › 고급 설정 › 카드 표시 순서 › 새 카드와 복습 순서에서 \'복습 완료 후 새 카드 표시\'로 바꿔 주세요.',
  'loop.options': '덱 설정',
  'read.stale': '이전에 불러온 내용이에요.',
  'jlpt.readFailed': 'JLPT 학습 기록을 불러오지 못했어요.',
  'jlpt.clockSaveFailed': '속도 측정 시작일을 저장하지 못했어요.',
  'jlpt.historyRetry': '달성 기록을 확인하지 못했어요.',
  // Anki sync keeps the config of whichever collection changed more recently, not the newest goal.
  'jlpt.goalSyncHelp': '동기화할 때 다른 기기에 더 최근 기록이 있으면 목표도 그쪽 설정으로 바뀔 수 있어요. 목표를 바꾼 뒤에는 이 기기에서 먼저 동기화해 주세요.',
  // Adding, removing or reordering fields or card templates marks the schema modified.
  'notetype.schemaWarnTitle': '전체 동기화가 필요해요',
  'notetype.schemaWarnBody': '필드나 카드 템플릿을 추가·삭제하거나 순서를 바꾸면 다음 동기화 때 전체 동기화가 필요해요. 한쪽 내용으로 다른 쪽을 완전히 덮어써서 아직 동기화하지 않은 다른 기기의 기록이 사라질 수 있어요. 저장하기 전에 다른 기기에서 먼저 동기화해 주세요.',
  'notetype.schemaWarnConfirm': '그래도 저장',
} as const;
