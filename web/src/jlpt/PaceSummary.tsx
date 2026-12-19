import type { ReactNode } from 'react';
import { effort, MIN_DAYS } from './plan';
import type { Plan } from './usePlan';

function monthDay(date: string) {
  return new Date(date + 'T00:00').toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
}

function guidance(plan: Plan) {
  const { goal, time, reviews, kanji, words, grammar, pace, next } = plan;
  const work = [
    kanji?.remaining ? `한자 ${kanji.remaining.toLocaleString()}자` : null,
    words.target && `단어 ${words.remaining.toLocaleString()}개`,
    grammar.target && `문법 ${grammar.remaining.toLocaleString()}개`,
  ].filter(Boolean).join(', ');
  const action = reviews.due ? `복습 ${reviews.due.toLocaleString()}장부터 시작해요.`
    : work ? `오늘은 ${work}를 시작해요.`
    : next === '덱 문제' ? '덱 문제를 15분 동안 풀어 봐요.'
    : next ? '교재로 공부한 시간을 기록해요.' : '오늘 할 일을 마쳤어요.';
  if (time.pause) return `${time.pause}. ${action}`;
  if (pace.status === '측정 필요') return `${MIN_DAYS}일간 공부하면 속도를 알려 드려요. ${action}`;
  if (pace.status === '순조로움') return `목표에 맞게 잘 가고 있어요. ${action}`;
  const subject = !pace.grammar.gap ? '단어 ' : !pace.words.gap ? '문법 ' : '총 ';
  const gap = `지금 속도면 ${monthDay(goal.examDate)}에 ${subject}${pace.gap.toLocaleString()}개가 남아요.`;
  return `${gap} ${reviews.due && work ? `오늘은 복습 후 ${work}를 시작해요.` : action}`;
}

function Budget({ plan }: { plan: Plan }) {
  const { warning, daily, goal } = plan;
  if (!warning) return null;
  if (plan.kanji) return (
    <div className="jlpt-budget">
      <strong>남은 학습은 약 {warning.needed}분으로 하루 목표 {daily.minutes}분을 넘어요.</strong>
      <div>독해·청해 시간은 별도로 정해 주세요.</div>
      <small>복습 {effort.reviewSeconds}초, 한자 {effort.kanjiMinutes}분, 단어 {effort.wordMinutes}분, 문법 {effort.grammarMinutes}분씩
        {plan.slot?.available && !plan.slot.done ? '에 남은 덱 문제 시간을 더했어요.' : '으로 추정해요.'}</small>
    </div>
  );
  return (
    <div className="jlpt-budget">
      <strong>남은 분량은 약 {warning.needed.toLocaleString()}분으로 하루 목표 {daily.minutes}분을 넘어요.</strong>
      <div>하루 {daily.minutes}분씩 공부하면 {monthDay(goal.examDate)}에 {warning.gap
        ? `약 ${warning.gap.toLocaleString()}개가 남을 수 있어요.` : '남는 분량은 없을 것으로 보여요.'}</div>
      <small>매일 같은 복습량에 복습 {effort.reviewSeconds}초,
        단어 {effort.wordMinutes}분, 문법 {effort.grammarMinutes}분씩으로 추정해요.</small>
    </div>
  );
}

export function Status({ pace }: Pick<Plan, 'pace'>) {
  return <strong className="jlpt-status" data-pace={pace.status}>{pace.status}</strong>;
}

export function PaceSummary({ plan, home = false, children }: {
  plan: Plan; home?: boolean; children: ReactNode;
}) {
  const { goal, time, reviews, words, grammar, pace, next, done, total } = plan;
  const { started, remaining } = pace.words;
  const count = started + remaining;
  const percent = count ? started * 100 / count : 0;
  return (
    <section className={`amgi-card jlpt-summary tabular ${home ? 'jlpt-home' : 'jlpt-today'}`}
      aria-label={home ? '오늘의 JLPT' : '오늘의 학습 계획'} data-pace={pace.status}>
      <div className="jlpt-line jlpt-summary-top">
        {home ? (
          <div className="jlpt-line jlpt-summary-goal">
            <h2 className="jlpt-title">JLPT {goal.level}</h2>
            <strong>{time.dDay}</strong>
            <time dateTime={goal.examDate} className="jlpt-muted">
              {goal.examDate.slice(0, 4)}년 {monthDay(goal.examDate)}
            </time>
          </div>
        ) : <h2 className="jlpt-title">오늘 남은 양</h2>}
        <Status pace={pace} />
      </div>
      {!home && <div className="jlpt-guidance">{guidance(plan)}</div>}
      <div className="jlpt-work">
        {home && (
          <div className="jlpt-line">
            <strong>오늘 남은 양</strong>
            <span className="jlpt-muted">오늘 할 일 {done} / {total}</span>
          </div>
        )}
        <dl className={plan.kanji ? 'jlpt-amounts has-kanji' : 'jlpt-amounts'}>
          <div><dt>복습</dt><dd>{reviews.due.toLocaleString()}<span>장</span></dd></div>
          <div><dt>새 단어</dt><dd>{words.remaining.toLocaleString()}<span>개</span></dd></div>
          <div><dt>문법</dt><dd>{grammar.remaining.toLocaleString()}<span>개</span></dd></div>
          {plan.kanji && (
            <div><dt>한자</dt>
              {plan.kanji.done && plan.kanji.target ? <dd className="jlpt-optional">선택</dd>
                : <dd>{plan.kanji.remaining.toLocaleString()}<span>자</span></dd>}
            </div>
          )}
        </dl>
      </div>
      {count > 0 && (
        <div className="jlpt-vocab">
          <div className="jlpt-line">
            <strong>{goal.level}까지 어휘 시작</strong>
            <span>{started.toLocaleString()} / {count.toLocaleString()}개 · {Math.floor(percent)}%</span>
          </div>
          <div className="amgi-progress amgi-progress-sm" role="progressbar" aria-label={goal.level + '까지 어휘 시작'}
            aria-valuemin={0} aria-valuenow={started} aria-valuemax={count}>
            <div className="amgi-progress-fill" style={{ width: percent + '%' }} />
          </div>
        </div>
      )}
      <div className="jlpt-next">
        {home && <span className="jlpt-muted">{next ? `다음 · ${next}` : '오늘 할 일을 마쳤어요'}</span>}
        {children}
      </div>
      {!home && <Budget plan={plan} />}
    </section>
  );
}
