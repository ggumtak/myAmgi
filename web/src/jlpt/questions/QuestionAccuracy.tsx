import type { Plan } from '../usePlan';
import { levelsThrough } from '../scope';
import { accuracy, ordered, practicePlan } from './selection';
import { typeLabels } from './types';
import { copy } from '../../copy/remaining';

export function RetryEntry({ plan, start }: { plan: Plan; start: () => void }) {
  const pool = plan.questions!;
  const types = new Set(ordered(pool.blocks.filter(b => !b.ids.some(id => pool.excluded.has(id))),
    plan.attempts, 'replay', plan.day).map(b => typeLabels[b.type]));
  if (!types.size) return null;
  return (
    <section className="amgi-card jlpt-card">
      <div className="jlpt-muted">{[...types].join(' · ')}</div>
      <button className="amgi-btn amgi-btn-secondary" type="button" onClick={start}>틀린 문제 다시 풀기</button>
    </section>
  );
}

export function QuestionAccuracy({ plan }: { plan: Plan }) {
  const all = accuracy(plan.attempts, levelsThrough(plan.goal.level));
  const rows = all.filter(row => row.count >= practicePlan.min);
  const few = all.filter(row => row.count < practicePlan.min);
  return (
    <section className="amgi-card jlpt-card jlpt-q-accuracy">
      <h2 className="jlpt-title">{plan.goal.level}까지 유형별 연습</h2>
      <div className="jlpt-muted">유형마다 최근 {practicePlan.window}문제 기준이에요. 같은 날 같은 문제는 첫 답만 반영해요.</div>
      {rows.map(row => (
        <div className="jlpt-line" key={row.type}>
          <span>{typeLabels[row.type]}</span>
          <span><small className="jlpt-muted">{row.percent}% · </small>{row.weak ? '연습 중' : '안정'}</span>
        </div>
      ))}
      {few.length > 0 && <div>
        <strong>{copy['questions.few'](few.length)}</strong>
        <div className="jlpt-muted">{few.map(row => typeLabels[row.type]).join(' · ')}</div>
        <div className="jlpt-muted">{copy['questions.fewHelp'](practicePlan.min)}</div>
      </div>}
    </section>
  );
}
