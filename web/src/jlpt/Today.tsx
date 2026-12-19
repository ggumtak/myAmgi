import { useState, type FormEvent, type ReactNode } from 'react';
import { CustomStudySheet } from '../components/decks/CustomStudySheet';
import { studyPath } from '../components/study/studyPath';
import { useApp } from '../context/AppContext';
import { IconCheck, IconPlay } from '../ui';
import { PaceSummary } from './PaceSummary';
import { RelatedWords } from './KanjiView';
import { InlineRetry } from './InlineRetry';
import { coreKinds, optionalKinds, reviewLabels, reviewTitle, type ReviewKind } from './plan';
import { clock } from './questions/logic';
import { bookPatch } from './settings';
import type { Plan } from './usePlan';

function Check({ done }: { done: boolean }) {
  return (
    <span className={`jlpt-check${done ? ' is-done' : ''}`} aria-hidden="true">
      {done && <IconCheck size={16} />}
    </span>
  );
}

function Task({ title, done, detail, deckId, optional, children }: {
  title: string; done: boolean; detail: ReactNode; optional?: boolean; deckId?: number; children?: ReactNode;
}) {
  const { navigate } = useApp();
  return (
    <li className="jlpt-task">
      <div className="jlpt-line">
        <div className="jlpt-task-name">
          <Check done={done} />
          <div>
            <h3>{title}{optional && <span className="jlpt-optional">선택</span>}</h3>
            <div className="jlpt-muted">{detail}</div>
          </div>
        </div>
        {done && !optional ? <strong className="jlpt-done">완료</strong> : deckId && (
          <button className="amgi-btn amgi-btn-secondary" type="button" aria-label={title + ' 시작'}
            onClick={() => navigate(studyPath(deckId, 'jlpt'))}>시작</button>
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
    const steps = kind === 'words' && item.steps ? item.steps : [{ ...item, label: item.target?.label ?? name }];
    return steps.map(step => {
      const target = item.target?.label === step.label ? item.target : undefined;
      const now = current === kind && !!target;
      const label = kind === 'grammar' ? name : step.label;
      const status = !step.due ? '완료' : step.later === step.due ? '나중에' : now ? '지금'
        : coreKinds.includes(kind) ? '다음' : '';
      return (
        <div className="jlpt-line jlpt-step" key={step.label} aria-current={now ? 'step' : undefined}>
          <span>
            {status && <strong>{status}</strong>}{label}{step.due > 0 && ` · ${step.due.toLocaleString()}장`}
            {kind === 'grammar' && target?.level && ` · ${target.level}부터`}
            {!!step.later && step.later < step.due && ` (나중에 ${step.later.toLocaleString()}장)`}
            {target?.mixed && ' · 다른 복습 포함'}
          </span>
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
        <h3>핵심 복습{due ? ` ${due.toLocaleString()}장${incomplete ? '+' : ''}` : !incomplete && ' · 완료'}</h3>
      </div>
      {coreKinds.map(row)}
      <strong className="jlpt-tier">그다음</strong>
      {row('grammar')}
      <details>
        <summary>시간 날 때 · 선택{!optionalIncomplete && ` ${reviews.optional.toLocaleString()}장`}</summary>
        {optionalKinds.map(row)}
      </details>
    </li>
  );
}

function BookCheck({ day, minutes }: { day: string; minutes: number }) {
  const { prefs, setPrefs } = useApp();
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const value = minutes ? 0 : Number(new FormData(event.currentTarget).get('minutes'));
    setBusy(true);
    await setPrefs(bookPatch(prefs, day, value));
    setBusy(false);
  }
  return (
    <Task title="독해·청해" done={minutes > 0} detail={minutes ? `교재 학습 ${minutes}분 · 이 기기` : '교재로 공부한 시간을 이 기기에 기록해요'}>
      <form className="jlpt-line jlpt-book" onSubmit={save}>
        {!minutes && (
          <label>
            <input className="amgi-input" type="number" id="jlpt-book-minutes" name="minutes" inputMode="numeric"
              aria-label="독해·청해 공부 시간 (분)" min="1" max="1440" required />
            분
          </label>
        )}
        <button type="submit" className="amgi-btn amgi-btn-secondary" disabled={busy}>
          {minutes ? '완료 취소' : '완료 표시'}
        </button>
      </form>
    </Task>
  );
}

export function Today({ plan, questionRetry }: { plan: Plan; questionRetry?: ReactNode }) {
  const { navigate } = useApp();
  const [customDeck, setCustomDeck] = useState<number>();
  const { day, daily, minutes, reviews, kanji, words, grammar, done, total, time, next } = plan;
  const course = next === '새 한자' ? kanji : next === '새 단어' ? words : next === '기본 문법' ? grammar : undefined;
  const checkLimit = course?.limited && !course.target?.newCount;

  function startNext() {
    if (reviews.target) navigate(studyPath(reviews.target.deckId, 'jlpt-review'));
    else if (course?.target) {
      if (checkLimit) setCustomDeck(course.target.deckId);
      else navigate(studyPath(course.target.deckId, 'jlpt'));
    } else if (next === '덱 문제') navigate('#/jlpt/questions');
    else document.getElementById('jlpt-book-minutes')?.focus();
  }

  function newTask(title: string, quota: Plan['words']) {
    const { reason, target, limited, introduced, limit, baseline } = quota;
    const detail = reason || (target ? target.label + ' · ' : '') + `${introduced} / ${limit}개`;
    return (
      <Task title={title} done={quota.done} detail={detail}
        deckId={limited && !target?.newCount ? undefined : target?.deckId}>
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
              : next === '독해·청해' ? '독해·청해 시간 기록하기' : checkLimit ? next + ' 한도 확인하기'
              : kanji?.target && next === '새 한자' ? `${kanji.target.label} 한자 시작하기`
              : course && 'recommended' in course && `${course.target?.label} ${next} ${course.recommended}개 시작하기`}
          </button>
        )}
      </PaceSummary>
      <section className="amgi-card" aria-label="오늘의 학습">
        <div className="jlpt-line">
          <h2 className="jlpt-title">오늘 할 일 {done} / {total}</h2>
          <span className="jlpt-muted">
            {plan.needed !== undefined && `남은 학습 약 ${plan.needed}분 · `}하루 목표 {daily.minutes}분
          </span>
        </div>
        <div className="amgi-progress amgi-progress-sm jlpt-progress" aria-hidden="true">
          <span className="amgi-progress-fill" style={{ width: 100 * done / total + '%' }} />
        </div>
        <ul className="jlpt-tasks">
          <Reviews reviews={reviews} />
          {plan.kanjiError && (
            <li className="jlpt-task"><InlineRetry message={plan.kanjiError} retry={plan.retryKanji} /></li>
          )}
          {kanji && (
            <Task title="새 한자" done={kanji.done} optional={kanji.done && (!!kanji.target || !!kanji.stats.bookRemaining)}
              detail={<>
                {kanji.target && <span>{kanji.target.label} · </span>}
                이번 분량 {kanji.studied} / {kanji.block}자
                <div>최근 7일 {kanji.week.toLocaleString()} / {kanji.weekly.toLocaleString()}자</div>
              </>}
              deckId={kanji.target?.newCount ? kanji.target.deckId : undefined}>
              {!kanji.target && (!kanji.done || kanji.stats.bookRemaining > 0) && (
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
          {questionRetry && <li className="jlpt-task">{questionRetry}</li>}
          {plan.slot && (
            <li className="jlpt-task jlpt-line">
              <div className="jlpt-task-name">
                <Check done={plan.slot.done} />
                <div>
                  <h3>덱 문제 15분{plan.slot.done && ' · 완료'}</h3>
                  <div className="jlpt-muted">
                    {plan.slot.count ? `${clock(plan.slot.ms)} / 15:00 · ${plan.slot.count}문제 · 정답률 ${plan.slot.percent}%`
                      : '0문제 · 어휘 연습 또는 실전'}
                  </div>
                </div>
              </div>
              {plan.slot.available ? (
                <button type="button" className="amgi-btn amgi-btn-secondary" aria-label="덱 문제 시작"
                  onClick={() => navigate('#/jlpt/questions')}>{plan.slot.done ? '더 풀기' : '시작'}</button>
              ) : <span className="jlpt-muted">남은 문제가 없어요.</span>}
            </li>
          )}
          <BookCheck day={day} minutes={minutes} key={day} />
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
