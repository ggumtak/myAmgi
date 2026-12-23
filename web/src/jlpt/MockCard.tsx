import { useState, type FormEvent } from 'react';
import { cachedRetention } from './Readiness';
import { weekly, weakest } from './readinessLogic';
import { SheetOrDialog, useToast } from '../ui';
import { copy } from '../copy/remaining';
import { firstDay, newestFirst, removedMock, result, scale, sections, validMock, type Mock } from './companion';
import { InlineRetry } from './InlineRetry';
import { DeleteSheet, RecordActions } from './Records';
import { writerId } from './questions/storage';
import { LEVELS, type Level } from './settings';
import { monthDay } from './PaceSummary';
import type { Plan } from './usePlan';

const pct = (n: number) => Math.floor(n * 10) / 10 + '%';
function Score({ mock }: { mock: Mock }) {
  const { mean, total, passed, safety } = result(mock);
  return (
    <div>
      원점수 평균 {pct(mean)}
      {total !== undefined && <div>교재 환산 {total}/180 · {passed ? '합격선 충족' : '합격선 미달'}
        {safety && ' · 안정권 목표 달성'}</div>}
    </div>
  );
}

const mockName = (m: Mock) => `${m.day} · ${m.level} · ${m.timed ? '시간 제한' : '시간 자유'} · ${m.retake ? '재응시' : '첫 응시'}`;

export function Entry({ plan, mock: old, close }: { plan: Pick<Plan, 'goal' | 'day' | 'mock'>; mock?: Mock; close: () => void }) {
  const { showToast } = useToast();
  const [level, setLevel] = useState(old?.level ?? plan.goal.level);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // One form is one exam, also when its save is repeated after a lost reply.
  const [newId] = useState(writerId);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    const mock: Mock = {
      id: old?.id ?? newId, at: old?.at ?? Date.now(), day: String(data.get('day')), level,
      timed: data.has('timed'), retake: data.has('retake'), readingOnTime: data.has('readingOnTime') || undefined,
      sections: sections(level).map((_, i) => ({
        correct: Number(data.get('correct' + i)), total: Number(data.get('total' + i)),
        score: data.get('score' + i) ? Number(data.get('score' + i)) : undefined,
      })),
    };
    if (!validMock(mock)) return setError('정답 수와 전체 문제 수를 확인해 주세요.');
    setBusy(true);
    try {
      await plan.mock!.save({ mock });
      if (old) showToast(copy['record.edited'], 'success');
      close();
    } catch { setError('저장하지 못했어요. 다시 시도해 주세요.'); }
    finally { setBusy(false); }
  }
  return (
    <SheetOrDialog open title={old ? copy['mock.editTitle'] : '모의고사 기록'} onClose={close} dismissible={!busy}
      footer={<button className="amgi-btn amgi-btn-primary" form="jlpt-mock" disabled={busy} type="submit">기록 저장</button>}>
      <form className="jlpt-section jlpt-form jlpt-companion" id="jlpt-mock" onSubmit={save}>
        <div className="jlpt-fields">
          <label>급수<select className="amgi-select" value={level} onChange={e => setLevel(e.target.value as Level)}>
            {LEVELS.map(l => <option key={l}>{l}</option>)}
          </select></label>
          <label>응시일<input className="amgi-input" type="date" name="day" required min={firstDay}
            max={old && old.day > plan.day ? old.day : plan.day} defaultValue={old?.day ?? plan.day} /></label>
        </div>
        <div className="jlpt-line">
          <label><input type="checkbox" name="timed" defaultChecked={old?.timed ?? true} /> 시간 제한</label>
          <label><input type="checkbox" name="retake" defaultChecked={old?.retake} /> 다시 푼 시험</label>
        </div>
        <label><input type="checkbox" name="readingOnTime" defaultChecked={old?.readingOnTime} /> 독해를 시간 안에 끝냈어요</label>
        <div className="jlpt-muted">교재에 환산 점수가 있으면 적어 주세요. 모든 영역을 채워야 합격선 충족 여부를 알 수 있어요.</div>
        {sections(level).map((label, i) => {
          // Another level has other sections, so its numbers start empty.
          const past = old?.level === level ? old.sections[i] : undefined;
          return <div key={level + i}>
            <strong>{label}</strong>
            <div className="jlpt-fields jlpt-numbers">
              <label>정답<input className="amgi-input" type="number" inputMode="numeric" required min="0" max="999" name={'correct' + i} defaultValue={past?.correct} /></label>
              <label>전체<input className="amgi-input" type="number" inputMode="numeric" required min="1" max="999" name={'total' + i} defaultValue={past?.total} /></label>
              <label>환산 / {60 * scale(level, i)}<input className="amgi-input" type="number" inputMode="numeric" min="0"
                max={60 * scale(level, i)} name={'score' + i} defaultValue={past?.score} /></label>
            </div>
          </div>;
        })}
        {error && <div role="status">{error}</div>}
      </form>
    </SheetOrDialog>
  );
}

export function MockCard({ plan, compact = false }: { plan: Plan; compact?: boolean }) {
  const [editing, setEditing] = useState<{ mock?: Mock }>();
  const [removing, setRemoving] = useState<Mock>();
  const [count, setCount] = useState(10);
  const { mock, readiness: r, goal } = plan;
  const focus = weekly(plan, cachedRetention(plan));
  if (!r || !mock) return null;
  const { latest, last, previous, review } = r;
  const names = sections(goal.level);
  const weak = last && names[last.weakest];
  const before = previous && result(previous);
  return (
    <section className={compact ? 'jlpt-mock-brief' : 'amgi-card jlpt-card'}>
      <div className="jlpt-line">
        <strong className={compact ? '' : 'jlpt-title'}>{copy['mock.title']} · {goal.level}</strong>
        {last ? <span>원점수 평균 {pct(last.mean)} · {weak} {last.weak ? '보완' : '최저'}</span> : <span>{copy['mock.none']}</span>}
      </div>
      {compact && !plan.reviews.incomplete && (
        <div className="jlpt-muted">
          {focus === 'mock' && '이번 주엔 새 모의고사 한 회를 시간 재고 풀어 봐요.'}
          {focus === 'section' && copy['advice.today'](weakest(plan)!)}
        </div>
      )}
      {!compact && (
        <>
          <div className="jlpt-muted">시간을 재고 처음 푼 시험만 반영해요. 원점수는 영역별 정답률의 평균이에요.</div>
          {latest && last && (
            <div className="jlpt-section">
              <strong>{latest.day} · 가장 최근 시험</strong>
              {names.map((name, i) => (
                <div key={name} className="jlpt-line">
                  <span>{name}</span>
                  <strong>{before && pct(before.rates[i]) + ' → '}{pct(last.rates[i])}</strong>
                </div>
              ))}
              <Score mock={latest} />
            </div>
          )}
          <strong>{copy['mock.checks']}</strong>
          {r.checks.map(c => (
            <div key={c.due} className="jlpt-line">
              <span>{copy['mock.check'](monthDay(c.due), c.target, c.percent)}{c.triple && <small className="jlpt-muted"> · {copy['mock.checkTriple']}</small>}</span>
              {r.checks.length === 4 && c === r.checks[0] && <small>첫 모의고사 뒤에 공부 계획을 다시 살펴봐요.</small>}
              <strong>{c.met ? '달성' : c.unknown ? '독해 시간 미기록' : c.missed ? '기한 내 미달성' : '예정'}</strong>
            </div>
          ))}
          <div className="jlpt-muted">안정권 목표 · 환산 130점 이상, 영역별 40점 이상{names.length === 2 && ' (언어지식·독해 80점 이상)'}</div>
        </>
      )}
      {(!compact || review || focus === 'mock') && <button className="amgi-btn amgi-btn-blue" type="button" onClick={() => setEditing({})}>모의고사 기록하기</button>}
      {mock.unsynced && <InlineRetry message="이 기기에 저장했어요. 동기화를 다시 시도해 주세요." retry={mock.retry} />}
      {!compact && [...mock.mocks].sort(newestFirst).slice(0, count).map((m, i) => (
        <div key={m.id} className="jlpt-mock-row">
          <details open={i === 0}>
            <summary>{mockName(m)}</summary>
            <Score mock={m} />
            {m.readingOnTime && <div className="jlpt-muted">독해 시간 준수</div>}
            {m.sections.map((s, j) => <div className="jlpt-line jlpt-muted" key={j}>
              <span>{sections(m.level)[j]}</span>
              <span>{s.correct}/{s.total} · {pct(s.correct * 100 / s.total)}
                {s.score !== undefined && ` · 환산 ${s.score}/${60 * scale(m.level, j)}`}</span>
            </div>)}
          </details>
          <RecordActions name={mockName(m)} edit={() => setEditing({ mock: m })} remove={() => setRemoving(m)} />
        </div>
      ))}
      {!compact && mock.mocks.length > count && <button type="button" className="amgi-btn amgi-btn-secondary"
        onClick={() => setCount(count + 10)}>{copy['record.more']}</button>}
      {editing && <Entry plan={plan} mock={editing.mock} close={() => setEditing(undefined)} />}
      {removing && <DeleteSheet title={copy['mock.deleteTitle']} name={mockName(removing)} body={copy['mock.deleteBody']}
        remove={() => mock.save({ mock: removedMock(removing) })} close={() => setRemoving(undefined)} />}
    </section>
  );
}
