// Draft Korean copy for the remaining plan, keyed by stable ids for Neon polish
// (docs/REMAINING_PLAN.md). Add new user-facing text here with an id first.
export const copy = {
  'read.retry': '다시 시도',
  'read.timeout': '응답이 늦어 불러오지 못했어요.',
  'read.stale': '이전에 불러온 내용이에요.',
  'home.statsFailed': '오늘 학습 통계를 불러오지 못했어요.',
  'deck.largeId': '번호가 너무 큰 덱은 여기서 열 수 없어요.',
  'jlpt.prefsFailed': '학습 설정을 불러오지 못했어요.',
  'jlpt.journalsFailed': '교재·모의고사·문제 기록을 불러오지 못했어요.',
  'jlpt.pace.warming': '측정 중',
  'jlpt.pace.unknown': '측정 필요',
  'jlpt.pace.onTrack': '순조로움',
  'jlpt.pace.behind': '지연',
  'jlpt.pace.caution': '주의',
  'jlpt.readFailed': 'JLPT 학습 기록을 불러오지 못했어요.',
  'jlpt.clockSaveFailed': '속도 측정 시작일을 저장하지 못했어요.',
  'jlpt.historyRetry': '달성 기록을 확인하지 못했어요.',
  // Anki sync keeps the config of whichever collection changed more recently, not the newest goal.
  'jlpt.goalSyncHelp': '동기화할 때 다른 기기에 더 최근 기록이 있으면 목표도 그쪽 설정으로 바뀔 수 있어요. 목표를 바꾼 뒤에는 이 기기에서 먼저 동기화해 주세요.',
  // Adding, removing or reordering fields or card templates marks the schema modified.
  'notetype.schemaWarnTitle': '전체 동기화가 필요해요',
  'notetype.schemaWarnBody': '필드나 카드 템플릿을 추가·삭제하거나 순서를 바꾸면 다음 동기화 때 전체 동기화가 필요해요. 한쪽 내용으로 다른 쪽을 완전히 덮어써서 아직 동기화하지 않은 다른 기기의 기록이 사라질 수 있어요. 저장하기 전에 다른 기기에서 먼저 동기화해 주세요.',
  'notetype.schemaWarnConfirm': '그래도 저장',
  'notetype.savedReloadFailed': '저장했어요. 변경 내용을 다시 불러와 주세요.',
} as const;
