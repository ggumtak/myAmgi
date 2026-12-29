import type { ReactNode } from 'react';
import { copy } from '../copy/remaining';
import { effort, MIN_DAYS, paceStatus, studyTime } from './plan';
import type { Course } from './studyPlan';
import type { Plan } from './usePlan';

export function monthDay(date: string) {
  return new Date(date + 'T00:00').toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
}

function guidance(plan: Plan) {
  const { time, pace } = plan;
  if (time.pause) return time.pause;
  // The amounts stand right above and the label says how long the measuring takes.
  if (pace.status === paceStatus.warming) return null;
  const required = `하루 단어 약 ${Math.ceil(pace.words.required ?? 0)}개, 문법 약 ${Math.ceil(pace.grammar.required ?? 0)}개가 필요해요.`;
  if (pace.status === '측정 필요') return `${required}`;
  if (pace.status === '순조로움') return `목표에 맞게 잘 가고 있어요.`;
  const subject = !pace.grammar.gap ? '단어 ' : !pace.words.gap ? '문법 ' : '총 ';
  const gap = `지금 속도면 ${monthDay(time.deadline)} 복습 시작일에 ${subject}${pace.gap.toLocaleString()}개가 남을 수 있어요.`;
  return `${gap} ${required}`;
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

function Budget({ plan, warning }: { plan: Plan; warning: ReturnType<typeof studyTime>['warning'] }) {
  const { daily, time } = plan;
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

/** The stored status names stay as they are. On screen the two early ones say what they wait for. */
export function paceLabel({ status, window }: Plan['pace']) {
  return status === paceStatus.warming ? copy['jlpt.pace.left'](MIN_DAYS + 1 - window)
    : status === paceStatus.unknown ? copy['jlpt.pace.none'] : status;
}

export function Status({ pace }: Pick<Plan, 'pace'>) {
  return <strong className="jlpt-status" data-pace={pace.status}>{paceLabel(pace)}</strong>;
}

export function PaceSummary({ plan, amounts, children }: {
  plan: Plan; amounts: Record<Course, number>; children: ReactNode;
}) {
  const { goal, reviews, pace } = plan;
  const advice = guidance(plan);
  // What the session gives, so the start button keeps the promise made above it.
  const { kanji, words, grammar } = amounts;
  const { needed, warning } = studyTime(plan, amounts, plan.daily.minutes);
  const { started, remaining } = pace.words;
  const showKanji = plan.kanji;
  const due = reviews.total;
  const count = started + remaining;
  const percent = count ? started * 100 / count : 0;
  // Three digits and their unit need smaller type to stay on one line at a large text size.
  const long = Math.max(due, kanji, words, grammar) >= 100;
  return (
    <section className="amgi-card jlpt-summary tabular jlpt-today" aria-label="오늘의 학습 계획" data-pace={plan.portion ? undefined : pace.status}>
      <div className="jlpt-line jlpt-summary-top">
        <h2 className="jlpt-title">{copy['jlpt.today.start']}</h2>
        {/* The app itself lets new cards rest, so it does not call the pace late meanwhile. */}
        {!plan.portion && <Status pace={pace} />}
      </div>
      <div className="jlpt-muted">{needed !== undefined && `남은 학습 약 ${needed}분 · `}하루 목표 {plan.daily.minutes}분</div>
      <div className="jlpt-work">
        <dl className={'jlpt-amounts' + (showKanji ? ' has-kanji' : '') + (long ? ' is-long' : '')}>
          <div><dt>복습</dt><dd>{reviews.incomplete && !due ? '…'
            : <>{due.toLocaleString()}<span>장{reviews.incomplete && '+'}</span></>}</dd></div>
          {showKanji && (
            <div><dt>새 한자</dt>
              {showKanji.done && showKanji.target ? <dd className="jlpt-optional">선택</dd>
                : <dd>{kanji.toLocaleString()}<span>자</span></dd>}
            </div>
          )}
          <div><dt>새 단어</dt><dd>{words.toLocaleString()}<span>개</span></dd></div>
          <div><dt>문법</dt><dd>{grammar.toLocaleString()}<span>개</span></dd></div>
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
      {plan.portion ? <div className="jlpt-guidance">{copy[plan.lifted ? 'jlpt.portion.lifted' : 'jlpt.portion.active']}</div>
        : advice && <div className="jlpt-guidance">{advice}</div>}
      <div className="jlpt-next">
        <StoppingPoint stop={plan.portion || pace.status === '지연' ? undefined : plan.stop} />
        {children}
      </div>
      {!plan.lifted && <Budget plan={plan} warning={warning} />}
    </section>
  );
}
