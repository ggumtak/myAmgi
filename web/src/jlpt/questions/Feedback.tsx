import { useEffect, useRef } from 'react';
import { useToast } from '../../ui/Toast';
import { byType, clock, summarize } from './logic';
import type { Question } from './parser';
import { reasons, typeLabels, type Attempt, type Reason } from './types';

function Recording({ file }: { file: string }) {
  const { showToast } = useToast();
  const playing = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => {
    playing.current?.pause();
    playing.current = null;
  }, []);
  async function play() {
    playing.current?.pause();
    const audio = new Audio('/media/' + encodeURIComponent(file));
    playing.current = audio;
    try {
      await audio.play();
    } catch {
      if (playing.current === audio) showToast('녹음을 재생할 수 없어요. 덱 미디어를 확인해 주세요.', 'error');
    }
  }
  return <button type="button" className="amgi-btn amgi-btn-secondary" onClick={play}>정답 녹음 듣기</button>;
}

export function Feedback({ item, answer, onReason, busy }: {
  item: Question; answer: Attempt; onReason?: (reason?: Reason) => void; busy?: boolean;
}) {
  const position = (id: string) => item.choices.findIndex(c => c.id === id) + 1;
  return (
    <div className="jlpt-card jlpt-q-feedback">
      <div className="jlpt-q-verdict" data-correct={answer.correct}>
        <strong>{answer.correct ? '정답이에요' : answer.unknown ? '모르겠어요' : '오답이에요'}</strong>
        <span>{answer.choice && '내 답 ' + position(answer.choice) + '번 · '}정답 {position(item.correctId)}번</span>
      </div>
      <div>
        <div lang="ja" className="jlpt-q-jp">{item.promptRuby}</div>
        {item.promptKo && <div className="jlpt-muted">{item.promptKo}</div>}
      </div>
      {(item.answerRuby || item.answerKo) && (
        <div>
          {item.answerRuby && <div lang="ja" className="jlpt-q-jp">{item.answerRuby}</div>}
          {item.answerKo && <div className="jlpt-muted">{item.answerKo}</div>}
        </div>
      )}
      {answer.mode === 'practice' && item.audio && <Recording file={item.audio} />}
      {!answer.correct && onReason && (
        <div>
          <h3>왜 틀렸나요? <span className="jlpt-muted">선택</span></h3>
          <div className="jlpt-q-reasons">
            {reasons.map(reason => (
              <button key={reason} type="button" disabled={busy} aria-pressed={answer.reason === reason}
                onClick={() => onReason(answer.reason === reason ? undefined : reason)}>{reason}</button>
            ))}
          </div>
        </div>
      )}
      {item.explanation && <div className="jlpt-q-explanation">{item.explanation}</div>}
      <ol className="jlpt-q-list">
        {item.choices.map((choice, index) => (
          <li key={choice.id} className="jlpt-q-detail" data-answer={choice.id === item.correctId ? 'right'
            : choice.id === answer.choice ? 'wrong' : undefined}>
            <div>
              <strong>{index + 1}번 {choice.id === item.correctId && '· 정답 '}{choice.id === answer.choice && '· 내 답'}</strong>
              <div className="jlpt-q-jp" lang="ja">{choice.ruby}</div>
              {choice.ko && <div className="jlpt-muted">{choice.ko}</div>}
            </div>
            {choice.explanation && <div className="jlpt-q-explanation">{choice.explanation}</div>}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function Results({ items, answers, retry, leave }: {
  items: Question[]; answers: Attempt[]; retry: (wrong: Question[]) => void; leave: () => void;
}) {
  const stats = summarize(answers);
  const wrong = items.filter((_, i) => !answers[i].correct);
  const rows = answers.map((answer, index) => ({ answer, index, item: items[index] }))
    .sort((a, b) => Number(a.answer.correct) - Number(b.answer.correct));
  return (
    <>
      <section className="amgi-card jlpt-card">
        <h2 className="jlpt-title">{answers[0].mode === 'exam' ? '실전' : '연습'} 결과</h2>
        <div className="jlpt-q-score">
          <strong>{stats.percent}%</strong>
          <div>정답 {stats.correct} / {stats.count}문제 · {clock(stats.ms)}</div>
        </div>
        {byType(answers).filter(row => row.count).map(row => (
          <div className="jlpt-line" key={row.type}>
            <span>{typeLabels[row.type]}</span><strong>{row.correct} / {row.count} · {row.percent}%</strong>
          </div>
        ))}
        {wrong.length > 0 && (
          <button type="button" className="amgi-btn amgi-btn-blue" onClick={() => retry(wrong)}>
            오답 {wrong.length}문제 다시 풀기
          </button>
        )}
        <button type="button" className="amgi-btn amgi-btn-secondary" onClick={leave}>JLPT로 돌아가기</button>
      </section>
      <section className="amgi-card jlpt-card">
        <h2 className="jlpt-title">문제별 확인</h2>
        {rows.map(({ item, index, answer }) => (
          <details key={item.noteId} className="jlpt-q-review">
            <summary>
              <strong>{index + 1}번 · {typeLabels[item.type]}</strong>
              <span>{answer.unknown ? '모르겠어요' : answer.correct ? '정답' : '오답'} · {clock(answer.ms)}</span>
            </summary>
            <Feedback item={item} answer={answer} />
          </details>
        ))}
      </section>
    </>
  );
}
