import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CustomStudySheet } from '../components/decks/CustomStudySheet';
import { Ear } from './Ear';
import { studyPath } from '../components/study/studyPath';
import { useApp } from '../context/AppContext';
import { hasOpenModal, IconCheck, IconPlay } from '../ui';
import { PaceSummary } from './PaceSummary';
import { RelatedWords } from './KanjiView';
import { InlineRetry } from './InlineRetry';
import { reviewOrder, stepCount, optionalKinds, reviewLabels, reviewTitle, type ReviewKind, type ReviewStep } from './plan';
import { focusTypes } from './questions/selection';
import { typeLabels } from './questions/types';
import { levelsThrough } from './scope';
import { clock } from './questions/logic';
import { Practice } from './Practice';
import { MockCard } from './MockCard';
import type { Plan } from './usePlan';
import { plannedPath } from './continuation';
import { copy } from '../copy/remaining';
import { courses, studyPlan } from './studyPlan';
import { markFromPlan, startStep, type useStartOnce } from './startOnce';
import { startToday } from './TodayStudy';

function Check({ done }: { done: boolean }) {
  return (
    <span className={`jlpt-check${done ? ' is-done' : ''}`} aria-hidden="true">
      {done && <IconCheck size={16} />}
    </span>
  );
}

function Task({ title, done, detail, optional, children }: {
  title: string; done: boolean; detail: ReactNode; optional?: boolean; children?: ReactNode;
}) {
  return (
    <li className="jlpt-task" data-course={title}>
      <div className="jlpt-line">
        <div className="jlpt-task-name">
          <Check done={done} />
          <div>
            <h3>{title}{optional && <span className="jlpt-optional">선택</span>}</h3>
            <div className="jlpt-muted">{detail}</div>
          </div>
        </div>
        {done && !optional && <strong className="jlpt-done">완료</strong>}
      </div>
      {children}
    </li>
  );
}

function Reviews({ reviews, optional = false }: Pick<Plan, 'reviews'> & { optional?: boolean }) {
  const { navigate } = useApp();
  const { rows } = reviews;
  const due = reviews.total;
  const incomplete = reviewOrder.some(k => rows[k]?.pending || rows[k]?.retry);
  function row(kind: ReviewKind) {
    const item = rows[kind];
    const name = reviewLabels[kind];
    if (!item || item.pending) return <div key={kind} className="jlpt-muted">{name} …</div>;
    if (item.retry) return <InlineRetry key={kind} message={`${name} 복습을 불러오지 못했어요.`} retry={item.retry} />;
    const steps: ReviewStep[] = item.steps ?? [{ ...item, label: item.target?.label ?? name }];
    return steps.map(step => {
      const target = (step.deckId ? item.target?.deckId === step.deckId && item.target.label === step.label : item.target?.label === step.label)
        ? item.target : undefined;
      const count = stepCount(step);
      return (
        <div className="jlpt-line jlpt-step" key={step.label + step.deckId}>
          <span>
            {step.label}
            {(step.mixed || target?.mixed) && !!count && ' · 다른 복습 포함'}
            {!!step.blocked && ` · 새 카드 뒤 ${step.blocked.toLocaleString()}장`}
            {!!step.limited && ` · 한도 도달 ${step.limited}장`}
            {!!step.tomorrow && step.tomorrow > (step.limited ?? 0) && ` · 내일 ${step.tomorrow - (step.limited ?? 0)}장`}
          </span>
          {count ? <strong>{count.toLocaleString()}장</strong>
            : step.finished ? <strong>완료</strong> : null}
          {!!step.blocked && <button type="button" className="amgi-btn amgi-btn-secondary"
            onClick={() => navigate(`#/deck-options/${step.deckId}`)}>덱 설정</button>}
          {optional && target && <button type="button" className="amgi-btn amgi-btn-secondary" aria-label={reviewTitle(target) + ' 복습 시작'}
            onClick={() => navigate(studyPath(target.deckId, 'jlpt-review'))}>시작</button>}
        </div>
      );
    });
  }
  if (optional) return <>{optionalKinds.map(row)}</>;
  return (
    <li className="jlpt-task jlpt-reviews">
      <div className="jlpt-task-name">
        <Check done={!incomplete && !due} />
        <h3>복습{due ? ` ${due.toLocaleString()}장${incomplete ? '+' : ''}` : !incomplete && ' · 완료'}</h3>
      </div>
      {reviewOrder.map(row)}
    </li>
  );
}

/** Reads again what failed. Reading the courses again reads the whole plan. */
export function retryFailed({ kanjiError, retryKanji, retryCourses, reviews }: Pick<Plan, 'kanjiError' | 'retryKanji' | 'retryCourses' | 'reviews'>) {
  if (retryCourses) return retryCourses();
  if (kanjiError) retryKanji();
  // The rows share one read.
  reviewOrder.map(k => reviews.rows[k]?.retry).find(Boolean)?.();
}

export function Today({ plan, questionRetry, start, refreshing }: {
  plan: Plan; questionRetry?: ReactNode; start?: ReturnType<typeof useStartOnce>; refreshing?: boolean;
}) {
  const { navigate, collectionVersion, info } = useApp();
  const first = info?.todayReviewsFirstV1 === true;
  const [customDeck, setCustomDeck] = useState<number>();
  const { reviews, kanji, words, grammar, time } = plan;
  const focus = useMemo(() => focusTypes(plan.attempts, levelsThrough(plan.goal.level))[0], [plan.attempts, plan.goal.level]);
  const work = useMemo(() => studyPlan(plan), [plan]);
  const ready = plan.cutoff && !plan.kanjiError && !plan.kanjiPending && !plan.failedCourses &&
    !reviewOrder.some(k => reviews.rows[k]?.pending || reviews.rows[k]?.retry);
  // While the plan is read again, the earlier one still shows what failed.
  const failed = !refreshing && (!!plan.kanjiError || !!plan.failedCourses || reviewOrder.some(k => reviews.rows[k]?.retry));
  const counts = courses.map(c => work.stages.reduce((n, s) => s.course === c ? n + s.slots : n, 0));
  const extra = kanji?.done && kanji.target?.newCount ? kanji.target : undefined;
  const optionalIncomplete = optionalKinds.some(kind => reviews.rows[kind]?.retry || reviews.rows[kind]?.pending);
  useEffect(() => {
    if (!start?.on || !start.settled) return;
    const step = startStep({ ready: !!ready, failed, first: start.firstLook(), work: !!work.stages.length, open: hasOpenModal(), late: Date.now() >= plan.cutoff });
    if (step === 'cancel') start.cancel();
    if (step === 'retry') retryFailed(plan);
    if (step === 'start') start.go(startToday(work, plan.cutoff, collectionVersion, plan.goal.level, first));
  }, [start, ready, failed, work, plan, plan.cutoff, collectionVersion, plan.goal.level, first]);

  function newTask(title: string, quota: Plan['words']) {
    if (plan.failedCourses?.has(quota === words ? 'words' : 'grammar') && plan.retryCourses) {
      return <li className="jlpt-task"><InlineRetry message={title + ' 기록을 불러오지 못했어요.'} retry={plan.retryCourses} /></li>;
    }
    const { reason, target, limited, introduced, limit, baseline } = quota;
    const detail = reason || (target ? target.label + ' · ' : '') + `${introduced} / ${limit}개`;
    return (
      <Task title={title} done={quota.done} detail={detail}>
        {!reason && limit !== baseline && (
          <div className="jlpt-adjustment">
            {limit > baseline
              ? `남은 ${time.studyDays}일 동안 나누면 오늘은 ${limit}개예요. 평소 최소량은 ${baseline}개예요.`
              : `하루 최소량은 ${baseline}개예요. 오늘은 마지막 ${limit}개만 보면 돼요.`}
          </div>
        )}
        {!quota.done && limited && target && (
          <div className="jlpt-limit">
            <div>이 덱의 오늘 한도로 새 카드를 {target.newCount}장 더 볼 수 있어요.</div>
            <button className="amgi-btn amgi-btn-secondary" type="button"
              onClick={() => setCustomDeck(target.deckId)}>오늘 새 카드 늘리기</button>
          </div>
        )}
      </Task>
    );
  }

  return (
    <>
      <PaceSummary plan={plan}>
        {!!ready && (work.stages.length ? <>
          <button type="button" className="amgi-btn amgi-btn-blue" onClick={() => {
            if (Date.now() >= plan.cutoff) return;
            navigate(startToday(work, plan.cutoff, collectionVersion, plan.goal.level, first));
            markFromPlan();
          }}>
            <IconPlay size={18} />
            {work.started ? copy['jlpt.today.resume'] : copy['jlpt.today.start']}
          </button>
          <div className="jlpt-muted jlpt-breakdown">{copy['jlpt.today.breakdown'](reviews.total, counts[0], counts[1], counts[2])}</div>
        </> : <strong className="jlpt-done">{work.blocked.size ? copy['loop.order'] :
          work.limits.length ? copy['jlpt.session.endLimit'](work.limits[0].label) : copy['jlpt.today.allDone']}</strong>)}
      </PaceSummary>
      <section className="amgi-card">
        <h2 className="jlpt-title">{copy['jlpt.today.cardsTitle']}</h2>
        <ul className="jlpt-tasks">
          <Reviews reviews={reviews} />
          {plan.kanjiError && (
            <li className="jlpt-task"><InlineRetry message={plan.kanjiError} retry={plan.retryKanji} /></li>
          )}
          {kanji && (
            <Task title="새 한자" done={kanji.done}
              optional={kanji.done && (!!kanji.target || !!kanji.stats.bookRemaining)}
              detail={<>
                {kanji.target && <span>{kanji.target.label} · </span>}
                이번 분량 {kanji.studied} / {kanji.block}자
                <div>최근 7일 {kanji.week.toLocaleString()} / {kanji.weekly.toLocaleString()}자</div>
              </>}>
              {!kanji.target && (!kanji.done || kanji.stats.bookRemaining > 0) && (
                <div className="jlpt-adjustment">지금 볼 수 있는 새 한자 카드가 없어요.</div>
              )}
              {kanji.nudge && <div className="jlpt-adjustment">오늘은 한자 {kanji.block}자를 이어서 공부해 봐요.</div>}
              {kanji.history.carried > 0 && (
                <div className="jlpt-adjustment">학습일이 바뀌기 전에 이어서 공부한 {kanji.history.carried}자도 포함했어요.</div>
              )}
              {!kanji.done && kanji.limited && kanji.target && (
                <div className="jlpt-limit">
                  <div>오늘 이 덱에서 새 카드를 {kanji.target.newCount}장 더 볼 수 있어요.
                      {kanji.extra > 0 && ` 남은 분량을 다 보려면 한도를 ${kanji.extra}장 늘리면 돼요.`}</div>
                  <button className="amgi-btn amgi-btn-secondary" type="button"
                    onClick={() => setCustomDeck(kanji.target!.deckId)}>오늘 새 카드 늘리기</button>
                </div>
              )}
              <RelatedWords plan={plan} />
            </Task>
          )}
          {newTask('새 단어', words)}
          {newTask('기본 문법', grammar)}
        </ul>
      </section>
      <section className="amgi-card">
        <h2 className="jlpt-title">{copy['jlpt.today.practiceTitle']}</h2>
        <ul className="jlpt-tasks">
          {questionRetry && <li key="question-retry" className="jlpt-task">{questionRetry}</li>}
          {plan.slot && (
            <li key="questions" className="jlpt-task jlpt-line">
              <div className="jlpt-task-name">
                <Check done={plan.slot.done} />
                <div>
                  <h3>덱 문제 15분{plan.slot.done && ' · 완료'}</h3>
                  <div className="jlpt-muted">
                    {plan.slot.count ? `${clock(plan.slot.ms)} / 15:00 · ${plan.slot.count}문제 · 정답률 ${plan.slot.percent}%`
                      : '어휘·문법 연습'}
                  </div>
                  {focus && <div className="jlpt-muted">덱 문제는 {typeLabels[focus]} 위주로 풀어요.</div>}
                </div>
              </div>
              {plan.slot.available ? (
                <button type="button" className="amgi-btn amgi-btn-secondary" aria-label="덱 문제 시작"
                  onClick={() => navigate('#/jlpt/questions?set=daily')}>{plan.slot.done ? '더 풀기' : '시작'}</button>
              ) : <span className="jlpt-muted">남은 문제가 없어요.</span>}
            </li>
          )}
          <Practice plan={plan} />
        </ul>
        <MockCard plan={plan} compact />
      </section>
      <details className="amgi-card jlpt-reviews">
        <summary>시간 날 때 (선택){!optionalIncomplete && ` ${reviews.optional.toLocaleString()}장`}</summary>
        <div className="jlpt-muted">음성과 한국어→일본어 카드는 선택이에요. 진도에는 포함되지 않아요.</div>
        <Reviews reviews={reviews} optional />
        {(words.introduced > 0 || reviews.rows.words?.reviewed) && <Ear level={plan.goal.level} bonus />}
        {extra && <button type="button" className="amgi-btn amgi-btn-secondary" onClick={() =>
          navigate(plannedPath({ course: 'kanji', cap: extra.newCount, deckId: extra.deckId, cutoff: plan.cutoff }, collectionVersion))}>
          {copy['jlpt.today.extraKanji'](extra.newCount)}
        </button>}
      </details>
      {customDeck !== undefined && <CustomStudySheet deckId={customDeck} reviewerMode="jlpt"
        onExpanded={async () => { /* Stay on Today. The sheet bumps collectionVersion. */ }} onClose={() => setCustomDeck(undefined)} />}
    </>
  );
}
