import { useEffect, useRef, useState } from 'react';
import { exams } from '../Exam';
import { levelsThrough } from '../scope';
import type { Level } from '../settings';
import { buildSet, type QuestionData } from './catalog';
import type { Question } from './parser';
import { questionTypes, typeLabels, type Attempt, type Mode, type QuestionType } from './types';

export interface QuestionSet {
  items: Question[];
  mode: Mode;
  seconds: number;
  excluded: number;
  requested: number;
}

// Only section lengths are official. Show the assumed practice budget explicitly.
function pacing(level: Level) {
  const [minutes] = exams[level].minutes;
  const combined = exams[level].minutes.length === 2;
  const budget = combined ? Math.floor(minutes / 5) : minutes;
  const count = level === 'N3' ? 35 : level === 'N5' ? 20 : 25;
  const block = combined ? `언어지식·독해 ${minutes}분 중 어휘에 ${budget}분` : `문자·어휘 ${minutes}분`;
  return { seconds: Math.round(budget * 60 / count), block, count };
}

export function QuestionSetup({ target, attempts, data, start }: {
  target: Level; attempts: Attempt[]; data: QuestionData; start: (set: QuestionSet) => void;
}) {
  const [mode, setMode] = useState<Mode>('practice');
  const [level, setLevel] = useState<Level | 'all'>(target);
  const [type, setType] = useState<QuestionType | 'mixed'>('mixed');
  const [count, setCount] = useState(10);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const operation = useRef<AbortController | null>(null);
  const levels = levelsThrough(target);
  const basis = level === 'all' ? target : level;
  const pace = pacing(basis);
  useEffect(() => () => operation.current?.abort(), []);

  async function begin() {
    if (busy) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setMessage('');
    try {
      const { selected, excluded } = await buildSet(data, level === 'all' ? levels : [level], type, count,
        attempts, controller.signal);
      if (controller.signal.aborted) return;
      if (!selected.length) {
        setMessage('이 조건에서 새로 풀거나 다시 볼 오답이 없어요. 등급이나 유형을 바꿔 보세요.'
          + (excluded ? ' 제외된 문제 ' + excluded + '개' : ''));
      } else start({ items: selected, mode, excluded, requested: count, seconds: pace.seconds });
    } catch {
      if (!controller.signal.aborted) setMessage('문제를 불러오지 못했어요. 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="amgi-card jlpt-card jlpt-q-setup">
      <h2 className="jlpt-title">어떻게 풀까요?</h2>
      <div className="amgi-seg amgi-seg-block" role="group" aria-label="풀이 방식">
        <button type="button" aria-pressed={mode === 'practice'} disabled={busy} onClick={() => setMode('practice')}>연습</button>
        <button type="button" aria-pressed={mode === 'exam'} disabled={busy} onClick={() => setMode('exam')}>실전</button>
      </div>
      <div className="jlpt-muted">
        {mode === 'practice' ? '한 문제씩 채점하고 읽는 법과 해설을 확인해요.'
          : '시간을 재고 마지막 문제까지 푼 뒤 정답을 확인해요.'}
      </div>
      <div className="jlpt-q-selects">
        <label>등급
          <select className="amgi-input" value={level} disabled={busy}
            onChange={e => { setLevel(e.target.value as typeof level); setMessage(''); }}>
            {[...levels].reverse().map(l => <option key={l}>{l}</option>)}
            {levels.length > 1 && <option value="all">N5~{target} 전체</option>}
          </select>
        </label>
        <label>유형
          <select className="amgi-input" value={type} disabled={busy}
            onChange={e => { setType(e.target.value as typeof type); setMessage(''); }}>
            <option value="mixed">섞어서</option>
            {questionTypes.map(t => <option key={t} value={t}>{typeLabels[t]}</option>)}
          </select>
        </label>
      </div>
      <strong>문제 수</strong>
      <div className="amgi-seg amgi-seg-block" role="group" aria-label="문제 수">
        {[10, 15, 20].map(n => (
          <button type="button" key={n} disabled={busy} aria-pressed={count === n} onClick={() => setCount(n)}>{n}개</button>
        ))}
      </div>
      {mode === 'exam' && (
        <div className="jlpt-guidance">
          <strong>권장 속도 · 한 문제에 약 {pace.seconds}초</strong>
          <div className="jlpt-muted">{basis} {pace.block}을 {pace.count}문제에 나눠 본 연습 기준이에요. 시간이 지나도 계속 풀 수 있어요.</div>
        </div>
      )}
      <div className="jlpt-muted">처음 보는 문제부터 풀고, 다음으로 아직 맞히지 못한 문제를 풀어요. 도중에 나가도 제출한 답은 남아요.</div>
      {message && <div role="status">{message}</div>}
      <button type="button" className="amgi-btn amgi-btn-blue" onClick={begin} disabled={busy}>
        {busy ? '문제 준비 중…' : (mode === 'exam' ? '실전' : '연습') + ' 시작하기'}
      </button>
    </section>
  );
}
