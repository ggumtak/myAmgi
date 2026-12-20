import { useEffect, useRef, useState } from 'react';
import { studyPath } from '../components/study/studyPath';
import { useApp } from '../context/AppContext';
import { copy } from '../copy/remaining';
import { EmptyState } from '../ui';
import { nextReview } from './data';
import { optionalDeadline } from './optionalRead';

type Result = Awaited<ReturnType<typeof nextReview>>;
type Props = { deckId: number; atNew: boolean; leave: () => void; resume: () => Promise<boolean> };

// One wake-up, even when Android sends focus and visibilitychange together.
export function watchBoundary(at: number, refresh: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    clearTimeout(timer);
    window.removeEventListener('focus', wake);
    document.removeEventListener('visibilitychange', wake);
  }
  function wake() {
    if (document.hidden) return;
    cancel();
    refresh();
  }
  if (Number.isFinite(at)) timer = setTimeout(wake, Math.max(0, at - Date.now()));
  window.addEventListener('focus', wake);
  document.addEventListener('visibilitychange', wake);
  return cancel;
}

export default function ReviewEnd({ deckId, atNew, leave, resume }: Props) {
  const { collectionVersion } = useApp();
  const [result, setResult] = useState<Result | null>();
  const [request, retry] = useState(0);
  const busy = useRef(false);
  const stillNew = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let cancel: (() => void) | undefined;
    setResult(undefined);
    void optionalDeadline(s => nextReview(deckId, s, stillNew.current), signal).then(data => {
      if (signal.aborted) return;
      stillNew.current = false;
      busy.current = false;
      setResult(data);
      cancel = watchBoundary(data.readyAt, () => retry(n => n + 1));
    }).catch(() => {
      if (!signal.aborted) {
        busy.current = false;
        setResult(null);
      }
    });
    return () => { controller.abort(); cancel?.(); };
  }, [collectionVersion, deckId, request]);

  async function start() {
    if (busy.current) return;
    const next = result?.target;
    if (!next) return;
    busy.current = true;
    if (next.deckId !== deckId) {
      window.location.replace(studyPath(next.deckId, 'jlpt-review'));
      return;
    }
    // An idle Anki queue can still have a new head after the SQL deadline.
    // Only defer this deck for that specific read. Never reset Anki's history.
    if (await resume()) {
      stillNew.current = true;
      retry(n => n + 1);
    } else busy.current = false;
  }
  return <EndActions result={result} atNew={atNew} deckId={deckId} leave={leave}
    start={start} retry={() => retry(n => n + 1)} />;
}

export function EndActions({ result, deckId, atNew, leave, start, retry }: Omit<Props, 'resume'> & {
  result?: Result | null; start: () => void; retry: () => void;
}) {
  const { navigate } = useApp();
  const next = result?.target;
  const wait = result?.later && Number.isFinite(result.readyAt)
    ? copy['loop.waitLine'](result.later, Math.max(1, Math.ceil((result.readyAt - Date.now()) / 60000))) : undefined;
  const blocked = !wait && atNew && result?.blocked;
  const title = result === undefined ? copy['loop.checking'] : !result ? copy['loop.unknown']
    : blocked ? copy['loop.order'] : wait && !next ? copy['loop.waitingOnly'] : copy['loop.reviewDone'];
  return <EmptyState fill className="amgi-review-end" title={title}
    body={blocked ? <>{copy['loop.orderHelp']} <button type="button" className="amgi-btn amgi-btn-secondary"
      onClick={() => navigate(`#/deck-options/${deckId}`)}>{copy['loop.options']}</button></> : wait}
    actions={<>
      {next && <button type="button" className="amgi-btn amgi-btn-primary" onClick={start}>
        {copy['loop.nextReview'](result.label!, next.due!)}
      </button>}
      {result === null && <button type="button" className="amgi-btn amgi-btn-primary" onClick={retry}>
        {copy['read.retry']}
      </button>}
      <button type="button" className={next || result === null ? 'amgi-btn amgi-btn-secondary' : 'amgi-btn amgi-btn-primary'}
        onClick={leave}>{copy['loop.leave']}</button>
    </>} />;
}
