import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { displayTicks } from '../displayTicks';
import { studyDayKey } from '../../components/decks/deckListLogic';
import { host } from '../../host';
import { useApp } from '../../context/AppContext';
import { waitingSave } from '../../context/waitingSaves';
import { resolveFontScale } from '../../studyPrefs';
import { EmptyState, LoadingState, SheetOrDialog } from '../../ui';
import { InlineRetry } from '../InlineRetry';
import { useToast } from '../../ui/Toast';
import type { Plan } from '../usePlan';
import { Feedback, Results } from './Feedback';
import { QuickSet, QuestionSetup, type QuestionSet } from './QuestionSetup';
import { ordered } from './selection';
import { copy } from '../../copy/remaining';
import { useSteadyTaps } from '../../ui/useSteadyTaps';
import { backAction, clock, grade, leaveMessage, shuffle, summarize } from './logic';
import { storeAttempt } from './storage';
import { typeLabels, type Attempt, type QuestionType } from './types';
import './parser.css';
import './questions.css';

const examLabels: Record<QuestionType, string> = {
  grammar_form: '文法形式', sentence_arrangement: '文の組み立て', passage_blank: '文章の文法',
  kanji_reading: '漢字の読み方', orthography: '表記', context_defined: '文脈規定',
  paraphrase: '言い換え', usage: '用法', word_formation: '語形成',
};

interface Props {
  path?: 'daily' | 'retry';
  plan: Plan | null | undefined;
  hour: number;
  error?: string;
  retry: () => void;
  leave: () => void;
  celebration: ReactNode;
}

function Timer({ elapsed, seconds }: { elapsed: () => number; seconds: number }) {
  const [ms, setMs] = useState(0);
  useEffect(() => displayTicks(() => setMs(elapsed()), 500), [elapsed]);
  return <span role="timer" className="jlpt-muted">{clock(ms)} / 권장 {clock(seconds * 1000)}</span>;
}

export function LeaveConfirm({ saved, remaining, stay, leave }: {
  saved: number; remaining: number; stay: () => void; leave: () => void;
}) {
  return (
    <SheetOrDialog open title="중간에 나갈까요?" onClose={stay}
      footer={<>
        <button type="button" className="amgi-btn amgi-btn-secondary" onClick={leave}>나가기</button>
        <button type="button" className="amgi-btn amgi-btn-primary" onClick={stay}>계속 풀기</button>
      </>}>
      <div>{leaveMessage(saved, remaining)}</div>
    </SheetOrDialog>
  );
}

export function QuestionRunner({ path, plan, hour, error, retry, leave, celebration }: Props) {
  const { prefs, setPrefs, markLocalActivity, goBack, registerBackHandler } = useApp();
  const { showToast } = useToast();
  const [set, setSession] = useState<QuestionSet>();
  const [answers, setAnswers] = useState<Attempt[]>([]);
  const [index, setIndex] = useState(0);
  const [picked, setChoice] = useState<string>();
  const [placed, setPlaced] = useState<(string | undefined)[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const lock = useRef(false);
  const origin = useRef('');
  const anchor = useRef<HTMLDivElement>(null);
  const timing = useRef({ start: 0, total: 0 });
  const timedItem = useRef<QuestionSet['items'][number] | undefined>(undefined);
  const submitted = useRef<{ item: QuestionSet['items'][number]; at: number } | undefined>(undefined);
  const item = set?.items[index];
  const choice = item?.star === undefined ? picked : placed.filter(Boolean).length === 4 ? placed[item.star] : undefined;
  function choose(id: string) {
    if (item?.star === undefined) setChoice(id);
    else setPlaced(old => {
      const next = [...old];
      const index = next.indexOf(id);
      if (index >= 0) next[index] = undefined;
      else {
        const gap = next.indexOf(undefined);
        next[gap < 0 ? next.length : gap] = id;
      }
      return next;
    });
  }
  const answer = answers[index];
  const practice = set?.mode === 'practice';
  const sessionData = useRef(plan?.questions);
  const data = plan?.questions ?? (set ? sessionData.current : undefined);
  const visible = !!data && !!plan && (!set || origin.current === data.log.collection);
  // 정답 확인, 다음 문제 and 결과 보기 take turns in one place. A quick second tap must not press the next one.
  useSteadyTaps(anchor, set && visible ? 'on' : 'off', true);
  const asks = backAction({ active: !!set && visible, total: set?.items.length ?? 0, saved: answers.length, exam: set?.mode === 'exam' }) === 'ask';
  const back = useRef<() => boolean>(() => false);
  back.current = () => {
    if (asks) setConfirm(true);
    return asks;
  };
  // Open sheets take Back first through the modal stack; this only guards an unfinished set.
  const hasSet = !!set;
  useEffect(() => {
    if (!hasSet) return;
    return registerBackHandler(() => back.current());
  }, [hasSet, registerBackHandler]);

  // Count only visible question time. Explanations, saving and setup are outside the timed block.
  useEffect(() => {
    if (!set) return;
    anchor.current?.focus({ preventScroll: true });
    anchor.current?.scrollIntoView({ block: 'start' });
    if (!item || answer || !visible) return;
    const time = timing.current;
    if (timedItem.current !== item) {
      timedItem.current = item;
      time.total = 0;
    }
    time.start = document.hidden ? 0 : performance.now();
    function visibility() {
      if (time.start) time.total += performance.now() - time.start;
      time.start = document.hidden ? 0 : performance.now();
    }
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      if (time.start) time.total += performance.now() - time.start;
      time.start = 0;
    };
  }, [set, item, !!answer, visible]);

  function elapsed() {
    const { start, total } = timing.current;
    return total + (start ? performance.now() - start : 0);
  }

  const start = useCallback((session: QuestionSet) => {
    if (!data) return;
    timedItem.current = undefined;
    submitted.current = undefined;
    sessionData.current = data;
    origin.current = data.log.collection;
    setSession(session);
    setIndex(0);
    setAnswers([]);
    setChoice(undefined);
    setPlaced([]);
    setConfirm(false);
  }, [data]);

  function advance() {
    setChoice(undefined);
    setPlaced([]);
    setIndex(i => i + 1);
  }

  async function save(attempt: Attempt) {
    if (lock.current || !data || !set || origin.current !== data.log.collection) return;
    lock.current = true;
    setBusy(true);
    try {
      const synced = await waitingSave(storeAttempt(data.log, host.prefsGet, attempt, setPrefs, markLocalActivity));
      if (!synced) showToast('이 기기에 먼저 저장했어요. 다음에 기록을 불러올 때 동기화를 다시 준비해요.', 'error');
      submitted.current = undefined;
      setAnswers([...answers.slice(0, index), attempt]);
      if (!practice) advance();
    } catch {
      showToast('풀이 기록을 저장하지 못했어요. 다시 시도해 주세요.', 'error');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function submit(id: string | null) {
    if (!set || !item || answer || busy) return;
    // Storage keys an answer by its time. Repeating a save whose reply was lost keeps that key.
    if (submitted.current?.item !== item) {
      submitted.current = { item, at: Math.max(Date.now(), (answers.at(-1)?.at ?? 0) + 1) };
    }
    const { at } = submitted.current;
    const attempt = grade(item, id, set.mode, studyDayKey(new Date(at), hour), elapsed(), at);
    if (!practice && index === set.items.length - 1) {
      attempt.finished = summarize([...answers, attempt]).percent!;
    }
    void save(attempt);
  }

  useEffect(() => {
    if (!item || busy || !data) return;
    function keyboard(event: KeyboardEvent) {
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.isComposing
        || document.querySelector('[role="dialog"]')) return;
      if (!answer && /^[1-4]$/.test(event.key)) {
        const next = item?.choices[Number(event.key) - 1];
        if (!next) return;
        event.preventDefault();
        anchor.current?.focus({ preventScroll: true });
        choose(next.id);
      } else if (event.key === 'Enter') {
        if (event.target instanceof HTMLElement && event.target.closest('button,a,input,select,summary')) return;
        event.preventDefault();
        if (answer) advance();
        else if (choice) submit(choice);
      }
    }
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  });

  if (error || (plan && !plan.questionsPending && data === undefined)) {
    return <InlineRetry message={error ?? '덱 문제 기록을 불러오지 못했어요.'} retry={plan?.retryQuestions ?? retry} />;
  }
  if (plan === undefined || (!set && plan?.questionsPending)) return <LoadingState />;
  if (!plan || !data || (set && origin.current !== data.log.collection)) {
    return <EmptyState title="덱 문제가 없어요" body="JLPT MAX덱에 어휘·문법 문제가 있는지 확인해 주세요." />;
  }
  if (!set) return path
    ? <QuickSet path={path} target={plan.goal.level} day={plan.day} attempts={plan.attempts} data={data} start={start} />
    : <QuestionSetup key={plan.goal.level} target={plan.goal.level} attempts={plan.attempts} data={data} start={start}>
        {celebration}
      </QuestionSetup>;
  const last = index + 1 === set.items.length;
  return (
    <div className="jlpt-section jlpt-q-run" tabIndex={-1} ref={anchor}
      style={{ '--jlpt-scale': resolveFontScale(prefs) } as CSSProperties}>
      {!item ? (
        <>
          <Results items={set.items} answers={answers} leave={leave} slot={plan.slot}
            more={path === 'daily' && plan.slot?.available ? () => setSession(undefined) : undefined}
            retryIds={new Set(ordered(data.blocks.filter(b => !b.ids.some(id => data.excluded.has(id))),
              [...plan.attempts, ...answers], 'replay', plan.day).flatMap(b => b.ids))}
            retry={wrong => start({ ...set, mode: 'practice', requested: wrong.length, excluded: 0,
              items: wrong.map(q => ({ ...q, choices: shuffle(q.choices) })) })} />
          {celebration}
        </>
      ) : (
        <>
          <div className="jlpt-card jlpt-q-meta">
            <div className="jlpt-line">
              <strong aria-live="polite">{practice ? '연습' : copy['questions.timed']} · {index + 1} / {set.items.length}</strong>
              {practice ? <span className="jlpt-muted">{item.level} · {typeLabels[item.type]}</span>
                : <Timer key={index} elapsed={elapsed} seconds={set.seconds} />}
            </div>
            <div className="amgi-progress amgi-progress-sm" aria-hidden="true">
              <span className="amgi-progress-fill" style={{ width: 100 * (index + 1) / set.items.length + '%' }} />
            </div>
            {set.excluded > 0 && <div className="jlpt-muted">확인한 문제 중 {set.excluded}개는 제외됐어요.</div>}
            {set.items.length < set.requested && <div className="jlpt-muted">풀 수 있는 {set.items.length}문제로 준비했어요.</div>}
          </div>
          {answer ? (
            <section className="amgi-card jlpt-card">
              <Feedback item={item} answer={answer} busy={busy}
                onReason={reason => void save({ ...answer, reason })} />
            </section>
          ) : (
            <section className="amgi-card jlpt-card">
              {practice && item.instruction && <div className="jlpt-muted">{item.instruction}</div>}
              {!practice && <div className="jlpt-muted" lang="ja">{item.level} · {examLabels[item.type]}</div>}
              {item.blank && <strong>{item.blank} / {item.blankCount}</strong>}
              <div className={item.passage ? 'jlpt-q-jp jlpt-passage' : 'jlpt-q-jp jlpt-q-prompt'} lang="ja">{item.prompt}</div>
              {item.star !== undefined && (
                <div className="jlpt-order">
                  {item.choices.map((_, i) => (
                    <button key={i} type="button" className="jlpt-q-choice" disabled={busy || !placed[i]}
                      onClick={() => choose(placed[i]!)}>
                      <span>{i === item.star ? '★' : i + 1}</span>
                      <span lang="ja">{item.choices.find(c => c.id === placed[i])?.front ?? '＿'}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="jlpt-q-list" role="group" aria-label="보기">
                {item.choices.map((option, i) => (
                  <button key={option.id} className={placed.includes(option.id) ? 'jlpt-q-choice is-placed' : 'jlpt-q-choice'} type="button" aria-pressed={option.id === choice || placed.includes(option.id)}
                    disabled={busy || placed.includes(option.id)} onClick={() => { choose(option.id); anchor.current?.focus({ preventScroll: true }); }}>
                    <span>{i + 1}</span><span lang="ja" className="jlpt-q-jp">{option.front}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
          {/* Always on screen below the text, so neither choosing nor going on needs a scroll. */}
          <div className="jlpt-q-actions" data-pinned>
            {answer ? (
              <button key={'next' + index} className="amgi-btn amgi-btn-blue" type="button" disabled={busy} onClick={advance}>
                {last ? '결과 보기' : '다음 문제'}
              </button>
            ) : <>
              <button key={'unknown' + index} className="amgi-btn amgi-btn-secondary" type="button" disabled={busy}
                onClick={() => submit(null)}>모르겠어요</button>
              <button key={'check' + index} className="amgi-btn amgi-btn-blue" type="button" onClick={() => choice && submit(choice)}
                disabled={busy || !choice}>{practice ? '정답 확인' : last ? '제출하고 결과 보기' : '제출하고 다음 문제'}</button>
            </>}
          </div>
        </>
      )}
      {confirm && asks && <LeaveConfirm saved={answers.length} remaining={set.items.length - answers.length}
        stay={() => setConfirm(false)}
        leave={() => { setConfirm(false); goBack('#/jlpt', { force: true }); }} />}
    </div>
  );
}
