import { useState } from 'react';
import { EmptyState, IconChevronDown } from '../ui';
import { Status } from './PaceSummary';
import { KanjiProgress } from './KanjiView';
import { breakdown, MIN_DAYS, totals, type ProgressRow, type State } from './plan';
import type { Course } from './scope';
import type { Plan } from './usePlan';

const names = { words: '어휘', grammar: '기본 문법' };

function Row({ row }: { row: ProgressRow }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <tr className="jlpt-level">
        <th scope="row">
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
            {row.label} <IconChevronDown size={16} />
          </button>
        </th>
        <td>{row.started.toLocaleString()}</td>
        <td>{row.remaining.toLocaleString()}</td>
      </tr>
      {open && (
        <tr><td colSpan={3}>
          <dl className="jlpt-detail">
            {(Object.keys(breakdown) as State[]).map(key => (
              <div key={key} className="jlpt-line">
                <dt>{breakdown[key]}{key === 'mature' && ' (21일 이상)'}</dt>
                <dd>{row.counts[key].toLocaleString()}개</dd>
              </div>
            ))}
          </dl>
        </td></tr>
      )}
    </>
  );
}

function CourseTable({ rows, course }: { rows: ProgressRow[]; course: Course }) {
  const sum = totals(rows, course);
  return (
    <div className="amgi-card">
      <table className="jlpt-table">
        <caption className="jlpt-title">{names[course]}</caption>
        <thead><tr><th scope="col">등급</th><th scope="col">시작</th><th scope="col">남음</th></tr></thead>
        <tbody>
          {rows.filter(r => r.course === course).map(row => <Row key={row.label} row={row} />)}
        </tbody>
        <tfoot>
          <tr><th scope="row">합계</th><td>{sum.started.toLocaleString()}</td><td>{sum.remaining.toLocaleString()}</td></tr>
        </tfoot>
      </table>
    </div>
  );
}

function Pace({ plan }: { plan: Plan }) {
  const { time, pace } = plan;
  return (
    <section className="amgi-card jlpt-card">
      <div className="jlpt-line">
        <h2 className="jlpt-title">완료 예상</h2>
        <Status pace={pace} />
      </div>
      <div className="jlpt-line"><span>목표 완료일</span><strong>{time.deadline}</strong></div>
      <div className="jlpt-line"><span>현재 속도 예상 완료일</span><strong>{pace.estimate}</strong></div>
      <div className="jlpt-muted">목표 설정 후 최근 {pace.window}일 · 쉬는 날을 포함한 하루 평균</div>
      {(['words', 'grammar'] as const).map(course => {
        const { actual, required } = pace[course];
        return (
          <div className="jlpt-line" key={course}>
            <strong>{names[course]}</strong>
            <span>{required === null ? '목표일 도달' : `필요 ${required.toFixed(1)}개`} · 현재 {pace.status === '측정 중' ? '측정 중' : !actual && pace[course].remaining ? '측정 필요' : actual.toFixed(1) + '개'}</span>
          </div>
        );
      })}
      <div className="jlpt-muted jlpt-note">
        목표를 정한 뒤 {MIN_DAYS}일 동안은 '측정 중', 남은 과목에 새 학습 기록이 없으면 '측정 필요'예요. 어휘와 문법 모두 필요한 속도 이상이면 '순조로움', 더 느린 쪽이 필요 속도의 80% 이상이면 '주의', 그보다 낮거나 목표일까지 마치지 못하면 '지연'이에요.
      </div>
    </section>
  );
}

export function Progress({ plan }: { plan: Plan }) {
  const data = plan.progress;
  if (!data.rows.some(row => row.started + row.remaining)) {
    return plan.kanji || plan.kanjiError ? <KanjiProgress plan={plan} />
      : <EmptyState title="아직 공부할 내용이 없어요" body={`${plan.goal.level}까지의 어휘와 기본 문법을 찾지 못했어요.`} />;
  }
  return (
    <div className="jlpt-section">
      <div>
        <h2 className="jlpt-title">{plan.goal.level}까지의 진도</h2>
        <div className="jlpt-muted">시작은 한 번 이상 본 항목이에요. 등급을 누르면 장기 기억(복습 간격 21일 이상)과 일시중단 카드를 따로 볼 수 있어요.</div>
      </div>
      <CourseTable rows={data.rows} course="words" />
      <CourseTable rows={data.rows} course="grammar" />
      <KanjiProgress plan={plan} />
      <Pace plan={plan} />
    </div>
  );
}
