import { useEffect, useMemo } from 'react';
import type { DeckTreeNode } from '../anki/decks';
import { useApp } from '../context/AppContext';
import { IconChevronRight } from '../ui';
import { usePlan, type Plan } from './usePlan';
import { prepareToday } from './availability';
import { InlineRetry } from './InlineRetry';
import { copy } from '../copy/remaining';
import './jlpt.css';

const storageKey = 'jlpt.home.summary.v1';
function summary(plan: Plan) {
  const { goal, pace, time, reviews, words, grammar } = plan;
  return {
    level: goal.level, date: goal.examDate, countdown: time.dDay, status: pace.status,
    due: reviews.due, words: words.remaining, grammar: grammar.remaining,
    started: pace.words.started, count: pace.words.started + pace.words.remaining,
    next: reviews.label || '',
  };
}

function lastSummary(id?: string): ReturnType<typeof summary> | undefined {
  if (!id || typeof window === 'undefined') return;
  try {
    const cached = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (cached?.id !== id) return;
    const s = cached.summary;
    if ([s.level,s.date,s.countdown,s.status,s.next].every(x => typeof x === 'string') &&
      [s.due,s.words,s.grammar,s.started,s.count].every(x => Number.isSafeInteger(x) && x >= 0)) return s;
  } catch { /* Storage may be unavailable in a WebView. */ }
}

export default function HomeCard({ day, tree }: { day: string; tree: DeckTreeNode }) {
  const { navigate } = useApp();
  const { id, plan, error, retry } = usePlan(day, tree);
  const previous = useMemo(() => lastSummary(id), [id]);
  const fresh = plan && !plan.reviews.incomplete ? summary(plan) : undefined;
  const item = fresh ?? previous;
  useEffect(() => {
    if (!id || !fresh || plan?.failedCourses) return;
    try { localStorage.setItem(storageKey, JSON.stringify({ id, summary: fresh })); } catch { /* optional */ }
  }, [id, fresh?.due, fresh?.words, fresh?.grammar, fresh?.started, fresh?.count, fresh?.next, fresh?.status]);
  useEffect(() => {
    if (!id) return;
    const timer = setTimeout(() => { void prepareToday().catch(() => {}); }, 100);
    return () => clearTimeout(timer);
  }, [id]);
  // A failed read never implies zero work: show the matching cached summary as stale, or only a retry.
  if (!item) return error ? <section className="amgi-card jlpt-summary jlpt-home" aria-label="오늘의 JLPT">
    <InlineRetry message={copy['jlpt.readFailed']} retry={retry} /></section> : null;
  if (plan && !plan.daily.showHome) return null;
  const { level, date, countdown, status, due, words, grammar, started, count, next } = item;
  const percent = count ? started * 100 / count : 0;
  return <section className="amgi-card jlpt-summary tabular jlpt-home" aria-label="오늘의 JLPT" data-pace={status}>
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
    {!fresh && error && <InlineRetry message={copy['read.stale']} retry={retry} />}
    <div className="jlpt-next">
      <span className="jlpt-muted">{next ? '다음 · ' + next : '오늘의 학습 순서 확인하기'}</span>
      <button type="button" className="amgi-btn amgi-btn-blue" onClick={() => navigate('#/jlpt')}>
        오늘의 JLPT 시작하기 <IconChevronRight size={18} />
      </button>
    </div>
  </section>;
}
