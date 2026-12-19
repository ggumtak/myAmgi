import type { Plan } from '../usePlan';
import { minSample, recentAccuracy } from './logic';
import { typeLabels } from './types';

export function QuestionAccuracy({ plan }: { plan: Plan }) {
  const rows = recentAccuracy(plan.attempts, plan.goal.level, plan.day);
  return (
    <section className="amgi-card jlpt-card jlpt-q-accuracy">
      <h2 className="jlpt-title">{plan.goal.level} 어휘 문제 정답률</h2>
      <div className="jlpt-muted">최근 14일 · 다시 풀기 포함 · 유형별 {minSample}문제부터 표시해요.</div>
      {rows.map(row => (
        <div className="jlpt-line" key={row.type}>
          <span>{typeLabels[row.type]}</span>
          <span>{row.count}문제 · <strong>{row.count < minSample ? '기록 부족' : row.percent + '%'}</strong></span>
        </div>
      ))}
    </section>
  );
}
