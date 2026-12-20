import { useEffect, useRef, useState } from 'react';
import { studyPath } from '../components/study/studyPath';
import { useApp } from '../context/AppContext';
import { copy } from '../copy/remaining';
import { EmptyState } from '../ui';
import { nextReview } from './data';
import { optionalDeadline } from './optionalRead';
import { plannedPath, type NewWork } from './continuation';
import { readDaily } from './settings';

type Result = Awaited<ReturnType<typeof nextReview>>;
type Props = { deckId: number; atNew: boolean; capReached?: boolean; leave: () => void;
  resume: (work?: NewWork) => Promise<boolean> };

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

export default function ReviewEnd({ deckId, atNew, capReached, leave, resume }: Props) {
  const { collectionVersion, prefs, prefsHydrated } = useApp();
  const [result, setResult] = useState<Result | null>();
  const [request, retry] = useState(0);
  const busy = useRef(false);
  const stillNew = useRef(false);
  // Only the daily settings matter here: game and other pref writes must not re-run these reads.
  const dailyKey = prefsHydrated ? JSON.stringify(readDaily(prefs)) : '';
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let cancel: (() => void) | undefined;
    setResult(undefined);
    const daily = dailyKey ? JSON.parse(dailyKey) as ReturnType<typeof readDaily> : undefined;
    void optionalDeadline(s => nextReview(deckId, s, stillNew.current, daily), signal).then(data => {
      if (signal.aborted) return;
      stillNew.current = false;
      busy.current = false;
      setResult(data);
      cancel = watchBoundary(Math.min(data.readyAt, data.cutoff), () => retry(n => n + 1));
    }).catch(() => {
      if (!signal.aborted) {
        busy.current = false;
        setResult(null);
      }
    });
    return () => { controller.abort(); cancel?.(); };
  }, [collectionVersion, deckId, request, dailyKey]);

  async function start() {
    if (busy.current) return;
    const next = result?.target ?? result?.work;
    if (!result || !next) return;
    if (Date.now() >= Math.min(result.readyAt, result.cutoff)) {
      retry(n => n + 1);
      return;
    }
    busy.current = true;
    if (next.deckId !== deckId) {
      window.location.replace(result.work ? plannedPath(result.work, collectionVersion) : studyPath(next.deckId, 'jlpt-review'));
      return;
    }
    // An idle Anki queue can still have a new head after the SQL deadline.
    // Only defer this deck for that specific read. Never reset Anki's history.
    if (await resume(result.work)) {
      stillNew.current = true;
      retry(n => n + 1);
    } else busy.current = false;
  }
  return <EndActions result={result} atNew={atNew} capReached={capReached} deckId={deckId} leave={leave}
    start={start} retry={() => retry(n => n + 1)} />;
}

export function EndActions({ result, deckId, atNew, capReached, leave, start, retry }: Omit<Props, 'resume'> & {
  result?: Result | null; start: () => void; retry: () => void;
}) {
  const { navigate } = useApp();
  const next = result?.target;
  const work = result?.work;
  const action = next ? copy['loop.nextReview'](result.label!, next.due!)
    : work?.cap === 0 ? copy['loop.redContinue']
    : work && (work.course === 'kanji' ? copy['loop.newKanji'] : work.course === 'words'
      ? copy['loop.newWords'] : copy['loop.newGrammar'])(work.cap);
  const wait = result?.later && Number.isFinite(result.readyAt)
    ? copy['loop.waitLine'](result.later, Math.max(1, Math.ceil((result.readyAt - Date.now()) / 60000))) : undefined;
  const blocked = !wait && atNew && result?.blocked;
  const title = result === undefined ? copy['loop.checking'] : !result ? copy['loop.unknown']
    : blocked ? copy['loop.order'] : wait && !action ? copy['loop.waitingOnly']
    : capReached && work?.cap !== 0 ? copy['loop.capReached'] : copy['loop.reviewDone'];
  return <EmptyState fill className="amgi-review-end" title={title}
    body={blocked ? <>{copy['loop.orderHelp']} <button type="button" className="amgi-btn amgi-btn-secondary"
      onClick={() => navigate(`#/deck-options/${deckId}`)}>{copy['loop.options']}</button></> : wait}
    actions={<>
      {action && <button type="button" className="amgi-btn amgi-btn-primary" onClick={start}>
        {action}
      </button>}
      {result === null && <button type="button" className="amgi-btn amgi-btn-primary" onClick={retry}>
        {copy['read.retry']}
      </button>}
      <button type="button" className={action || result === null ? 'amgi-btn amgi-btn-secondary' : 'amgi-btn amgi-btn-primary'}
        onClick={leave}>{copy['loop.leave']}</button>
    </>} />;
}
