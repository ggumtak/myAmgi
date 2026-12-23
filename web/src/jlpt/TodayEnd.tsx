import { useState } from 'react';
import { CustomStudySheet } from '../components/decks/CustomStudySheet';
import { useApp } from '../context/AppContext';
import { copy } from '../copy/remaining';
import { EmptyState } from '../ui';
import { replaceEntry, START_HASH } from './startOnce';
import type { TodayStudy } from './TodayStudy';

export default function TodayEnd({ flow, leave }: { flow: TodayStudy; leave: () => void }) {
  const { navigate } = useApp();
  const [deck, setDeck] = useState<number>();
  const { limits, blocked } = flow.work;
  const rollover = flow.rollover;
  return <>
    <EmptyState fill className="amgi-review-end"
      title={rollover ? copy['jlpt.session.rolloverTitle'] : copy['jlpt.session.endTitle']}
      body={rollover ? copy['jlpt.session.rolloverBody'] : <>
        {!blocked.size && !limits.length && copy['jlpt.session.endDone']}
        {!!blocked.size && copy['loop.orderHelp']}
        {limits.map(d => <span key={d.deckId}>{copy['jlpt.session.endLimit'](d.label)}</span>)}
      </>}
      actions={<>
        {rollover && <button type="button" className="amgi-btn amgi-btn-primary"
          onClick={() => replaceEntry(START_HASH)}>{copy['jlpt.session.rolloverStart']}</button>}
        <button type="button" className={rollover ? 'amgi-btn amgi-btn-secondary' : 'amgi-btn amgi-btn-primary'}
          onClick={leave}>{copy['jlpt.session.endLeave']}</button>
        {!rollover && !!blocked.size && <button type="button" className="amgi-btn amgi-btn-secondary"
          onClick={() => navigate(`#/deck-options/${[...blocked][0]}`)}>{copy['loop.options']}</button>}
        {!rollover && limits.map(d => <button type="button" key={d.deckId} className="amgi-btn amgi-btn-secondary"
          onClick={() => setDeck(d.deckId)}>{copy['jlpt.session.endLimitBtn']}</button>)}
      </>} />
    {deck && <CustomStudySheet deckId={deck} reviewerMode="jlpt" onClose={() => setDeck(undefined)}
      onExpanded={async () => leave()} />}
  </>;
}
