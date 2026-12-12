import * as anki from '../../anki';
import { flattenDeckTree, type FlatDeckRow } from './deckTree';

export type StudyDefaults = Awaited<ReturnType<typeof anki.customStudyDefaults>>;
export type StudyMode = 'newLimitDelta' | 'reviewLimitDelta' | 'practice' |
  'forgotDays' | 'reviewAheadDays' | 'previewDays' | 'cram';

// Anki reports available cards before daily limits, with child decks counted separately.
// Cards already in the queue are not extra cards unlocked by raising the limit.
export function extraCards(
  defaults: Partial<StudyDefaults>,
  row: Pick<FlatDeckRow, 'newCount' | 'reviewCount'>
) {
  const newCards = (defaults.availableNew ?? 0) + (defaults.availableNewInChildren ?? 0);
  const reviews = (defaults.availableReview ?? 0) + (defaults.availableReviewInChildren ?? 0);
  return {
    newLimitDelta: Math.max(0, newCards - row.newCount),
    reviewLimitDelta: Math.max(0, reviews - row.reviewCount),
  };
}

/** An unfinished filtered deck holds cards away from the source deck. Anki may even
 * omit the empty default deck from its tree. Do not ask for defaults on a missing node. */
export async function studyChoices(deckId: number) {
  const rows = flattenDeckTree(await anki.deckTree(), 0, '', [], true);
  const deck = rows.find(d => d.deckId === deckId);
  if (deck?.filtered) throw new Error('원래 덱에서 맞춤 학습을 시작해 주세요.');
  let resume: FlatDeckRow | undefined;
  if (rows.some(d => d.filtered && d.totalIncludingChildren > 0)) {
    const name = deck?.fullName ?? (await anki.getDeck(deckId)).name;
    const ids = await anki.searchCards(anki.buildSearchTerm('deck', name) + ' deck:filtered');
    if (ids.length > 0) {
      const target = anki.toNumber((await anki.getCard(ids[0])).deckId);
      resume = rows.find(d => d.filtered && d.deckId === target);
    }
  }
  if (!deck?.totalIncludingChildren) {
    if (resume) return { resume, choices: null };
    throw new Error('아직 카드가 없어요. 먼저 노트를 추가해 주세요.');
  }
  const defaults = await anki.customStudyDefaults(deckId);
  const extra = extraCards(defaults, deck);
  const initial: StudyMode = extra.newLimitDelta ? 'newLimitDelta'
    : extra.reviewLimitDelta ? 'reviewLimitDelta' : 'practice';
  const tags = (defaults.tags ?? []).flatMap(t => t.name ? [{ ...t, name: t.name }] : []);
  return { resume, choices: { defaults: { ...defaults, tags }, extra, deck, initial } };
}

export async function startCustomStudy(
  deckId: number, mode: StudyMode, value: number,
  filters?: { kind: number; tagsToInclude: string[]; tagsToExclude: string[] }
) {
  const extend = mode === 'newLimitDelta' || mode === 'reviewLimitDelta';
  if (extend) {
    const { choices } = await studyChoices(deckId);
    if (!choices?.extra[mode]) throw new Error('추가할 카드가 없어요. 일정 그대로 다시 풀기를 선택해 보세요.');
    await anki.customStudy({ deckId, [mode]: Math.min(value, choices.extra[mode]) });
    await anki.getStudyDeck(deckId);
  } else if (mode === 'practice' || mode === 'cram') {
    // CRAM_KIND_ALL is Anki's non-rescheduling preview. No tag restriction in practice mode.
    await anki.customStudy({ deckId, cram: { kind: 3, cardLimit: value, ...filters } });
  } else {
    await anki.customStudy({ deckId, [mode]: value });
  }
  const target = extend ? deckId : await anki.customStudySessionDeckId();
  if (!target || (!extend && target === deckId)) throw new Error('맞춤 학습 덱을 열지 못했어요.');
  const queue = await anki.getQueuedCards(1);
  if (!queue.cards?.length) {
    throw new Error(extend
      ? '한도를 늘렸지만 지금 풀 카드가 없어요. 하위 덱의 한도를 확인하거나 일정 그대로 다시 풀기를 선택해 주세요.'
      : '지금 풀 카드가 없어요. 조건을 바꾸거나 다른 맞춤 덱에 있는 카드를 확인해 주세요.');
  }
  return target;
}
