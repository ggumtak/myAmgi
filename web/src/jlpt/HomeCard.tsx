import { useEffect, useMemo, useRef } from 'react';
import type { DeckTreeNode } from '../anki/decks';
import { useApp } from '../context/AppContext';
import { IconChevronRight } from '../ui';
import { usePlan, type HomePlan } from './usePlan';
import { prepareToday } from './availability';
import { InlineRetry } from './InlineRetry';
import { copy } from '../copy/remaining';
import { dailyKey, heldBase, homeView, lastSummary, readSummary, summaryId, summaryWrite, SUMMARY_PREF, validSummary, type HeldSummary,
  type Summary } from './homePrefs';
import { DEFAULT_DAILY, readDaily } from './settings';
import './jlpt.css';

// Same-origin cache from 2.0.85 and earlier. Read once for an exact identity match, never written,
// and kept for rollback. Host prefs hold the summary from now on.
function legacySummary(id?: string): Summary | undefined {
  if (!id || typeof window === 'undefined') return;
  try {
    const cached = JSON.parse(localStorage.getItem(SUMMARY_PREF) ?? 'null');
    if (cached?.id === id && validSummary(cached.summary, id)) return cached.summary;
  } catch { /* Storage may be unavailable in a WebView. */ }
}

export default function HomeCard({ day, tree, prepared, onDeadline }: { day: string; tree: DeckTreeNode; prepared?: HomePlan; onDeadline?: (at: number) => void }) {
  const { navigate, prefs, prefsHydrated, patchPrefsFromLatest } = useApp();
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
  const { item, fresh: complete } = view;
  useEffect(() => {
    if (id && item) held.current = { base: heldBase(id), day, quotas, item };
    else if (!item) held.current = undefined;
  }, [id, day, quotas, item]);
  useEffect(() => {
    if (!cacheId || !complete || prefsHydrated !== true) return;
    let live = true;
    void patchPrefsFromLatest(latest => live ? summaryWrite(latest, cacheId, complete) : {});
    return () => { live = false; };
  }, [cacheId, prefsHydrated, complete?.due, complete?.words, complete?.grammar, complete?.started, complete?.count,
    complete?.next, complete?.status, complete?.countdown]);
  useEffect(() => {
    if (!id) return;
    const timer = setTimeout(() => { void prepareToday().catch(() => {}); }, 100);
    return () => clearTimeout(timer);
  }, [id]);
  if (!daily.showHome || (plan && !plan.daily.showHome)) return null;
  // A failed or partial read never implies zero work: show the matching cached summary as stale, or only a retry.
  const shown = item ?? (view.busy && !view.retry ? lastSummary(prefs) : undefined);
  if (!shown) return view.retry ? <section className="amgi-card jlpt-summary jlpt-home" aria-label="오늘의 JLPT">
    <InlineRetry message={prefsHydrated === false ? copy['jlpt.prefsFailed'] : copy['jlpt.readFailed']} retry={view.retry} /></section> : null;
  const { level, date, countdown, status, due, words, grammar, started, count, next } = shown;
  const percent = count ? started * 100 / count : 0;
  return <section className="amgi-card jlpt-summary tabular jlpt-home" aria-label="오늘의 JLPT" data-pace={item && status}
    {...(!item && { 'data-waiting': true, 'aria-hidden': true, inert: true })}
    {...(view.stale && { 'data-stale': true })} {...(view.busy && { 'aria-busy': true })}>
    <div className="jlpt-line jlpt-summary-top">
      <div className="jlpt-line jlpt-summary-goal">
        <h2 className="jlpt-title">JLPT {level}</h2><strong>{countdown}</strong>
        <time className="jlpt-muted" dateTime={date}>{date}</time>
      </div>
      <strong className="jlpt-status" data-pace={status}>{status}</strong>
    </div>
    <div className="jlpt-work">
      <div className="jlpt-line"><strong>오늘 남은 양</strong>
        <span className="jlpt-muted">어휘 · 기본 문법</span></div>
      <dl className="jlpt-amounts">
        <div><dt>핵심 복습</dt><dd>{due.toLocaleString()}<span>장</span></dd></div>
        <div><dt>새 단어</dt><dd>{words.toLocaleString()}<span>개</span></dd></div>
        <div><dt>문법</dt><dd>{grammar.toLocaleString()}<span>개</span></dd></div>
      </dl>
    </div>
    {count > 0 && <div className="jlpt-vocab">
      <div className="jlpt-line"><strong>{level}까지 어휘 시작</strong>
        <span>{started.toLocaleString()} / {count.toLocaleString()}개 · {Math.floor(percent)}%</span></div>
      <div className="amgi-progress amgi-progress-sm" role="progressbar" aria-label={level + '까지 어휘 시작'}
        aria-valuemin={0} aria-valuenow={started} aria-valuemax={count}>
        <div className="amgi-progress-fill" style={{ width: percent + '%' }} />
      </div>
    </div>}
    {view.stale && view.retry && <InlineRetry message={copy['read.stale']} retry={view.retry} />}
    <div className="jlpt-next">
      <span className="jlpt-muted">{next ? '다음 · ' + next : '오늘의 학습 순서 확인하기'}</span>
      <button type="button" className="amgi-btn amgi-btn-blue" onClick={() => navigate('#/jlpt')}>
        오늘의 JLPT 시작하기 <IconChevronRight size={18} />
      </button>
    </div>
  </section>;
}
