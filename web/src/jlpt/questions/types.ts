import type { Level } from '../settings';

export const practicePlan = { focus: 5, other: 3, retry: 2, delay: 3, window: 20, min: 5, threshold: 75, reserve: .2 };
export const vocabularyTypes = [
  'kanji_reading', 'orthography', 'context_defined', 'paraphrase', 'usage', 'word_formation',
] as const;
// Type positions are persisted in v1 shards. Append only.
export const grammarTypes = ['grammar_form', 'sentence_arrangement', 'passage_blank'] as const;
export const questionTypes = [...vocabularyTypes, ...grammarTypes] as const;
export type QuestionType = typeof questionTypes[number];
export const typeLabels: Record<QuestionType, string> = {
  kanji_reading: '한자 읽기', orthography: '표기', context_defined: '문맥 규정',
  grammar_form: '문법 형식', sentence_arrangement: '문장 배열', passage_blank: '글의 문법',
  paraphrase: '유의 표현', usage: '용법', word_formation: '단어 형성',
};
export const reasons = ['단어 모름', '뜻 혼동', '문장 이해', '시간 부족', '실수'] as const;
export type Reason = typeof reasons[number];
export type Mode = 'practice' | 'exam';
export const isChoiceId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(id);

export interface Attempt {
  noteId: number;
  level: Level;
  type: QuestionType;
  choice: string | null;
  correct: boolean;
  unknown: boolean;
  ms: number;
  mode: Mode;
  day: string;
  at: number;
  reason?: Reason;
  /** Only the last answer in a completed timed set carries its percentage. */
  finished?: number;
}
