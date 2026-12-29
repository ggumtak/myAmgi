import { useApp } from '../context/AppContext';
import { studyDayKey } from '../components/decks/deckListLogic';
import { sections } from './companion';
import { copy } from '../copy/remaining';
import { useMaterialState } from './availability';
import { lastSummary } from './homePrefs';
import { monthDay, paceLabel } from './PaceSummary';
import { InlineRetry } from './InlineRetry';
import { optionalRead } from './optionalRead';
import { focusTypes } from './questions/selection';
import { typeLabels } from './questions/types';
import { readRetention, unseen, weakest, weekly } from './readinessLogic';
import { levelsThrough } from './scope';
import { useOptional, usePlan, type Plan } from './usePlan';
import './jlpt.css';

const cache = new WeakMap<Plan['progress'], ReturnType<typeof optionalRead<Awaited<ReturnType<typeof readRetention>>>>>();
export function cachedRetention(plan: Plan) {
  return cache.get(plan.progress)?.get().value?.rate;
}

export function useRetention(plan: Plan) {
  let source = cache.get(plan.progress);
  if (!source) {
    const level = plan.goal.level;
    source = optionalRead(s => readRetention(level, s));
    cache.set(plan.progress, source);
  }
  const state = useOptional(source, true);
  return { rate: state?.value?.rate, pending: state?.pending, retry: state?.failed ? source.retry : undefined };
}

function guidance(plan: Plan, action: ReturnType<typeof weekly>) {
  const type = focusTypes(plan.attempts, levelsThrough(plan.goal.level))[0];
  switch (action) {
    case 'core': return plan.portion ? copy['jlpt.portion.week'] : plan.time.studyDays ? '새 단어와 문법은 기본량만 보고 핵심 복습부터 정리해요.' : '핵심 복습부터 정리해요.';
    case 'mock': return '처음 보는 모의고사 한 회를 시간 재고 풀어 봐요.';
    case 'section': return copy['advice.week'](weakest(plan)!);
    case 'questions': return copy['advice.week'](typeLabels[type]);
    case 'pace': return '매일 새 단어와 문법 기본량을 챙겨 봐요.';
    case 'steady': return '지금 리듬을 이어 가요.';
  }
}

/** The card on 통계 before its numbers: the same rows, so the page below does not move. */
export function ReadinessWait({ level, retry }: { level?: string; retry?: () => void }) {
  return <section className="amgi-card jlpt-card jlpt-ready" aria-busy={!retry}>
    <div className="jlpt-line"><h2 className="jlpt-title">JLPT 합격 준비도</h2><strong>{level}</strong></div>
    {['학습 진도', '기억 유지', copy['mock.title']].map(name =>
      <div key={name} className="jlpt-line"><span>{name}</span><strong>…</strong></div>)}
    {retry ? <InlineRetry message={copy['jlpt.readyFailed']} retry={retry} />
      : <button type="button" className="amgi-btn amgi-btn-secondary" disabled>{copy['jlpt.readyLoading']}</button>}
  </section>;
}

export function Readiness({ plan, open }: { plan: Plan; open?: (exam: boolean) => void }) {
  const { navigate } = useApp();
  const { rate, pending, retry } = useRetention(plan);
  const r = plan.readiness;
  const check = r?.checks.find(c => !c.met && c.due >= plan.day);
  const first = !r?.latest && unseen(plan.attempts, levelsThrough(plan.goal.level));
  const action = weekly(plan, rate);
  const language = r?.last?.rates.length === 3 && weakest(plan) === sections(plan.goal.level)[0];
  const exam = action === 'mock' || (action === 'section' && language);
  const ready = !r?.latest ? '준비 단계' : r.strict ? '최근 3회 목표 달성' : '연습 중';
  const waiting = pending || plan.kanjiPending || plan.reviews.incomplete || plan.questionsPending || !r;
  if (!open) {
    const retries = [retry, plan.failedCourses && plan.retryCourses, plan.kanjiError && plan.retryKanji, plan.retryJournals,
      !plan.questionsPending && !plan.previewReady && plan.retryQuestions,
      ...Object.values(plan.reviews.rows).map(row => row?.retry)].filter(f => !!f);
    if (retries.length) return <ReadinessWait level={plan.goal.level} retry={() => new Set(retries).forEach(run => run())} />;
    if (waiting || !plan.practice || Object.values(plan.reviews.rows).some(row => row?.pending)) return <ReadinessWait level={plan.goal.level} />;
  }
  return <section className="amgi-card jlpt-card jlpt-ready">
    <div className="jlpt-line"><h2 className="jlpt-title">JLPT 합격 준비도</h2><strong>{plan.goal.level}</strong></div>
    <div className="jlpt-line"><span>학습 진도</span><strong>{paceLabel(plan.pace)}</strong></div>
    <div className="jlpt-line">
      <span>기억 유지</span>
      {retry ? <InlineRetry retry={retry} /> : <strong>{rate === undefined ? '측정 중' : Math.floor(rate) + '%'}</strong>}
    </div>
    {open && <div className="jlpt-muted">최근 30일 · 핵심 복습 50회부터 표시
      {!plan.reviews.incomplete && !plan.kanjiPending && !plan.kanjiError && <div>
        {plan.stop?.days ? `약 ${plan.stop.days}일이면 정리` : plan.stop ? '복습 시간 필요' : '안정'}
      </div>}
    </div>}
    {!plan.retryJournals && <div className="jlpt-line"><span>{copy['mock.title']}</span>
      <strong>{r ? ready : '…'}</strong>
    </div>}
    {open && r && <div className="jlpt-muted">
      {r.latest ? '최근 첫 응시 3회 연속 평균 75% 이상, 영역별 70% 이상, 독해 시간 준수'
        : <>{typeof first === 'number' ? `처음 푼 문제 정답률 ${first}% · 유형별 5문제부터` : '처음 푼 문제는 유형별 5문제부터 표시'}
          {check && <div>{copy['mock.check'](monthDay(check.due), check.target, check.percent)}</div>}</>}
    </div>}
    {open ? !waiting && !retry && <div className="jlpt-section jlpt-week">
      <strong>이번 주 집중할 것</strong>
      <div>{guidance(plan, action)}</div>
      <button type="button" className="amgi-btn amgi-btn-secondary" onClick={() => {
        if (action === 'questions') navigate('#/jlpt/questions?set=daily');
        else open(exam);
      }}>{action === 'questions' ? '덱 문제 풀기' : exam ? '실전으로' : '오늘로 가기'}</button>
    </div> : <button className="amgi-btn amgi-btn-secondary" onClick={() => navigate('#/jlpt?tab=progress')}>진도 보기</button>}
  </section>;
}

function Bridge({ day, level }: { day: string; level?: string }) {
  const { plan, error, retry } = usePlan(day, undefined, 'stats');
  return plan ? <Readiness plan={plan} /> : plan === null ? null
    : <ReadinessWait level={level} retry={error ? retry : undefined} />;
}

export default function StatsBridge({ hour }: { hour: number }) {
  const { collectionVersion, prefs } = useApp();
  const found = useMaterialState(collectionVersion, true);
  // Until the decks are checked, only a device that has shown JLPT before keeps a place for it.
  const level = lastSummary(prefs)?.level;
  if (found) return <Bridge day={studyDayKey(new Date(), hour)} level={level} />;
  return found === undefined && level ? <ReadinessWait level={level} /> : null;
}
