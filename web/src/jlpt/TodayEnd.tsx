import { useEffect, useRef, useState, type ReactNode } from 'react';
import { timings } from '../phoneTimings';
import { CustomStudySheet } from '../components/decks/CustomStudySheet';
import { studyDayKey } from '../components/decks/deckListLogic';
import { useApp } from '../context/AppContext';
import { waitingSave } from '../context/waitingSaves';
import { copy } from '../copy/remaining';
import { EmptyState, useToast } from '../ui';
import { readNextSteps, type NextStep } from './nextSteps';
import { liftPatch, morePatch } from './settings';
import { leaveFromPlan, leaveToPlan, replaceEntry, START_HASH } from './startOnce';
import type { TodayStudy } from './TodayStudy';

export default function TodayEnd({ flow, leave, summary }: { flow: TodayStudy; leave: () => void; summary?: ReactNode }) {
  const { navigate, prefs, patchPrefsFromLatest } = useApp();
  const { showToast } = useToast();
  const [adding, setAdding] = useState(false);
  const [deck, setDeck] = useState<number>();
  const [next, setNext] = useState<NextStep[]>([]);
  const latestPrefs = useRef(prefs);
  latestPrefs.current = prefs;
  const rollover = flow.rollover;
  const today = () => studyDayKey(new Date(), new Date(flow.cutoff).getHours());
  useEffect(() => {
    if (rollover || !flow.level) return;
    const controller = new AbortController();
    void readNextSteps(flow.level, today(), latestPrefs.current, controller.signal)
      .then(result => { if (!controller.signal.aborted) setNext(result); }, () => {});
    return () => controller.abort();
  }, [flow, rollover]);
  const restart = () => replaceEntry(START_HASH);
  async function more(all: boolean) {
    const { portion } = flow.work;
    if (adding || !portion) return;
    timings.first('more');
    // Past the day's end the new day starts with its own portion.
    if (flow.expired()) return restart();
    setAdding(true);
    const saved = await waitingSave(patchPrefsFromLatest(() => all ? liftPatch(today()) : morePatch(today(), portion))).catch(() => false);
    setAdding(false);
    if (saved) restart();
    else {
      timings.cancel('F', true);
      showToast(copy['jlpt.portion.failed'], 'error');
    }
  }
  return <>
    <TodayEndView limits={flow.work.limits} blocked={flow.work.blocked} rollover={rollover} next={next} summary={summary}
      portion={flow.work.portion} more={all => void more(all)} adding={adding}
      leave={leave} restart={() => { timings.first('more'); restart(); }} extend={setDeck}
      options={id => navigate(`#/deck-options/${id}`)} open={({ skill, drill, path }) => skill || drill ? leaveToPlan(path) : leaveFromPlan(path)} />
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

export function TodayEndView({ limits, blocked, rollover, next, summary, leave, restart, extend, options, open, portion, more, adding }: {
  limits: TodayStudy['work']['limits']; blocked: TodayStudy['work']['blocked']; rollover: boolean;
  next: NextStep[]; summary?: ReactNode; leave: () => void; restart: () => void;
  portion?: TodayStudy['work']['portion']; more?: (all: boolean) => void; adding?: boolean;
  extend: (deck: number) => void; options: (deck: number) => void; open: (step: NextStep) => void;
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
      {!blocked.size && (portion?.rest || !limits.length) && copy[portion?.rest ? 'jlpt.portion.done' : portion && !portion.limited ? 'jlpt.portion.cleared' : 'jlpt.session.endDone']}
      {!!blocked.size && copy['loop.orderHelp']}
      {!!blocked.size && !!limits.length && <br />}
      {!!limits.length && (!!blocked.size || !portion?.rest) && copy['jlpt.session.endLimits']}
    </>}
    actions={<>
      {next.map(step => <button type="button" key={step.path} className="amgi-btn amgi-btn-secondary"
        onClick={() => open(step)}>{copy['jlpt.today.next'](step.label)}</button>)}
      {portion && (portion.rest ? <button type="button" className="amgi-btn amgi-btn-secondary" disabled={adding}
        onClick={() => more?.(false)}>{copy['jlpt.portion.more'](Math.min(portion.size, portion.rest))}</button>
        : <button type="button" className="amgi-btn amgi-btn-secondary" onClick={restart}>{copy['jlpt.today.resume']}</button>)}
      {portion && portion.rest > portion.size && <button type="button" className="amgi-btn amgi-btn-secondary" disabled={adding}
        onClick={() => more?.(true)}>{copy['jlpt.portion.all']}</button>}
      {!!blocked.size && <button type="button" className="amgi-btn amgi-btn-secondary"
        onClick={() => options([...blocked][0])}>{copy['loop.options']}</button>}
      {limitedDecks(limits).map(({ id, name }) => <button type="button" key={id} className="amgi-btn amgi-btn-secondary"
        onClick={() => extend(id)}>{copy['jlpt.session.endLimitDeck'](name)}</button>)}
      <button type="button" className="amgi-btn amgi-btn-primary" onClick={leave}>{copy['jlpt.session.endLeave']}</button>
    </>}>{summary}</EmptyState>;
}
