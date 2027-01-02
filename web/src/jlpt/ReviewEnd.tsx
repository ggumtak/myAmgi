import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { timings } from '../phoneTimings';
import { studyPath } from '../components/study/studyPath';
import { useApp } from '../context/AppContext';
import { copy } from '../copy/remaining';
import { EmptyState } from '../ui';
import { nextReview } from './data';
import { optionalRead, snapshotExpiry } from './optionalRead';
import { plannedPath, type NewWork } from './continuation';
import { readDaily } from './settings';

type Result = Awaited<ReturnType<typeof nextReview>>;
type Props = { deckId: number; atNew: boolean; capReached?: boolean; leave: () => void;
  resume: (work?: NewWork) => Promise<boolean> };

export function reviewEndRead(deckId: number, daily?: ReturnType<typeof readDaily>, first = false) {
  let deferDeck = false;
  const read = optionalRead(async signal => {
    const result = await nextReview(deckId, signal, deferDeck, daily, first);
    signal.throwIfAborted();
    deferDeck = false;
    return result;
  });
  return {
    ...read,
    expire: snapshotExpiry(),
    deferCurrent() {
      deferDeck = true;
      return read.refresh();
    },
  };
}

// Invalidate an already usable result once. Never start a session on expiry.
// Android can send focus and visibilitychange together.
export function watchBoundary(at: number, refresh: () => void, expire = snapshotExpiry()) {
  const cancelExpiry = expire(at, wake);
  function cancel() {
    cancelExpiry?.();
    window.removeEventListener('focus', wake);
    document.removeEventListener('visibilitychange', wake);
  }
  function wake() {
    if (document.hidden) return;
    cancel();
    refresh();
  }
  window.addEventListener('focus', wake);
  document.addEventListener('visibilitychange', wake);
  return cancel;
}

export default function ReviewEnd({ deckId, atNew, capReached, leave, resume }: Props) {
  const { collectionVersion, prefs, prefsHydrated, info } = useApp();
  const first = info?.todayReviewsFirstV1 === true;
  const busy = useRef(false);
  // Only changes to daily settings affect the recommendation.
  const dailyKey = prefsHydrated ? JSON.stringify(readDaily(prefs)) : '';
  const source = useMemo(() => reviewEndRead(deckId, dailyKey ? JSON.parse(dailyKey) : undefined, first),
    [collectionVersion, deckId, dailyKey, first]);
  const state = useSyncExternalStore(source.subscribe, source.get, source.get);
  const result = state.pending ? undefined : state.failed ? null : state.value;
  const current = useRef<typeof source | null>(null);
  useEffect(() => {
    current.current = source;
    void source.load();
    return () => { current.current = null; };
  }, [source]);
  useEffect(() => {
    if (result === undefined) return;
    busy.current = false;
    if (result) return watchBoundary(Math.min(result.readyAt, result.cutoff), source.refresh, source.expire);
  }, [source, result]);

  async function start() {
    if (busy.current || source.get() !== state) return;
    const next = result?.target ?? result?.work;
    if (!result || !next) return;
    if (Date.now() >= Math.min(result.readyAt, result.cutoff)) {
      void source.refresh();
      return;
    }
    timings.first('more');
    busy.current = true;
    if (next.deckId !== deckId) {
      window.location.replace(result.work ? plannedPath(result.work, collectionVersion) : studyPath(next.deckId, 'jlpt-review'));
      return;
    }
    // An idle queue can stay empty or show a new card even after a step is due.
    // Only defer this deck for that specific read. Never reset Anki's history.
    const stopped = await resume(result.work);
    if (current.current !== source || source.get() !== state) return;
    if (stopped) void source.deferCurrent();
    else busy.current = false;
  }
  return <EndActions result={result} atNew={atNew} capReached={capReached} deckId={deckId} leave={leave}
    start={start} retry={source.retry} />;
}

export function EndActions({ result, deckId, atNew, capReached, leave, start, retry }: Omit<Props, 'resume'> & {
  result?: Result | null; start: () => void; retry: () => void;
}) {
  const { navigate } = useApp();
  const next = result?.target;
  const work = result?.work;
  const action = next ? copy['loop.nextReview'](result.label!, next.due!)
    : work && (work.course === 'kanji' ? copy['loop.newKanji'] : work.course === 'words'
      ? copy['loop.newWords'] : copy['loop.newGrammar'])(work.cap);
  const wait = result?.later && Number.isFinite(result.readyAt)
    ? copy['loop.waitLine'](result.later, Math.max(1, Math.ceil((result.readyAt - Date.now()) / 60000))) : undefined;
  const blocked = !wait && atNew && result?.blocked;
  const title = result === undefined ? copy['loop.checking'] : !result ? copy['loop.unknown']
    : blocked ? copy['loop.order'] : capReached ? copy['loop.capReached'] : copy['loop.reviewComplete'];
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
