import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CustomStudySheet } from '../components/decks/CustomStudySheet';
import { studyDayKey } from '../components/decks/deckListLogic';
import { useApp } from '../context/AppContext';
import { copy } from '../copy/remaining';
import { EmptyState } from '../ui';
import { nextSteps } from './nextSteps';
import { replaceEntry, START_HASH } from './startOnce';
import type { TodayStudy } from './TodayStudy';

type Next = Awaited<ReturnType<typeof nextSteps>>;

export default function TodayEnd({ flow, leave, summary }: { flow: TodayStudy; leave: () => void; summary?: ReactNode }) {
  const { navigate, prefs } = useApp();
  const [deck, setDeck] = useState<number>();
  const [next, setNext] = useState<Next>();
  const latestPrefs = useRef(prefs);
  latestPrefs.current = prefs;
  const rollover = flow.rollover;
  useEffect(() => {
    if (rollover || !flow.level) return;
    const controller = new AbortController();
    void nextSteps(flow.level, studyDayKey(new Date(), new Date(flow.cutoff).getHours()), latestPrefs.current, controller.signal)
      .then(result => { if (!controller.signal.aborted) setNext(result); }, () => {});
    return () => controller.abort();
  }, [flow, rollover]);
  const restart = () => replaceEntry(START_HASH);
  return <>
    <TodayEndView limits={flow.work.limits} blocked={flow.work.blocked} rollover={rollover} next={next} summary={summary}
      leave={leave} restart={restart} extend={setDeck}
      options={id => navigate(`#/deck-options/${id}`)} open={hash => window.location.replace(hash)} />
    {deck && <CustomStudySheet deckId={deck} reviewerMode="jlpt" onClose={() => setDeck(undefined)}
      onExpanded={async () => restart()} />}
  </>;
}

const courseNames = { kanji: '한자', words: '단어', grammar: '문법' };

// Levels that share a deck share its limit, and two courses can both have an N2 deck.
function limitedDecks(limits: TodayStudy['work']['limits']) {
  const decks = new Map<number, Map<string, string[]>>();
  for (const { deckId, course, label } of limits) {
    const deck = decks.get(deckId) ?? new Map<string, string[]>();
    decks.set(deckId, deck.set(courseNames[course], [...deck.get(courseNames[course]) ?? [], label]));
  }
  return [...decks].map(([id, deck]) => ({ id, name: [...deck].map(([course, labels]) => `${course} ${labels.join('·')}`).join(', ') }));
}

export function TodayEndView({ limits, blocked, rollover, next, summary, leave, restart, extend, options, open }: {
  limits: TodayStudy['work']['limits']; blocked: TodayStudy['work']['blocked']; rollover: boolean;
  next?: Next; summary?: ReactNode; leave: () => void; restart: () => void;
  extend: (deck: number) => void; options: (deck: number) => void; open: (hash: string) => void;
}) {
  if (rollover) {
    return <EmptyState fill className="amgi-review-end" title={copy['jlpt.session.rolloverTitle']}
      body={copy['jlpt.session.rolloverBody']}
      actions={<>
        <button type="button" className="amgi-btn amgi-btn-primary" onClick={restart}>{copy['jlpt.session.rolloverStart']}</button>
        <button type="button" className="amgi-btn amgi-btn-secondary" onClick={leave}>{copy['jlpt.session.endLeave']}</button>
      </>} />;
  }
  // The buttons sit at the bottom, so the shortcuts that arrive late go on top of the others
  // instead of pushing them from under a finger.
  return <EmptyState fill className="amgi-review-end" title={copy['jlpt.session.endTitle']}
    body={<>
      {!blocked.size && !limits.length && copy['jlpt.session.endDone']}
      {!!blocked.size && copy['loop.orderHelp']}
      {!!blocked.size && !!limits.length && <br />}
      {!!limits.length && copy['jlpt.session.endLimits']}
    </>}
    actions={<>
      {next?.practice && <button type="button" className="amgi-btn amgi-btn-secondary"
        onClick={() => open('#/jlpt?to=practice')}>{copy['jlpt.session.nextPractice']}</button>}
      {next?.questions && <button type="button" className="amgi-btn amgi-btn-secondary"
        onClick={() => open('#/jlpt/questions?set=daily')}>{copy['jlpt.session.nextQuestions']}</button>}
      {!!blocked.size && <button type="button" className="amgi-btn amgi-btn-secondary"
        onClick={() => options([...blocked][0])}>{copy['loop.options']}</button>}
      {limitedDecks(limits).map(({ id, name }) => <button type="button" key={id} className="amgi-btn amgi-btn-secondary"
        onClick={() => extend(id)}>{copy['jlpt.session.endLimitDeck'](name)}</button>)}
      <button type="button" className="amgi-btn amgi-btn-primary" onClick={leave}>{copy['jlpt.session.endLeave']}</button>
    </>}>{summary}</EmptyState>;
}
