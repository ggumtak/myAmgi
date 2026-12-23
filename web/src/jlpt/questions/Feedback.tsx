import { useEffect, useRef, useState, type ReactNode } from 'react';
import { KanjiText, useKanjiOpen } from '../KanjiSheet';
import { useToast } from '../../ui/Toast';
import { resolveVoice } from '../../audio/voice';
import { byType, clock, summarize } from './logic';
import { basicContent, type Question } from './parser';
import { grammar } from '../scope';
import { questionReader } from '../../anki/noteFields';
import { InlineRetry } from '../InlineRetry';
import type { Plan } from '../usePlan';
import { copy } from '../../copy/remaining';
import { dailyCount } from './selection';
import { reasons, typeLabels, type Attempt, type Reason } from './types';

function Recording({ file }: { file: string }) {
  const sheet = useKanjiOpen();
  const { showToast } = useToast();
  const playing = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => {
    playing.current?.pause();
    playing.current = null;
  }, []);
  useEffect(() => { if (sheet) playing.current?.pause(); }, [sheet]);
  async function play() {
    playing.current?.pause();
    const voice = resolveVoice(file);
    const unavailable = () => showToast('음성을 재생할 수 없어요. 덱 미디어를 확인해 주세요.', 'error');
    if (!voice) return unavailable();
    const audio = new Audio(voice.url);
    playing.current = audio;
    try {
      await audio.play();
    } catch {
      if (playing.current === audio) unavailable();
    }
  }
  return <button type="button" className="amgi-btn amgi-btn-secondary" onClick={play}>정답 음성 듣기</button>;
}

function BasicPoint({ id }: { id: number }) {
  const [body, setBody] = useState<ReactNode>();
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  async function read() {
    if (pending.current || body !== undefined) return;
    pending.current = true;
    setFailed(false);
    try {
      const get = await questionReader(grammar);
      const note = (await get([id])).get(id);
      setBody(note ? basicContent(note.BackHTML) : null);
    } catch { setFailed(true); }
    finally { pending.current = false; }
  }
  if (body === null) return null;
  return (
    <details className="jlpt-q-review" onToggle={e => { if (e.currentTarget.open) void read(); }}>
      <summary>이 문법 다시 보기</summary>
      {failed ? <InlineRetry message="문법 설명을 불러오지 못했어요." retry={read} /> : <KanjiText>{body}</KanjiText>}
    </details>
  );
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
        <div lang="ja" className="jlpt-q-jp"><KanjiText>{item.promptRuby}</KanjiText></div>
        {item.promptKo && <div className="jlpt-muted"><KanjiText>{item.promptKo}</KanjiText></div>}
      </div>
      {(item.answerRuby || item.answerKo) && (
        <div>
          {item.answerRuby && <div lang="ja" className="jlpt-q-jp"><KanjiText>{item.answerRuby}</KanjiText></div>}
          {item.answerKo && <div className="jlpt-muted"><KanjiText>{item.answerKo}</KanjiText></div>}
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
      {item.order && <div className="jlpt-q-explanation">
        <strong>정답 순서</strong>
        {item.order.map((id, i) => <div key={id}>{i === item.star ? '★' : i + 1} · <KanjiText>{item.choices.find(c => c.id === id)?.front}</KanjiText></div>)}
      </div>}
      {item.basicId && <BasicPoint key={item.basicId} id={item.basicId} />}
      {item.explanation && <div className="jlpt-q-explanation"><KanjiText>{item.explanation}</KanjiText></div>}
      <ol className="jlpt-q-list">
        {item.choices.map((choice, index) => (
          <li key={choice.id} className="jlpt-q-detail" data-answer={choice.id === item.correctId ? 'right'
            : choice.id === answer.choice ? 'wrong' : undefined}>
            <div>
              <strong>{index + 1}번 {choice.id === item.correctId && '· 정답 '}{choice.id === answer.choice && '· 내 답'}</strong>
              <div className="jlpt-q-jp" lang="ja"><KanjiText>{choice.ruby}</KanjiText></div>
              {choice.ko && <div className="jlpt-muted"><KanjiText>{choice.ko}</KanjiText></div>}
            </div>
            {choice.explanation && <div className="jlpt-q-explanation"><KanjiText>{choice.explanation}</KanjiText></div>}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function Results({ items, answers, retry, leave, retryIds, slot, more }: {
  slot?: Plan['slot']; more?: () => void; items: Question[]; answers: Attempt[]; retryIds: Set<number>; retry: (wrong: Question[]) => void; leave: () => void;
}) {
  const stats = summarize(answers);
  const wrong = items.filter((q, i) => !answers[i].correct && retryIds.has(q.noteId));
  const passages = new Set(wrong.map(q => q.passage).filter(Boolean));
  const replay = items.filter(q => wrong.includes(q) || (q.passage && passages.has(q.passage)));
  // One way on at a time: the rest of today's 15 minutes, then the wrong answers or leaving.
  const go = more && !slot?.done ? 'more' : wrong.length ? 'retry' : 'leave';
  const tone = (action: string) => 'amgi-btn ' + (go === action ? 'amgi-btn-blue' : 'amgi-btn-secondary');
  const rows = answers.map((answer, index) => ({ answer, index, item: items[index] }))
    .sort((a, b) => Number(a.answer.correct) - Number(b.answer.correct));
  return (
    <>
      <section className="amgi-card jlpt-card">
        <h2 className="jlpt-title">{answers[0].mode === 'exam' ? copy['questions.timed'] : '연습'} 결과</h2>
        <div className="jlpt-q-score">
          <strong>{stats.percent}%</strong>
          <div>정답 {stats.correct} / {stats.count}문제 · {clock(stats.ms)}</div>
        </div>
        {byType(answers).filter(row => row.count).map(row => (
          <div className="jlpt-line" key={row.type}>
            <span>{typeLabels[row.type]}</span><strong>{row.correct} / {row.count} · {row.percent}%</strong>
          </div>
        ))}
        {slot && slot.count > 0 && <div className="jlpt-q-today">
          <strong className={slot.done ? 'jlpt-done' : undefined}>{slot.done ? copy['questions.todayDone'] : copy['questions.today'](clock(slot.ms))}</strong>
          {!slot.done && <span className="jlpt-muted">{copy['questions.todayHelp']}</span>}
        </div>}
        {more && <button type="button" className={tone('more')} onClick={more}>{copy['questions.more'](dailyCount)}</button>}
        {wrong.length > 0 && (
          <button type="button" className={tone('retry')} onClick={() => retry(replay)}>
            {replay.length}문제 다시 풀기
          </button>
        )}
        <button type="button" className={tone('leave')} onClick={leave}>JLPT로 돌아가기</button>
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
