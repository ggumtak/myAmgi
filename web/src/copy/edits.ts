// Korean copy for unsaved notes, tags, options and the update notice. Neon.
export const copy = {
  'draft.new': (when: string) => `쓰던 노트가 남아 있어요 · ${when}`,
  'draft.edit': (when: string) => `저장 안 한 내용이 남아 있어요 · ${when}`,
  'draft.changed': '저장 안 한 내용이 있지만 그사이 노트가 바뀌어 자동으로 불러오지 않았어요. 복사만 할 수 있어요.',
  'draft.partial': '용량이 큰 사진 등은 남기지 못했어요.',
  'draft.resume': '이어 쓰기',
  'draft.drop': '버리기',
  'draft.copy': '복사하기',
  'draft.copied': '내용을 복사했어요.',
  'draft.kept': '쓰던 노트가 이 기기에 남아 있어요.',
  'media.busy': '파일 넣는 중…',
  'type.hidden': '이 노트 유형에 없는 필드 내용도 사라지지 않아요. 이전 유형으로 바꾸면 다시 돌아와요.',
  'tag.deleteMany': (tag: string, count: number) =>
    `모든 노트에서 '${tag}' 태그와 하위 태그 ${count.toLocaleString('ko-KR')}개를 지워요. 노트와 카드는 지워지지 않아요.`,
  'tag.undone': '지운 태그를 되돌렸어요.',
  'undo.tooLate': '그 뒤에 바뀐 내용이 있어 여기서는 되돌릴 수 없어요.',
  'update.blocked': '쓰던 내용이 지워질 수 있어요. 저장하거나 비운 뒤 다시 눌러 주세요.',
  'options.changed': '동기화나 복원으로 이 덱의 프리셋이 바뀌거나 사라져 저장되지 않았어요. 화면을 다시 열어 주세요.',
} as const;
