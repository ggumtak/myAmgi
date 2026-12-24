import type { Why } from '../jlpt/drill/verbs';

// Neon. The daily practice of verb forms.
export const drillCopy = {
  name: '동사 활용 연습',
  intro: '배운 동사로 형태 바꾸기',
  progress: (n: number) => `10개 중 ${n}개 풀었어요`,
  done: (right: number, count: number) => `한 번에 ${right}/${count} 정답`,
  start: '시작', resume: '이어 풀기', more: '더 풀기',
  schedule: '카드 복습 일정은 바뀌지 않아요.',
  ask: '일본어로 어떻게 말할까요?',
  casual: '반말', polite: '존댓말',
  right: '맞았어요', wrong: '틀렸어요',
  again: '아까 틀린 문제예요',
  count: (at: number, total: number) => `${at} / ${total}`,
  countAgain: (at: number, total: number) => `다시 풀기 ${at} / ${total}`,
  choices: '선택지 4개',
  next: '다음', result: '결과 보기',
  end: (count: number) => `${count}문제를 모두 풀었어요`,
  score: (right: number, count: number) => `처음에 ${count}개 중 ${right}개를 맞혔어요.`,
  perfect: (count: number) => `${count}문제 모두 한 번에 맞혔어요.`,
  look: '다시 볼 형태:',
  moreTen: '10문제 더 풀기', close: '닫기',
  failed: '문제를 불러오지 못했어요.',
  unsaved: '답을 저장하지 못했어요.',
  replaced: '동기화로 덱이 바뀌어 연습을 닫았어요.',
  few: '배운 동사가 아직 부족해요. 조금 더 익히면 열려요.',
};

const reasons: Record<Why['rule'], (w: Why) => string> = {
  i: w => `5단 ${w.verb}는 い단(${w.end}→${w.row})으로 바꿔 붙여요.`,
  a: w => `5단 ${w.verb}는 あ단(${w.end}→${w.row})으로 바꿔 붙여요.`,
  wa: w => `う로 끝나는 ${w.verb}는 あ 대신 わ로 바꿔요.`,
  ba: w => `え단(${w.end}→${w.row})으로 바꾸고 ば를 붙여요.`,
  potential: w => `え단(${w.end}→${w.row})으로 바꾸고 る를 붙여요.`,
  volitional: w => `5단 ${w.verb}는 お단(${w.end}→${w.row})에 う를 붙여요.`,
  ichidan: w => `1단 ${w.verb}는 끝의 る만 빼고 바로 붙여요.`,
  disguised: w => `${w.verb}는 1단처럼 보이지만 5단으로 바뀌어요.`,
  tte: w => `5단 ${w.verb}는 う·つ·る 끝이라 って·った로 바뀌어요.`,
  nde: w => `5단 ${w.verb}는 む·ぶ·ぬ 끝이라 んで·んだ로 바뀌어요.`,
  ite: w => `5단 ${w.verb}는 く→いて·いた, ぐ→いで·いだ예요.`,
  shite: w => `5단 ${w.verb}는 す 끝이라 して·した로 바뀌어요.`,
  iku: () => '行く는 く로 끝나지만 예외라 って·った로 바뀌어요.',
  suru: () => 'する는 불규칙 동사라 따로 외워야 해요.',
  kuru: () => '来る는 불규칙 동사라 따로 외워야 해요.',
  aru: () => 'ある는 あらない가 아니라 그냥 ない예요.',
  afterTa: w => `이 표현은 ${w.verb}의 た형 뒤에 붙여요.`,
  afterPlain: w => `이 표현은 바꾸지 않고 ${w.verb} 뒤에 붙여요.`,
  afterTe: w => `이 표현은 ${w.verb}의 て형 뒤에 붙여요.`,
};
/** The right form is on screen already, so the sentence does not repeat it. */
export const drillReason = (w: Why) => reasons[w.rule](w);
