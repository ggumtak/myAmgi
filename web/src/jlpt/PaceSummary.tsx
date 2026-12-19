import type { ReactNode } from 'react';
import { coreKinds, effort, MIN_DAYS } from './plan';
import type { Plan } from './usePlan';

function monthDay(date: string) {
  return new Date(date + 'T00:00').toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
}

function guidance(plan: Plan) {
  const { time, reviews, kanji, words, grammar, pace, next } = plan;
  const work = [
    kanji?.remaining ? `한자 ${kanji.remaining.toLocaleString()}자` : null,
    words.target && `단어 ${words.remaining.toLocaleString()}개`,
    grammar.target && `문법 ${grammar.remaining.toLocaleString()}개`,
  ].filter(Boolean).join(', ');
  const action = reviews.target ? `먼저 ${reviews.target.label} ${reviews.target.due ?? reviews.rows[reviews.current!]?.due ?? 0}장을 복습해요.`
    : reviews.current && coreKinds.includes(reviews.current) ? '어휘와 한자부터 복습해요.'
    : reviews.current === 'grammar' ? '이제 기본 문법 차례예요.'
    : work ? `오늘은 ${work}를 공부해 봐요.`
    : next === '덱 문제' ? '덱 문제를 15분 동안 풀어 봐요.'
    : next === '독해·청해' ? '교재로 공부한 시간을 기록해요.'
    : plan.done === plan.total && !reviews.incomplete ? '오늘 할 일을 다 마쳤어요.' : '';
  if (time.pause) return `${time.pause}. ${action}`;
  const required = `하루 단어 약 ${Math.ceil(pace.words.required ?? 0)}개, 문법 약 ${Math.ceil(pace.grammar.required ?? 0)}개가 필요해요.`;
  if (pace.status === '측정 중') return `목표 설정 후 ${MIN_DAYS}일 동안 속도를 측정해요. ${required} ${action}`;
  if (pace.status === '측정 필요') return `${required} ${action}`;
  if (pace.status === '순조로움') return `목표에 맞게 잘 가고 있어요. ${action}`;
  const subject = !pace.grammar.gap ? '단어 ' : !pace.words.gap ? '문법 ' : '총 ';
  const gap = `지금 속도면 ${monthDay(time.deadline)} 복습 시작일에 ${subject}${pace.gap.toLocaleString()}개가 남을 수 있어요.`;
  return `${gap} ${required} ${action}`;
}

function StoppingPoint({ stop }: Pick<Plan, 'stop'>) {
  if (!stop) return null;
  return (
    <div className="jlpt-stop">
      {stop.limit ? <>
        <strong>{stop.finished >= stop.limit ? `오늘 핵심 복습 ${stop.finished.toLocaleString()}장 봤으니 여기까지 해도 충분해요.`
          : `오늘은 핵심 복습 ${stop.limit.toLocaleString()}장까지`}</strong>
        <div>하루 {stop.limit.toLocaleString()}장씩 보면 남은 복습은 약 {stop.days}일이면 정리돼요.</div>
      </> : <strong>오늘 분량이 많아요. 핵심 복습부터 시작해요.</strong>}
      <div>남은 카드는 Anki에 그대로 있어요.</div>
    </div>
  );
}

function Budget({ plan }: { plan: Plan }) {
  const { warning, daily, time } = plan;
  if (!warning) return null;
  if (plan.kanji || plan.slot?.available) return (
    <div className="jlpt-budget">
      <strong>남은 공부가 약 {warning.needed}분이라 하루 목표 {daily.minutes}분을 넘어요.</strong>
      <div>독해·청해 시간은 따로 잡아 주세요.</div>
      <small>복습 {effort.reviewSeconds}초, 한자 {effort.kanjiMinutes}분, 단어 {effort.wordMinutes}분, 문법 {effort.grammarMinutes}분씩 잡은 시간
        {plan.slot?.available && !plan.slot.done ? '에 남은 덱 문제 시간을 더했어요.' : '이에요.'}</small>
    </div>
  );
  return (
    <div className="jlpt-budget">
      <strong>남은 분량이 약 {warning.needed.toLocaleString()}분이라 하루 목표 {daily.minutes}분을 넘어요.</strong>
      <div>하루 {daily.minutes}분씩 공부하면 {monthDay(time.deadline)}에 {warning.gap
        ? `약 ${warning.gap.toLocaleString()}개가 남을 수 있어요.` : '남는 분량이 없을 것 같아요.'}</div>
      <small>매일 복습량이 같다고 보고, 복습 {effort.reviewSeconds}초, 단어 {effort.wordMinutes}분, 문법 {effort.grammarMinutes}분씩 잡아 계산했어요.</small>
    </div>
  );
}

export function Status({ pace }: Pick<Plan, 'pace'>) {
  return <strong className="jlpt-status" data-pace={pace.status}>{pace.status}</strong>;
}

export function PaceSummary({ plan, children }: {
  plan: Plan; children: ReactNode;
}) {
  const { goal, reviews, words, grammar, pace } = plan;
  const { started, remaining } = pace.words;
  const showKanji = plan.kanji;
  const count = started + remaining;
  const percent = count ? started * 100 / count : 0;
  return (
    <section className="amgi-card jlpt-summary tabular jlpt-today" aria-label="오늘의 학습 계획" data-pace={pace.status}>
      <div className="jlpt-line jlpt-summary-top">
        <h2 className="jlpt-title">오늘 남은 양</h2>
        <Status pace={pace} />
      </div>
      <div className="jlpt-guidance">{guidance(plan)}</div>
      <div className="jlpt-work">
        <dl className={showKanji ? 'jlpt-amounts has-kanji' : 'jlpt-amounts'}>
          <div><dt>핵심 복습</dt><dd>{reviews.incomplete && !reviews.due ? '…'
            : <>{reviews.due.toLocaleString()}<span>장{reviews.incomplete && '+'}</span></>}</dd></div>
          <div><dt>새 단어</dt><dd>{words.remaining.toLocaleString()}<span>개</span></dd></div>
          <div><dt>문법</dt><dd>{grammar.remaining.toLocaleString()}<span>개</span></dd></div>
          {showKanji && (
            <div><dt>한자</dt>
              {showKanji.done && showKanji.target ? <dd className="jlpt-optional">선택</dd>
                : <dd>{showKanji.remaining.toLocaleString()}<span>자</span></dd>}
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
        <StoppingPoint stop={pace.status === '지연' ? undefined : plan.stop} />
        {children}
      </div>
      <Budget plan={plan} />
    </section>
  );
}
