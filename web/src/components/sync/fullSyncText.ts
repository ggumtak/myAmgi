/** What replacing one side with the other does. Settings and the choice dialog ask with the same words. */
export const fullSyncText = {
  download: {
    title: '서버에서 전체 다시 가져올까요?',
    text: '지금 기기의 상태를 먼저 안전 백업으로 저장한 뒤, AnkiWeb 서버의 최신 카드와 기록으로 이 기기를 덮어씁니다.',
    action: '가져오기',
  },
  upload: {
    title: '서버로 전체 다시 보낼까요?',
    text: '지금 이 기기에 저장된 카드와 학습 기록으로 AnkiWeb 서버 내용을 덮어씁니다. 다른 기기에만 있던 변경 사항은 사라집니다.',
    action: '보내기',
  },
} as const;

/** The choice is still open: on the sync button and in settings. */
export const choiceNeeded = '선택 필요';
export const choiceText = '이 기기와 서버 기록 중 어느 쪽을 남길지 선택해 주세요.';
