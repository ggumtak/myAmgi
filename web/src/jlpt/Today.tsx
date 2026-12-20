import { useMemo, useState, type ReactNode } from 'react';
import { CustomStudySheet } from '../components/decks/CustomStudySheet';
import { Ear } from './Ear';
import { studyPath } from '../components/study/studyPath';
import { useApp } from '../context/AppContext';
import { IconCheck, IconPlay } from '../ui';
import { PaceSummary } from './PaceSummary';
import { RelatedWords } from './KanjiView';
import { InlineRetry } from './InlineRetry';
import { coreKinds, optionalKinds, reviewLabels, reviewTitle, type ReviewKind, type ReviewStep } from './plan';
import { focusTypes } from './questions/selection';
import { typeLabels } from './questions/types';
import { levelsThrough } from './scope';
import { clock } from './questions/logic';
import { Practice } from './Practice';
import { MockCard } from './MockCard';
import type { Plan } from './usePlan';
import { plannedNew, plannedPath, type NewWork } from './continuation';
import { copy } from '../copy/remaining';

function Check({ done }: { done: boolean }) {
  return (
    <span className={`jlpt-check${done ? ' is-done' : ''}`} aria-hidden="true">
      {done && <IconCheck size={16} />}
    </span>
  );
}

function Task({ title, day, course, cutoff, detail, optional, children }: {
  title: string; day: Plan['words'] | NonNullable<Plan['kanji']>; course: NewWork['course']; cutoff: number;
  detail: ReactNode; optional?: boolean; children?: ReactNode;
}) {
  const { navigate, collectionVersion } = useApp();
  const { done, reds, target, remaining } = day;
  const deckId = reds?.deckId ?? (target?.newCount ? target.deckId : undefined);
  const cap = reds ? 0 : Math.min(remaining || Infinity, target?.newCount ?? 0);
  const label = reds ? copy['loop.redContinue'] : '시작';
  return (
    <li className="jlpt-task" data-course={title}>
      <div className="jlpt-line">
        <div className="jlpt-task-name">
          <Check done={done} />
          <div>
            <h3>{title}{optional && <span className="jlpt-optional">선택</span>}</h3>
            <div className="jlpt-muted">{detail}{reds && <> · {copy['loop.redPending'](reds.count)}</>}</div>
          </div>
        </div>
        {done && !optional ? <strong className="jlpt-done">완료</strong> : deckId && (
          <button className="amgi-btn amgi-btn-secondary" type="button" aria-label={title + ' ' + label}
            disabled={Date.now() >= cutoff}
            onClick={() => navigate(plannedPath({ course, deckId, cap, cutoff }, collectionVersion))}>{label}</button>
        )}
      </div>
      {children}
    </li>
  );
}

function Reviews({ reviews }: Pick<Plan, 'reviews'>) {
  const { navigate } = useApp();
  const { rows, current, due, incomplete } = reviews;
  function row(kind: ReviewKind) {
    const item = rows[kind];
    const name = reviewLabels[kind];
    if (!item || item.pending) return <div key={kind} className="jlpt-muted">{name} …</div>;
    if (item.retry) return <InlineRetry key={kind} message={`${name} 복습을 불러오지 못했어요.`} retry={item.retry} />;
    const steps: ReviewStep[] = item.steps ?? [{ ...item, label: item.target?.label ?? name }];
    return steps.map(step => {
      const target = (step.deckId ? item.target?.deckId === step.deckId && item.target.label === step.label : item.target?.label === step.label)
        ? item.target : undefined;
      const now = current === kind && !!target;
      const blocked = step.later ? 0 : step.blocked;
      const status = step.due ? step.later === step.due && !step.deckId ? '나중에' : now ? '지금' : '다음'
        : blocked ? '순서 확인' : step.later ? '나중에' : step.limited ? '한도 도달' : step.tomorrow ? '내일' : step.finished ? '완료' : '';
      if (!status) return null;
      return (
        <div className="jlpt-line jlpt-step" key={step.label + step.deckId} aria-current={now ? 'step' : undefined}>
          <span>
            <strong>{status}</strong>{kind === 'grammar' && !item.steps ? name : step.label}{step.due > 0 && ` · ${step.due.toLocaleString()}장`}
            {!item.steps && kind === 'grammar' && target?.level && ` · ${target.level}부터`}
            {!!step.later && step.deckId && ` · ${status === '나중에' ? '' : '나중에 '}${step.later.toLocaleString()}장`}
            {!!step.limited && ` · ${status === '한도 도달' ? '' : '한도 도달 '}${step.limited}장`}
            {!!step.tomorrow && step.tomorrow > (step.limited ?? 0) && ` · ${status === '내일' ? '' : '내일 '}${step.tomorrow - (step.limited ?? 0)}장`}
            {!!blocked && ` · 새 카드 뒤 ${blocked.toLocaleString()}장`}
            {(step.mixed || target?.mixed) && !!step.due && ' · 다른 복습 포함'}
          </span>
          {!!blocked && !step.due && <button type="button" className="amgi-btn amgi-btn-secondary"
            onClick={() => navigate(`#/deck-options/${step.deckId}`)}>덱 설정</button>}
          {target && <button type="button" className="amgi-btn amgi-btn-secondary" aria-label={reviewTitle(target) + ' 복습 시작'}
            onClick={() => navigate(studyPath(target.deckId, 'jlpt-review'))}>시작</button>}
        </div>
      );
    });
  }
  const optionalIncomplete = optionalKinds.some(kind => rows[kind]?.retry || rows[kind]?.pending);
  return (
    <li className="jlpt-task jlpt-reviews">
      <div className="jlpt-task-name">
        <Check done={!incomplete && !due} />
        <h3>핵심 복습{due ? ` ${due.toLocaleString()}장${incomplete ? '+' : ''}` : !incomplete && (reviews.deferred ? ' · 지금은 없음' : reviews.finished ? ' · 완료' : ' · 없음')}</h3>
      </div>
      {coreKinds.map(row)}
      {(rows.grammar?.steps?.length || rows.grammar?.target || rows.grammar?.retry) ?
        <strong className="jlpt-tier">그다음</strong> : null}
      {row('grammar')}
      <details>
        <summary>시간 날 때 (선택){!optionalIncomplete && ` ${reviews.optional.toLocaleString()}장`}</summary>
        <div className="jlpt-muted">음성과 한국어→일본어 카드는 선택이에요. 진도에는 포함되지 않아요.</div>
        {optionalKinds.map(row)}
      </details>
    </li>
  );
}

export function Today({ plan, questionRetry }: { plan: Plan; questionRetry?: ReactNode }) {
  const { navigate, collectionVersion } = useApp();
  const [customDeck, setCustomDeck] = useState<number>();
  const { daily, reviews, kanji, words, grammar, done, total, time, next } = plan;
  const course = next === '새 한자' ? kanji : next === '새 단어' ? words : next === '기본 문법' ? grammar : undefined;
  const work = plannedNew(plan, plan.cutoff);
  const checkLimit = !course?.reds && course?.limited && !course.target?.newCount;

  const practice = <Practice key="practice" plan={plan} />;
  const focus = useMemo(() => focusTypes(plan.attempts, levelsThrough(plan.goal.level))[0], [plan.attempts, plan.goal.level]);
  const priority = plan.readiness?.promote;
  function startNext() {
    if (reviews.target) navigate(studyPath(reviews.target.deckId, 'jlpt-review'));
    else if (course) {
      if (checkLimit && course.target) setCustomDeck(course.target.deckId);
      else {
        if (work && !plan.kanjiPending && !plan.kanjiError && !plan.failedCourses && Date.now() < work.cutoff) {
          navigate(plannedPath(work, collectionVersion));
        } else {
          // Keep manual study available on Today for mixed or unverified decks.
          const row = document.querySelector<HTMLElement>(`[data-course="${next}"]`);
          row?.scrollIntoView({ block: 'center' });
          row?.querySelector('button')?.focus();
        }
      }
    } else if (next === '덱 문제') navigate('#/jlpt/questions?set=daily');
    else {
      const row = document.getElementById('jlpt-practice');
      row?.scrollIntoView({ block: 'center' });
      row?.querySelector<HTMLButtonElement>('.jlpt-launch:enabled')?.focus();
    }
  }

  function newTask(title: string, quota: Plan['words']) {
    if (plan.failedCourses?.has(quota === words ? 'words' : 'grammar') && plan.retryCourses) {
      return <li className="jlpt-task"><InlineRetry message={title + ' 기록을 불러오지 못했어요.'} retry={plan.retryCourses} /></li>;
    }
    const { reason, target, limited, introduced, limit, baseline } = quota;
    const detail = reason || (target ? target.label + ' · ' : '') + `${introduced} / ${limit}개`;
    return (
      <Task title={title} day={quota} detail={detail} course={quota === words ? 'words' : 'grammar'} cutoff={plan.cutoff}>
        {!reason && limit !== baseline && (
          <div className="jlpt-adjustment">
            {limit > baseline
              ? `남은 ${time.studyDays}일 동안 나누면 오늘은 ${limit}개예요. 평소 최소량은 ${baseline}개예요.`
              : `하루 최소량은 ${baseline}개예요. 오늘은 마지막 ${limit}개만 보면 돼요.`}
          </div>
        )}
        {limited && target && (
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
        {next && (
          <button type="button" className="amgi-btn amgi-btn-blue" onClick={startNext}>
            <IconPlay size={18} />
            {reviews.label ? `${reviews.label} 시작하기` : next === '덱 문제' ? '덱 문제 시작하기'
              : next === '독해·청해' ? '독해·청해 연습하기' : checkLimit ? next + ' 한도 확인하기'
              : work?.cap === 0 ? next + ' ' + copy['loop.redContinue']
              : kanji?.target && next === '새 한자' ? `${kanji.target.label} 한자 시작하기`
              : course && 'recommended' in course && `${course.target?.label} ${next} ${course.recommended}개 시작하기`}
          </button>
        )}
      </PaceSummary>
      {(words.introduced > 0 || reviews.rows.words?.reviewed) && <Ear level={plan.goal.level} bonus />}
      <MockCard plan={plan} compact />
      <section className="amgi-card" aria-label="오늘의 학습">
        <div className="jlpt-line">
          <h2 className="jlpt-title">오늘 할 일 {done} / {total}</h2>
          <span className="jlpt-muted">
            {plan.needed !== undefined && `남은 학습 약 ${plan.needed}분 · `}하루 목표 {daily.minutes}분
          </span>
        </div>
        <div className="amgi-progress amgi-progress-sm jlpt-progress" aria-hidden="true">
          <span className="amgi-progress-fill" style={{ width: 100 * done / Math.max(1, total) + '%' }} />
        </div>
        <ul className="jlpt-tasks">
          <Reviews reviews={reviews} />
          {plan.kanjiError && (
            <li className="jlpt-task"><InlineRetry message={plan.kanjiError} retry={plan.retryKanji} /></li>
          )}
          {kanji && (
            <Task title="새 한자" day={kanji} course="kanji" cutoff={plan.cutoff}
              optional={kanji.done && (!!kanji.target || !!kanji.stats.bookRemaining)}
              detail={<>
                {kanji.target && <span>{kanji.target.label} · </span>}
                이번 분량 {kanji.studied} / {kanji.block}자
                <div>최근 7일 {kanji.week.toLocaleString()} / {kanji.weekly.toLocaleString()}자</div>
              </>}>
              {!kanji.reds && !kanji.target && (!kanji.done || kanji.stats.bookRemaining > 0) && (
                <div className="jlpt-adjustment">지금 볼 수 있는 새 한자 카드가 없어요.</div>
              )}
              {kanji.nudge && <div className="jlpt-adjustment">오늘은 한자 {kanji.block}자를 이어서 공부해 봐요.</div>}
              {kanji.history.carried > 0 && (
                <div className="jlpt-adjustment">학습일이 바뀌기 전에 이어서 공부한 {kanji.history.carried}자도 포함했어요.</div>
              )}
              {kanji.limited && kanji.target && (
                <div className={`jlpt-limit${kanji.done ? ' is-optional' : ''}`}>
                  {!kanji.done && (
                    <div>오늘 이 덱에서 새 카드를 {kanji.target.newCount}장 더 볼 수 있어요.
                      {kanji.extra > 0 && ` 남은 분량을 다 보려면 한도를 ${kanji.extra}장 늘리면 돼요.`}</div>
                  )}
                  <button className="amgi-btn amgi-btn-secondary" type="button"
                    onClick={() => setCustomDeck(kanji.target!.deckId)}>오늘 새 카드 늘리기</button>
                </div>
              )}
              <RelatedWords plan={plan} />
            </Task>
          )}
          {newTask('새 단어', words)}
          {newTask('기본 문법', grammar)}
          {priority && practice}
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
          {!priority && practice}
        </ul>
        <div className="jlpt-muted jlpt-note">
          오늘 복습에서는 새 카드 차례가 되면 멈춰요. 새 학습에서는 덱의 순서와 한도에 따라 복습도 함께 나올 수 있어요.
          {kanji && ' 한자 분량은 두 덱에서 처음 공부한 카드 수예요. 진도에서는 같은 글자를 한 번만 세요.'}
        </div>
        {customDeck !== undefined && <CustomStudySheet deckId={customDeck} reviewerMode="jlpt"
          onClose={() => setCustomDeck(undefined)} />}
      </section>
    </>
  );
}
