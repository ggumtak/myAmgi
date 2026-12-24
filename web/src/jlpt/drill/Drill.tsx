import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useApp } from '../../context/AppContext';
import { waitingSave } from '../../context/waitingSaves';
import { drillCopy as copy, drillReason } from '../../copy/drill';
import { studyDayKey } from '../../components/decks/deckListLogic';
import { host } from '../../host';
import { resolveFontScale } from '../../studyPrefs';
import { SheetOrDialog, useToast } from '../../ui';
import { InlineRetry } from '../InlineRetry';
import { optionalRead } from '../optionalRead';
import { shuffle } from '../questions/logic';
import { Check } from '../Check';
import type { Plan } from '../usePlan';
import { useOptional } from '../useOptional';
import { answeredOn, loadDrill, type DrillSource } from './drillData';
import { drillRows, repairDrill, saveDrill } from './drillLog';
import { buildRound, roundSize, type DrillQuestion } from './questions';
import { forms, pattern } from './verbs';
import '../questions/questions.css';
import './drill.css';

interface Round {
  /** First answers of this round, also those given before it was closed halfway. */
  results: { form: number; correct: boolean }[];
  /** The questions, then the missed ones once more. */
  queue: DrillQuestion[]; first: number; at: number; chosen?: string; stamp: string;
}

export function useDrill(plan: Plan) {
  const { collectionVersion, prefs, setPrefs, markLocalActivity } = useApp();
  const { showToast } = useToast();
  const { level } = plan.goal;
  const source = useMemo(() => optionalRead(s => loadDrill(level, s)), [level, collectionVersion]);
  const data = useOptional(source, true);
  // Every sync reads the verbs again. Until then the last ones serve.
  const kept = useRef<DrillSource>(undefined);
  if (data?.value) kept.current = data.value;
  const value = data?.value ?? kept.current;
  const [round, setRound] = useState<Round>();
  const lastAt = useRef(0);
  const device = useMemo(() => ({ read: host.prefsGet, write: setPrefs, dirty: markLocalActivity }), [setPrefs, markLocalActivity]);
  const log = value?.log;
  const rows = useMemo(() => log ? drillRows(log, prefs) : [], [log, prefs]);
  const today = answeredOn(rows, plan.day);

  useEffect(() => { if (data?.value) void repairDrill(data.value.log, device).catch(() => { /* Tried again after the next read. */ }); }, [data?.value, device]);
  useEffect(() => {
    if (!round || !log || round.stamp === log.stamp) return;
    setRound(undefined);
    showToast(copy.replaced);
  }, [round, log, showToast]);

  function open() {
    if (!value || value.verbs.length < roundSize) return;
    const before = today.length < roundSize ? today : [];
    const queue = buildRound(value.verbs, rows, roundSize - before.length);
    if (!queue.length) return;
    setRound({ results: before.map(({ form, correct }) => ({ form, correct })), queue, first: queue.length, at: 0, stamp: value.log.stamp });
  }
  function choose(text: string) {
    const item = round?.queue[round.at];
    if (!round || !item || !value || round.chosen !== undefined) return;
    const correct = text === item.right;
    if (round.at >= round.first) return setRound({ ...round, chosen: text });
    setRound({ ...round, chosen: text, results: [...round.results, { form: item.form, correct }],
      queue: correct ? round.queue : [...round.queue, { ...item, choices: shuffle(item.choices) }] });
    // The time is the answer's identity.
    const at = lastAt.current = Math.max(Date.now(), lastAt.current + 1);
    void waitingSave(saveDrill(value.log, { at, day: studyDayKey(new Date(at), plan.rollover), form: item.form, id: item.id, correct }, device))
      .catch(() => showToast(copy.unsaved, 'error'));
  }
  const next = () => setRound(r => r && { ...r, at: r.at + 1, chosen: undefined });

  return { pending: !value && !data?.failed, failed: !value && !!data?.failed, retry: source.retry,
    ready: !!value && value.verbs.length >= roundSize, few: !!value && value.verbs.length > 0 && value.verbs.length < roundSize,
    count: today.length, right: today.filter(row => row.correct).length,
    todo: !!value && value.verbs.length >= roundSize && today.length < roundSize,
    scale: resolveFontScale(prefs), round, open, choose, next, close: () => setRound(undefined) };
}
type Drill = ReturnType<typeof useDrill>;

export function DrillTask({ drill }: { drill: Drill }) {
  const { pending, failed, ready, few, count, right } = drill;
  if (failed) return <li className="jlpt-task"><InlineRetry message={copy.failed} retry={drill.retry} /></li>;
  // A deck without part of speech and form tables has nothing to ask.
  if (!pending && !ready && !few) return null;
  const done = count >= roundSize;
  return (
    <li className="jlpt-task jlpt-line">
      <div className="jlpt-task-name">
        <Check done={done} />
        <div>
          <h3>{copy.name}{done && ' · 완료'}</h3>
          <div className="jlpt-muted">{few ? copy.few : done ? copy.done(right, count) : count ? copy.progress(count) : copy.intro}</div>
        </div>
      </div>
      {!few && <button type="button" className="amgi-btn amgi-btn-secondary" aria-label={copy.name + ' ' + (done ? copy.more : count ? copy.resume : copy.start)}
        disabled={!ready} onClick={drill.open}>{done ? copy.more : count ? copy.resume : copy.start}</button>}
    </li>
  );
}

function End({ round }: { round: Round }) {
  const right = round.results.filter(r => r.correct).length;
  const missed = [...new Set(round.results.filter(r => !r.correct).map(r => r.form))].flatMap(form => forms[form] ? [pattern[forms[form]]] : []);
  return (
    <div className="jlpt-drill-end" role="status">
      <strong>{copy.end(round.results.length)}</strong>
      <div>{missed.length ? copy.score(right, round.results.length) : copy.perfect(round.results.length)}</div>
      {missed.length > 0 && <div className="jlpt-drill-missed">{copy.look} {missed.map(form => <span key={form} lang="ja">{form}</span>)}</div>}
      <div className="jlpt-muted">{copy.schedule}</div>
    </div>
  );
}

function Question({ item, chosen, again, choose }: { item: DrillQuestion; chosen?: string; again: boolean; choose: (text: string) => void }) {
  const correct = chosen === item.right;
  const reason = useRef<HTMLDivElement>(null);
  // On a short screen or with large text it is below the edge.
  useEffect(() => { if (chosen !== undefined) reason.current?.scrollIntoView({ block: 'nearest' }); }, [chosen]);
  return <>
    <div className="jlpt-drill-ask">
      <div className="jlpt-drill-word">
        <strong lang="ja">{item.word}</strong>
        {item.reading !== item.word && <span lang="ja">{item.reading}</span>}
        <span>{item.meaning}</span>
      </div>
      <div className="jlpt-muted">{again ? copy.again : copy.ask}</div>
      <div className="jlpt-drill-cue"><strong>“{item.cue}”</strong> <span className="jlpt-optional">{item.polite ? copy.polite : copy.casual}</span></div>
    </div>
    <div className="jlpt-q-list" role="group" aria-label={copy.choices}>
      {item.choices.map((text, i) => (
        <button key={text} type="button" className="jlpt-q-choice" disabled={chosen !== undefined} onClick={() => choose(text)}
          data-answer={chosen === undefined ? undefined : text === item.right ? 'right' : text === chosen ? 'wrong' : undefined}>
          <span>{i + 1}</span><span lang="ja" className="jlpt-q-jp">{text}</span>
        </button>
      ))}
    </div>
    {/* The space is there before the answer, so nothing moves when it comes. */}
    <div ref={reason} className="jlpt-drill-why" role="status" data-correct={chosen === undefined ? undefined : correct}>
      {chosen !== undefined && <>
        <div><strong>{correct ? copy.right : copy.wrong}</strong> <span lang="ja">{item.right}{item.rightReading !== item.right && ` (${item.rightReading})`}</span></div>
        {!correct && <div>{drillReason(item.why(chosen))}</div>}
      </>}
    </div>
  </>;
}

export function DrillSheet({ drill }: { drill: Drill }) {
  const { round, choose, next } = drill;
  const button = useRef<HTMLButtonElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const item = round?.queue[round.at];
  const answered = round?.chosen !== undefined;
  useEffect(() => { if (answered) button.current?.focus({ preventScroll: true }); }, [answered]);
  // In braces: a newer Chrome returns a promise here, and React would call it as the cleanup.
  useEffect(() => { top.current?.scrollIntoView({ block: 'end' }); }, [round?.at]);
  useEffect(() => {
    if (!item || answered) return;
    function key(event: KeyboardEvent) {
      const text = item!.choices[Number(event.key) - 1];
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || !text) return;
      event.preventDefault();
      choose(text);
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  if (!round) return null;
  const again = round.at >= round.first;
  const before = round.results.length - Math.min(round.at + (answered ? 1 : 0), round.first);
  const total = before + round.first;
  return (
    <SheetOrDialog open title={copy.name} onClose={drill.close} footer={item
      ? <button ref={button} type="button" className="amgi-btn amgi-btn-blue" disabled={!answered} onClick={next}>
          {round.at + 1 === round.queue.length && answered ? copy.result : copy.next}</button>
      : <>
        <button type="button" className="amgi-btn amgi-btn-secondary" onClick={drill.open}>{copy.moreTen}</button>
        <button type="button" className="amgi-btn amgi-btn-primary" onClick={drill.close}>{copy.close}</button>
      </>}>
      <div className="jlpt-section jlpt-drill" style={{ '--jlpt-scale': drill.scale } as CSSProperties}>
        <div ref={top} className="jlpt-drill-bar">
          <div aria-hidden="true">{Array.from({ length: total }, (_, i) =>
            <i key={i} data-correct={round.results[i]?.correct} data-now={!!item && !again && i === before + round.at || undefined} />)}</div>
          {item && <span className="jlpt-muted tabular" aria-live="polite">{again ? copy.countAgain(round.at - round.first + 1, round.queue.length - round.first)
            : copy.count(before + round.at + 1, total)}</span>}
        </div>
        {item ? <Question key={round.at} item={item} chosen={round.chosen} again={again} choose={choose} /> : <End round={round} />}
      </div>
    </SheetOrDialog>
  );
}
