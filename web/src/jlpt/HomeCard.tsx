import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DeckTreeNode } from '../anki/decks';
import { useApp } from '../context/AppContext';
import { waitingSave } from '../context/waitingSaves';
import { IconPlay, useToast } from '../ui';
import { jlptMemory } from '../home/jlptLead';
import { readAhead, usePlan, type HomePlan } from './usePlan';
import { prepareToday } from './availability';
import { InlineRetry } from './InlineRetry';
import { kanjiQuota } from './dailyExtras';
import { optionalRead } from './optionalRead';
import { useOptional } from './useOptional';
import { copy } from '../copy/remaining';
import { dailyKey, heldBase, homeView, kanjiCount, lastSummary, readSummary, sameDaySummary, summaryId, summaryWrite, SUMMARY_PREF, validSummary,
  withKanji, type HeldSummary, type Summary } from './homePrefs';
import { DEFAULT_DAILY, liftPatch, readDaily } from './settings';
import { START_HASH } from './startOnce';
import './jlpt.css';
import './homeCard.css';

// Same-origin cache from 2.0.85 and earlier. Read once for an exact identity match, never written,
// and kept for rollback. Host prefs hold the summary from now on.
function legacySummary(id?: string): Summary | undefined {
  if (!id || typeof window === 'undefined') return;
  try {
    const cached = JSON.parse(localStorage.getItem(SUMMARY_PREF) ?? 'null');
    if (cached?.id === id && validSummary(cached.summary, id)) return cached.summary;
  } catch { /* Storage may be unavailable in a WebView. */ }
}

// The plan on Home does not read kanji. Its count comes later, one read for each state of the collection.
function readKanji(tree: DeckTreeNode, day: string, clock: NonNullable<HomePlan['timingToday']>) {
  return optionalRead(async signal => ({ day: (await kanjiQuota(tree, day, clock, signal))?.base ?? null }));
}
let kanjiCache: { id: string; read: ReturnType<typeof readKanji> } | undefined;
function kanjiFor(id: string, tree: DeckTreeNode, { day, timingToday }: HomePlan) {
  if (kanjiCache?.id !== id || kanjiCache.read.get().failed) {
    kanjiCache = timingToday && { id, read: readKanji(tree, day, timingToday) };
  }
  return kanjiCache?.read;
}

/** Gives every due review today and starts. Without a day the plan is still being read. */
function Lift({ day }: { day?: string }) {
  const { navigate, patchPrefsFromLatest } = useApp();
  const { showToast } = useToast();
  const [saving, setSaving] = useState(false);
  async function lift() {
    if (saving || !day) return;
    setSaving(true);
    const saved = await waitingSave(patchPrefsFromLatest(() => liftPatch(day))).catch(() => false);
    setSaving(false);
    if (saved) navigate(START_HASH);
    else showToast(copy['jlpt.portion.failed'], 'error');
  }
  return <button type="button" className="amgi-btn amgi-btn-secondary" disabled={!day || saving}
    onClick={() => void lift()}>{copy['jlpt.portion.all']}</button>;
}

export default function HomeCard({ day, tree, prepared, onDeadline, onResting }: { day: string; tree: DeckTreeNode; prepared?: HomePlan; onDeadline?: (at: number) => void;
  /** Cards today's portion leaves for another day. Undefined until it is known. */
  onResting?: (cards: number | undefined) => void }) {
  const { navigate, prefs, prefsHydrated, patchPrefsFromLatest, collectionVersion, info } = useApp();
  const { id, plan, error, retry } = usePlan(day, tree, '오늘', prepared);
  const deadline = Math.min(...Object.values(plan?.reviews.rows ?? {}).map(row => row?.readyAt ?? Infinity));
  useEffect(() => { onDeadline?.(deadline); }, [deadline, onDeadline]);
  const daily = readDaily(prefs);
  const cacheId = summaryId(id, daily);
  const quotas = dailyKey(daily);
  const hosted = prefs[SUMMARY_PREF];
  const previous = useMemo(() => {
    if (!cacheId) return;
    if (hosted !== undefined) return readSummary({ [SUMMARY_PREF]: hosted }, cacheId);
    // Legacy keys omit quotas. Never let a legacy entry override a host cache miss.
    if (quotas === dailyKey(DEFAULT_DAILY)) return legacySummary(id);
  }, [cacheId, hosted, id, quotas]);
  const held = useRef<HeldSummary | undefined>(undefined);
  // Without a day the plan is being read again: keep the card this screen last showed.
  const view = homeView({ plan, error, id, day: day || held.current?.day || '', daily, cached: previous, held: held.current, retry });
  const complete = !!view.fresh;
  const source = useMemo(() => complete && prepared ? kanjiFor(prepared.id, tree, prepared) : undefined, [complete, prepared, tree]);
  const kanji = useOptional(source, true);
  const counted = kanjiCount(kanji, cacheId ? sameDaySummary(prefs, cacheId) : undefined);
  const fresh = view.fresh && plan ? withKanji(plan, counted.day, counted.last, tree) : undefined;
  const item = fresh ?? view.item;
  const settled = counted.day !== undefined || !!counted.last || !!kanji?.failed;
  const resting = fresh ? settled ? fresh.portion ?? 0 : undefined : view.retry ? item?.portion ?? 0 : undefined;
  useLayoutEffect(() => { onResting?.(resting); }, [resting, onResting]);
  // Written once the kanji are known too, never with an old or missing count.
  const written = fresh && counted.day !== undefined ? JSON.stringify(fresh) : undefined;
  useEffect(() => {
    if (id && item) held.current = { base: heldBase(id), day, quotas, item };
    else if (!item) held.current = undefined;
  }, [id, day, quotas, item]);
  useEffect(() => {
    if (!cacheId || !written || prefsHydrated !== true) return;
    let live = true;
    void patchPrefsFromLatest(latest => live ? summaryWrite(latest, cacheId, JSON.parse(written)) : {});
    return () => { live = false; };
  }, [cacheId, prefsHydrated, written, patchPrefsFromLatest]);
  // The last card already has its start button.
  const startable = !!id || !!hosted;
  useEffect(() => {
    if (!startable) return;
    const timer = setTimeout(() => { void prepareToday().catch(() => {}); }, 100);
    return () => clearTimeout(timer);
  }, [startable]);
  if (!daily.showHome || (plan && !plan.daily.showHome)) return null;
  // A failed or partial read never implies zero work: show the matching cached summary as stale, or no amounts at all.
  // The last known card keeps its size and its buttons, which read everything again themselves.
  const last = !item && (view.busy || view.retry) ? lastSummary(prefs) : undefined;
  const shown = item ?? last;
  if (!shown) return view.retry ? <section className="amgi-card jlpt-summary jlpt-home" aria-label="오늘의 JLPT">
    <InlineRetry message={prefsHydrated === false ? copy['jlpt.prefsFailed'] : copy['jlpt.readFailed']} retry={view.retry} /></section> : null;
  const { level, date, countdown, status, due, words, grammar, started, count, next, kanji: characters, portion } = shown;
  const end = item || jlptMemory(prefs) === 'finished' ? shown.end : undefined;
  const percent = count ? started * 100 / count : 0;
  function start() {
    if (prefsHydrated) readAhead(collectionVersion, prefs, info?.todayReviewsFirstV1 === true);
    navigate(START_HASH);
  }
  return <section className="amgi-card jlpt-summary tabular jlpt-home" aria-label="오늘의 JLPT" data-pace={item && portion === undefined ? status : undefined}
    {...(!item && { 'data-waiting': true })}
    {...(view.stale && { 'data-stale': true })} {...(view.busy && { 'aria-busy': true })}>
    <div className="jlpt-line jlpt-summary-top">
      <div className="jlpt-line jlpt-summary-goal">
        <h2 className="jlpt-title">JLPT {level}</h2><strong>{countdown}</strong>
        <time className="jlpt-muted" dateTime={date}>{date}</time>
      </div>
      {portion === undefined && <strong className="jlpt-status" data-pace={status}>{status}</strong>}
    </div>
    <div className="jlpt-work">
      <div className="jlpt-line"><strong>오늘 남은 양</strong>
        {next && !end && <span className="jlpt-muted jlpt-upcoming">다음 · {next}</span>}</div>
      <dl className={characters === 'none' ? 'jlpt-amounts' : 'jlpt-amounts has-kanji'}>
        <div><dt>복습</dt><dd>{due.toLocaleString()}<span>장</span></dd></div>
        {characters !== 'none' && <div><dt>새 한자</dt>
          {characters === 'optional' ? <dd className="jlpt-optional">선택</dd>
            : <dd>{characters === undefined ? '–' : <>{characters.toLocaleString()}<span>자</span></>}</dd>}</div>}
        <div><dt>새 단어</dt><dd>{words.toLocaleString()}<span>개</span></dd></div>
        <div><dt>문법</dt><dd>{grammar.toLocaleString()}<span>개</span></dd></div>
      </dl>
    </div>
    {last && view.retry ? <InlineRetry message={copy['jlpt.readFailed']} retry={view.retry} /> : count > 0 && <div className="jlpt-vocab">
      <div className="jlpt-line"><strong>{level}까지 어휘 시작</strong>
        <span>{started.toLocaleString()} / {count.toLocaleString()}개 · {Math.floor(percent)}%</span></div>
      <div className="amgi-progress amgi-progress-sm" role="progressbar" aria-label={level + '까지 어휘 시작'}
        aria-valuemin={0} aria-valuenow={started} aria-valuemax={count}>
        <div className="amgi-progress-fill" style={{ width: percent + '%' }} />
      </div>
    </div>}
    {view.stale && view.retry && <InlineRetry message={copy['read.stale']} retry={view.retry} />}
    <div className="jlpt-next jlpt-home-actions">
      {end ? <strong className="jlpt-done">{end === 'order' ? copy['loop.order']
        : end === 'limit' && !shown.rest ? copy['jlpt.session.endLimit'](next) : copy['jlpt.today.allDone']}</strong>
        : <button type="button" className="amgi-btn amgi-btn-blue" onClick={start}>
          <IconPlay size={18} />오늘의 JLPT 시작하기
        </button>}
      <button type="button" className="amgi-btn amgi-btn-secondary" onClick={() => navigate('#/jlpt')}>{copy['home.jlptPage']}</button>
      {!!shown.rest && <Lift day={view.fresh && plan ? plan.day : undefined} />}
    </div>
  </section>;
}
