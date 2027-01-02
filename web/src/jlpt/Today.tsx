import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CustomStudySheet } from '../components/decks/CustomStudySheet';
import { Ear } from './Ear';
import { timings } from '../phoneTimings';
import { studyPath } from '../components/study/studyPath';
import { useApp } from '../context/AppContext';
import { waitingSave } from '../context/waitingSaves';
import { hasOpenModal, IconPlay, useToast } from '../ui';
import { Check } from './Check';
import { PaceSummary } from './PaceSummary';
import { RelatedWords } from './KanjiView';
import { InlineRetry } from './InlineRetry';
import { DrillSheet, DrillTask, useDrill } from './drill/Drill';
import { HardSheet, HardTask, useHard } from './hard/Hard';
import { reviewOrder, stepCount, optionalKinds, reviewLabels, reviewTitle, type ReviewKind, type ReviewStep } from './plan';
import { focusTypes } from './questions/selection';
import { typeLabels } from './questions/types';
import { levelsThrough } from './scope';
import { clock } from './questions/logic';
import { Practice, RunningSession, useSession } from './Practice';
import { drillStep, nextSteps } from './nextSteps';
import { MockCard } from './MockCard';
import type { Plan } from './usePlan';
import { plannedPath } from './continuation';
import { copy } from '../copy/remaining';
import { offer, studyPlan, type Course } from './studyPlan';
import { markFromPlan, startStep, type useStartOnce } from './startOnce';
import { startToday } from './TodayStudy';
import { liftPatch, morePatch } from './settings';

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

function Reviews({ reviews, portion, optional = false }: Pick<Plan, 'reviews'> & Partial<Pick<Plan, 'portion'>> & { optional?: boolean }) {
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
            : step.finished && !portion?.rest ? <strong>완료</strong> : null}
          {!!step.blocked && <button type="button" className="amgi-btn amgi-btn-secondary"
            onClick={() => navigate(`#/deck-options/${step.deckId}`)}>덱 설정</button>}
          {optional && target && <button type="button" className="amgi-btn amgi-btn-secondary" aria-label={reviewTitle(target) + ' 복습 시작'}
            onClick={() => { timings.first('plan'); navigate(studyPath(target.deckId, 'jlpt-review')); }}>시작</button>}
        </div>
      );
    });
  }
  if (optional) return <>{optionalKinds.map(row)}</>;
  return (
    <li className="jlpt-task jlpt-reviews">
      <div className="jlpt-task-name">
        <Check done={!incomplete && !due} />
        <h3>{!due && portion?.rest ? copy['jlpt.portion.heading'] : <>복습{due ? ` ${due.toLocaleString()}장${incomplete ? '+' : ''}` : !incomplete && ' · 완료'}</>}</h3>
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

export function Today({ plan, questionRetry, stale, start, refreshing }: {
  plan: Plan; questionRetry?: ReactNode; stale?: () => void; start?: ReturnType<typeof useStartOnce>; refreshing?: boolean;
}) {
  const { navigate, collectionVersion, info, patchPrefsFromLatest } = useApp();
  const { showToast } = useToast();
  const [adding, setAdding] = useState<'saving' | 'saved' | 'lifted'>();
  const first = info?.todayReviewsFirstV1 === true;
  const [customDeck, setCustomDeck] = useState<{ deckId: number; newCards: number }>();
  const { reviews, kanji, words, grammar, time, portion } = plan;
  const focus = useMemo(() => focusTypes(plan.attempts, levelsThrough(plan.goal.level))[0], [plan.attempts, plan.goal.level]);
  const work = useMemo(() => studyPlan(plan), [plan]);
  const ready = plan.cutoff && !plan.kanjiError && !plan.kanjiPending && !plan.failedCourses &&
    !reviewOrder.some(k => reviews.rows[k]?.pending || reviews.rows[k]?.retry);
  // While the plan is read again, the earlier one still shows what failed.
  const failed = !refreshing && (!!plan.kanjiError || !!plan.failedCourses || reviewOrder.some(k => reviews.rows[k]?.retry));
  const session = useSession(plan.practice);
  const drill = useDrill(plan, !!start?.covered);
  const hard = useHard(plan, !!start?.covered);
  const after = plan.questionsPending || drill.pending ? undefined : drill.todo ? drillStep : nextSteps(plan)[0];
  const finished = !after && !!plan.practice && !plan.questionsPending && !questionRetry && !drill.pending && !drill.failed;
  const offers = useMemo(() => ({ kanji: offer(plan, work, 'kanji'), words: offer(plan, work, 'words'), grammar: offer(plan, work, 'grammar') }), [plan, work]);
  const amounts = { kanji: offers.kanji.given, words: plan.failedCourses?.has('words') ? words.remaining : offers.words.given,
    grammar: plan.failedCourses?.has('grammar') ? grammar.remaining : offers.grammar.given };
  // An ordinary session would serve the reviews held back in that deck first.
  const extra = kanji?.done && kanji.target?.newCount && !portion?.held.includes(kanji.target.deckId) ? kanji.target : undefined;
  const optionalIncomplete = optionalKinds.some(kind => reviews.rows[kind]?.retry || reviews.rows[kind]?.pending);
  useEffect(() => {
    if (!start?.on || !start.settled) return;
    const step = startStep({ ready: !!ready, failed, first: start.firstLook(), work: !!work.stages.length, open: hasOpenModal(), late: Date.now() >= plan.cutoff });
    if (step === 'cancel') {
      timings.cancel('F', failed);
      start.cancel();
    }
    if (step === 'retry') retryFailed(plan);
    if (step === 'start') {
      timings.mark('F', 'plan');
      start.go(startToday(work, plan.cutoff, collectionVersion, plan.goal.level, first));
    }
  }, [start, ready, failed, work, plan, plan.cutoff, collectionVersion, plan.goal.level, first]);
  function begin() {
    if (Date.now() >= plan.cutoff) return timings.cancel('F');
    timings.mark('F', 'plan');
    navigate(startToday(work, plan.cutoff, collectionVersion, plan.goal.level, first));
    markFromPlan();
  }
  async function more(how: 'more' | 'all' | 'back' = 'more') {
    if (!portion || adding) return;
    if (how !== 'back') timings.first('more');
    setAdding('saving');
    const patch = how === 'more' ? morePatch(plan.day, portion) : liftPatch(plan.day, how === 'all');
    const saved = await waitingSave(patchPrefsFromLatest(() => patch)).catch(() => false);
    setAdding(!saved || how === 'back' ? undefined : how === 'all' ? 'lifted' : 'saved');
    if (!saved) {
      timings.cancel('F', true);
      showToast(copy['jlpt.portion.failed'], 'error');
    }
  }
  // What was added belongs to its own day.
  useEffect(() => setAdding(undefined), [plan.day]);
  // The session starts from the plan that holds the added reviews.
  useEffect(() => {
    if ((adding !== 'saved' && adding !== 'lifted') || !ready || (portion?.rest && (adding === 'lifted' || !work.stages.length))) return;
    setAdding(undefined);
    if (work.stages.length) begin();
    else timings.cancel('F');
  });
  // The end of a session asks for reading or listening. Without the records there is nothing to start it on.
  useEffect(() => {
    if (!start?.skill || (!plan.practice && !plan.retryJournals)) return;
    start.cancel();
    if (plan.practice && !hasOpenModal()) session.start(start.skill);
  }, [start, plan, session]);

  useEffect(() => {
    if (!start?.drill || drill.pending) return;
    start.cancel();
    if (drill.ready && !hasOpenModal()) drill.open();
  }, [start, drill]);

  // Limits and small decks can leave the session with fewer new cards than the row asks for.
  function supply(course: Course) {
    const { given, missing, limited } = offers[course];
    if (!ready || !missing || (!given && !limited)) return null;
    return (
      <div className="jlpt-limit">
        <div>{given ? copy['jlpt.today.supply'][course](given) : copy['jlpt.today.noSupply']}</div>
        {limited && <button className="amgi-btn amgi-btn-secondary" type="button"
          onClick={() => setCustomDeck({ deckId: limited.deckId, newCards: limited.more })}>{copy['jlpt.today.raise'](limited.label)}</button>}
      </div>
    );
  }

  function newTask(title: string, course: 'words' | 'grammar') {
    const quota = plan[course];
    if (plan.failedCourses?.has(course) && plan.retryCourses) {
      return <li className="jlpt-task"><InlineRetry message={title + ' 기록을 불러오지 못했어요.'} retry={plan.retryCourses} /></li>;
    }
    const { reason, target, introduced, limit, baseline } = quota;
    const detail = reason || (portion && !quota.done ? copy['jlpt.portion.rest'] : '') || (target ? target.label + ' · ' : '') + `${introduced} / ${limit}개`;
    return (
      <Task title={title} done={quota.done} detail={detail}>
        {!reason && !portion && limit !== baseline && (
          <div className="jlpt-adjustment">
            {limit > baseline
              ? `남은 ${time.studyDays}일 동안 나누면 오늘은 ${limit}개예요. 평소 최소량은 ${baseline}개예요.`
              : `하루 최소량은 ${baseline}개예요. 오늘은 마지막 ${limit}개만 보면 돼요.`}
          </div>
        )}
        {supply(course)}
      </Task>
    );
  }

  return (
    <>
      <RunningSession {...session} />
      <DrillSheet drill={drill} />
      <HardSheet hard={hard} />
      <PaceSummary plan={plan} amounts={amounts}>
        {!ready && (stale || failed ? <InlineRetry message={copy['jlpt.today.failed']} retry={stale ?? (() => retryFailed(plan))} />
          : <button type="button" className="amgi-btn amgi-btn-blue" disabled>{copy['jlpt.today.loading']}</button>)}
        {!!ready && (work.stages.length ? <>
          <button type="button" className="amgi-btn amgi-btn-blue" onClick={() => { timings.first('plan'); begin(); }}>
            <IconPlay size={18} />
            {work.started ? copy['jlpt.today.resume'] : copy['jlpt.today.start']}
          </button>
          {plan.lifted && <button type="button" className="amgi-btn amgi-btn-secondary" disabled={!!adding}
            onClick={() => void more('back')}>{copy['jlpt.portion.back']}</button>}
        </> : <>
          <strong className="jlpt-done">{work.blocked.size ? copy['loop.order'] :
            work.limits.length && !portion?.rest ? copy['jlpt.session.endLimit'](work.limits[0].label)
              : finished ? copy['jlpt.today.everything'] : copy['jlpt.today.allDone']}</strong>
          {after && !(after.skill && session.timer) && (
            <button type="button" className="amgi-btn amgi-btn-blue" disabled={session.pending}
              onClick={() => after.drill ? drill.open() : after.skill ? session.start(after.skill) : navigate(after.path)}>{copy['jlpt.today.next'](after.label)}</button>
          )}
          {!!portion?.rest && <button type="button" className="amgi-btn amgi-btn-secondary" disabled={!!adding}
            onClick={() => void more()}>{copy['jlpt.portion.more'](Math.min(portion.size, portion.rest))}</button>}
        </>)}
        {!!ready && !!portion && (work.stages.length ? !!portion.rest : portion.rest > portion.size) && <button type="button" className="amgi-btn amgi-btn-secondary"
          disabled={!!adding} onClick={() => void more('all')}>{copy['jlpt.portion.all']}</button>}
      </PaceSummary>
      <section className="amgi-card">
        <h2 className="jlpt-title">{copy['jlpt.today.cardsTitle']}</h2>
        <ul className="jlpt-tasks">
          <Reviews reviews={reviews} portion={portion} />
          {plan.kanjiError && (
            <li className="jlpt-task"><InlineRetry message={plan.kanjiError} retry={plan.retryKanji} /></li>
          )}
          {kanji && (
            <Task title="새 한자" done={kanji.done}
              optional={kanji.done && (!!kanji.target || !!kanji.stats.bookRemaining)}
              detail={portion && !kanji.done && ready && !offers.kanji.given ? copy['jlpt.portion.rest'] : <>
                {kanji.target && <span>{kanji.target.label} · </span>}
                오늘 {kanji.studied} / {kanji.block}자
                <div>최근 7일 {kanji.week.toLocaleString()} / {kanji.weekly.toLocaleString()}자</div>
              </>}>
              {!kanji.target && (!kanji.done || kanji.stats.bookRemaining > 0) && (
                <div className="jlpt-adjustment">지금 볼 수 있는 새 한자 카드가 없어요.</div>
              )}
              {kanji.done && kanji.studied < kanji.block && (
                <div className="jlpt-adjustment">{copy[kanji.onPace ? 'kanji.onPace' : 'kanji.noStock']}</div>
              )}
              {kanji.nudge && (!portion || !!offers.kanji.given) && <div className="jlpt-adjustment">오늘은 한자 {kanji.block}자를 이어서 공부해 봐요.</div>}
              {kanji.history.carried > 0 && (
                <div className="jlpt-adjustment">학습일이 바뀌기 전에 이어서 공부한 {kanji.history.carried}자도 포함했어요.</div>
              )}
              {supply('kanji')}
              <RelatedWords plan={plan} />
            </Task>
          )}
          {newTask('새 단어', 'words')}
          {newTask('기본 문법', 'grammar')}
        </ul>
      </section>
      <section className="amgi-card">
        <h2 className="jlpt-title">{copy['jlpt.today.practiceTitle']}</h2>
        <ul className="jlpt-tasks">
          {questionRetry && <li key="question-retry" className="jlpt-task">{questionRetry}</li>}
          <DrillTask drill={drill} />
          <HardTask hard={hard} />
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
          <Practice plan={plan} session={session} />
        </ul>
        {(words.introduced > 0 || reviews.rows.words?.reviewed) && <Ear level={plan.goal.level} bonus />}
        <MockCard plan={plan} compact />
      </section>
      <details className="amgi-card jlpt-reviews">
        <summary>시간 날 때 (선택){!optionalIncomplete && ` ${reviews.optional.toLocaleString()}장`}</summary>
        <div className="jlpt-muted">음성과 한국어→일본어 카드는 선택이에요. 진도에는 포함되지 않아요.</div>
        <Reviews reviews={reviews} optional />
        {extra && <button type="button" className="amgi-btn amgi-btn-secondary" onClick={() => {
          timings.first('plan');
          navigate(plannedPath({ course: 'kanji', cap: extra.newCount, deckId: extra.deckId, cutoff: plan.cutoff }, collectionVersion));
        }}>
          {copy['jlpt.today.extraKanji'](extra.newCount)}
        </button>}
      </details>
      {customDeck !== undefined && <CustomStudySheet {...customDeck} reviewerMode="jlpt"
        onExpanded={async () => { /* Stay on Today. The sheet bumps collectionVersion. */ }} onClose={() => setCustomDeck(undefined)} />}
    </>
  );
}
