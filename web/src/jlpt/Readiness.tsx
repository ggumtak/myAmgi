import { useApp } from '../context/AppContext';
import { studyDayKey } from '../components/decks/deckListLogic';
import { sections } from './companion';
import { useMaterial } from './availability';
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
    case 'core': return plan.time.studyDays ? '새 단어와 문법은 기본량만 보고 핵심 복습부터 정리해요.' : '핵심 복습부터 정리해요.';
    case 'mock': return '처음 보는 모의고사 한 회를 시간 재고 풀어 봐요.';
    case 'section': return `하루 15분은 ${weakest(plan)}에 써 봐요.`;
    case 'questions': return `하루 15분은 ${typeLabels[type]}에 써 봐요.`;
    case 'pace': return '매일 새 단어와 문법 기본량을 챙겨 봐요.';
    case 'steady': return '지금 리듬을 이어 가요.';
  }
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
  const ready = !r?.latest ? '준비 단계' : r.strict ? '최근 3회 목표 달성' : '실전 연습 중';
  const waiting = pending || plan.kanjiPending || plan.reviews.incomplete || plan.questionsPending || !r;
  if (!open && (waiting || retry || plan.failedCourses || plan.kanjiError || !plan.previewReady || plan.retryPractice || !plan.practice
    || Object.values(plan.reviews.rows).some(row => row?.retry || row?.pending))) return null;
  return <section className="amgi-card jlpt-card jlpt-ready">
    <div className="jlpt-line"><h2 className="jlpt-title">JLPT 합격 준비도</h2><strong>{plan.goal.level}</strong></div>
    <div className="jlpt-line"><span>학습 진도</span><strong>{plan.pace.status}</strong></div>
    <div className="jlpt-line">
      <span>기억 유지</span>
      {retry ? <InlineRetry retry={retry} /> : <strong>{rate === undefined ? '측정 중' : Math.floor(rate) + '%'}</strong>}
    </div>
    {open && <div className="jlpt-muted">최근 30일 · 핵심 복습 50회부터 표시
      {!plan.reviews.incomplete && !plan.kanjiPending && !plan.kanjiError && <div>
        {plan.stop?.days ? `약 ${plan.stop.days}일이면 정리` : plan.stop ? '복습 시간 필요' : '안정'}
      </div>}
    </div>}
    <div className="jlpt-line"><span>실전 준비도</span>
      {plan.retryMock ? <InlineRetry retry={plan.retryMock} /> : <strong>{r ? ready : '…'}</strong>}
    </div>
    {open && r && <div className="jlpt-muted">
      {r.latest ? '최근 첫 응시 3회 연속 평균 75% 이상, 영역별 70% 이상, 독해 시간 준수'
        : <>{typeof first === 'number' ? `처음 푼 문제 정답률 ${first}% · 유형별 5문제부터` : '처음 푼 문제는 유형별 5문제부터 표시'}
          {check && <div>다음 점검 · {check.due} {check.target}</div>}</>}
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

function Bridge({ day }: { day: string }) {
  const { plan } = usePlan(day, undefined, 'stats');
  return plan ? <Readiness plan={plan} /> : null;
}

export default function StatsBridge({ hour }: { hour: number }) {
  const { collectionVersion } = useApp();
  const found = useMaterial(collectionVersion, true);
  return found ? <Bridge day={studyDayKey(new Date(), hour)} /> : null;
}
