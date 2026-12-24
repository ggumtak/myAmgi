import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useApp } from '../../context/AppContext';
import { waitingSave } from '../../context/waitingSaves';
import { drillCopy as copy, drillReason, particleReason } from '../../copy/drill';
import { studyDayKey } from '../../components/decks/deckListLogic';
import { host } from '../../host';
import { resolveVoice } from '../../audio/voice';
import { usePreviewSound } from '../../components/shared/cardPreview';
import { resolveAudioRate, resolveFontScale } from '../../studyPrefs';
import { SheetOrDialog, useToast } from '../../ui';
import { SETTLE_MS } from '../../ui/useSteadyTaps';
import { InlineRetry } from '../InlineRetry';
import { optionalRead } from '../optionalRead';
import { shuffle } from '../questions/logic';
import { Check } from '../Check';
import type { Plan } from '../usePlan';
import { useOptional } from '../useOptional';
import { answeredOn, loadDrill, type DrillSource } from './drillData';
import { drillRows, repairDrill, saveDrill } from './drillLog';
import { particleName, reasons, type Piece } from './particles';
import { buildRound, firstUse, roundSize, type DrillQuestion, type ParticleQuestion, type VerbQuestion } from './questions';
import { forms, pattern } from './verbs';
import '../questions/questions.css';
import './drill.css';

interface Round {
  /** First answers of this round, also those given before it was closed halfway. */
  results: { form: number; correct: boolean }[];
  /** The questions, then the missed ones once more. */
  queue: DrillQuestion[]; first: number; at: number; chosen?: string; stamp: string;
}

// A plan read again at the end of the day takes the page away for a moment. The open round comes back with it.
let interrupted: { round: Round; source?: DrillSource; level: string; at: number } | undefined;
function resume(level: string) {
  const last = interrupted;
  interrupted = undefined;
  return last && last.level === level && Date.now() - last.at < 15_000 ? last : undefined;
}

/** `hold`: a card session is about to start, and it comes first. */
export function useDrill(plan: Plan, hold = false) {
  const { collectionVersion, prefs, setPrefs, markLocalActivity } = useApp();
  const { showToast } = useToast();
  const { level } = plan.goal;
  const source = useMemo(() => optionalRead(s => loadDrill(level, s)), [level, collectionVersion]);
  const data = useOptional(hold ? undefined : source, true);
  const [before] = useState(() => resume(level));
  // Every sync reads the verbs again. Until then the last ones serve.
  const kept = useRef(before?.source);
  if (data?.value) kept.current = data.value;
  const value = data?.value ?? kept.current;
  const [round, setRound] = useState(before?.round);
  const shown = useRef(round);
  shown.current = round;
  useEffect(() => () => {
    // Leaving for another page changes the address first. That round is over.
    if (shown.current && /^#\/jlpt(\?|$)/.test(window.location.hash)) interrupted = { round: shown.current, source: kept.current, level, at: Date.now() };
  }, [level]);
  const [answers, setAnswers] = useState(0);
  const lastAt = useRef(0);
  const device = useMemo(() => ({ read: host.prefsGet, write: setPrefs, dirty: markLocalActivity }), [setPrefs, markLocalActivity]);
  const log = value?.log;
  const rows = useMemo(() => log ? drillRows(log, prefs) : [], [log, prefs, answers]);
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
    const queue = buildRound(value.verbs, rows, roundSize - before.length, value.sentences, before.map(row => row.id));
    if (!queue.length) return;
    setRound({ results: before.map(({ form, correct }) => ({ form, correct })), queue, first: queue.length, at: 0, stamp: value.log.stamp });
  }
  function choose(text: string) {
    const item = round?.queue[round.at];
    if (!round || !item || !value || round.chosen !== undefined) return;
    const correct = text === item.right;
    if (round.at >= round.first) return setRound({ ...round, chosen: text });
    setRound({ ...round, chosen: text, results: [...round.results, { form: item.form, correct }],
      queue: correct ? round.queue : [...round.queue, 'cue' in item ? { ...item, choices: shuffle(item.choices) } : item] });
    // The time is the answer's identity.
    const at = lastAt.current = Math.max(Date.now(), lastAt.current + 1);
    void waitingSave(saveDrill(value.log, { at, day: studyDayKey(new Date(at), plan.rollover), form: item.form, id: item.id, correct }, device))
      // A failed write has said so already.
      .catch(error => { if (error?.message !== 'Local write failed') showToast(copy.unsaved, 'error'); });
    setAnswers(n => n + 1);
  }
  const next = () => setRound(r => r && { ...r, at: r.at + 1, chosen: undefined });

  function close() {
    setRound(undefined);
    // Answers that could not reach the collection the first time try again now.
    if (log) void repairDrill(log, device).catch(() => {});
  }

  return { pending: !value && !data?.failed, failed: !value && !!data?.failed, retry: source.retry,
    ready: !!value && value.verbs.length >= roundSize, few: !!value && value.verbs.length > 0 && value.verbs.length < roundSize,
    count: today.length, right: today.filter(row => row.correct).length,
    todo: !!value && value.verbs.length >= roundSize && today.length < roundSize,
    scale: resolveFontScale(prefs), round, open, choose, next, close };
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
  const missed = [...new Set(round.results.filter(r => !r.correct).map(r => r.form))].flatMap(form => forms[form] ? [pattern[forms[form]]] : reasons[form - firstUse] ? [particleName(reasons[form - firstUse])] : []);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { top.current?.focus({ preventScroll: true }); }, []);
  return (
    <div ref={top} className="jlpt-drill-end" role="status" tabIndex={-1}>
      <strong>{copy.end(round.results.length)}</strong>
      <div>{missed.length ? copy.score(right, round.results.length) : copy.perfect(round.results.length)}</div>
      {missed.length > 0 && <div className="jlpt-drill-missed">{copy.look} {missed.map(form => <span key={form} lang="ja">{form}</span>)}</div>}
      <div className="jlpt-muted">{copy.schedule}</div>
    </div>
  );
}

const Ruby = ({ pieces }: { pieces: Piece[] }) => pieces.map((p, i) => p.ruby ? <ruby key={i}>{p.text}<rt>{p.ruby}</rt></ruby> : <span key={i}>{p.text}</span>);

function AskParticle({ item, answered }: { item: ParticleQuestion; answered: boolean }) {
  return (
    <div className="jlpt-drill-sentence" lang="ja">
      <Ruby pieces={item.before} />
      {answered ? <strong>{item.right}</strong> : <span className="jlpt-drill-blank" role="img" lang="ko" aria-label={copy.blank} />}
      <Ruby pieces={item.after} />
    </div>
  );
}

function AskVerb({ item }: { item: VerbQuestion }) {
  return (
    <div className="jlpt-drill-word">
      <strong lang="ja">{item.word}</strong>
      {item.reading !== item.word && <span lang="ja">{item.reading}</span>}
      <span>{item.meaning}</span>
    </div>
  );
}

/** The recording of the deck, once the answer is out. */
function Listen({ file }: { file?: string }) {
  const { prefs } = useApp();
  const { play } = usePreviewSound(resolveAudioRate(prefs));
  const voice = resolveVoice(file);
  return voice && <button type="button" className="amgi-btn amgi-btn-secondary" onClick={() => play(voice.url)}>{copy.listen}</button>;
}

function Question({ item, chosen, again, choose }: { item: DrillQuestion; chosen?: string; again: boolean; choose: (text: string) => void }) {
  const verb = 'cue' in item ? item : undefined;
  const correct = chosen === item.right;
  const reason = useRef<HTMLDivElement>(null);
  // On a short screen or with large text it is below the edge.
  useEffect(() => { if (chosen !== undefined) reason.current?.scrollIntoView({ block: 'nearest' }); }, [chosen]);
  const ask = useRef<HTMLDivElement>(null);
  useEffect(() => { ask.current?.focus({ preventScroll: true }); }, []);
  return <>
    <div ref={ask} className="jlpt-drill-ask" tabIndex={-1}>
      {verb ? <AskVerb item={verb} /> : <AskParticle item={item as ParticleQuestion} answered={chosen !== undefined} />}
      {!verb && <div>{item.meaning}</div>}
      <div className="jlpt-muted">{again ? copy.again : verb ? copy.ask : copy.askParticle}</div>
      {verb && <div className="jlpt-drill-cue"><strong>“{verb.cue}”</strong> {verb.polite !== undefined && <span className="jlpt-optional">{verb.polite ? copy.polite : copy.casual}</span>}</div>}
    </div>
    <div className={'jlpt-q-list' + (verb ? '' : ' jlpt-drill-row')} role="group" aria-label={copy.choices}>
      {item.choices.map((text, i) => (
        <button key={text} type="button" className="jlpt-q-choice" disabled={chosen !== undefined} onClick={() => choose(text)}
          data-answer={chosen === undefined ? undefined : text === item.right ? 'right' : text === chosen ? 'wrong' : undefined}>
          <span>{i + 1}</span><span lang="ja" className="jlpt-q-jp">{text}</span>
        </button>
      ))}
    </div>
    {/* The space is there before the answer, so nothing moves when it comes. */}
    <div ref={reason} className="jlpt-drill-why" role="status" data-sound={!verb && !!(item as ParticleQuestion).audio} data-correct={chosen === undefined ? undefined : correct}>
      {chosen !== undefined && <>
        <div className="jlpt-line">
          <div><strong>{correct ? copy.right : copy.wrong}</strong> <span lang="ja">{item.right}{verb && verb.rightReading !== item.right && ` (${verb.rightReading})`}</span></div>
          {!verb && <Listen file={(item as ParticleQuestion).audio} />}
        </div>
        {!correct && <div>{verb ? drillReason(verb.why(chosen)) : particleReason[(item as ParticleQuestion).use]}</div>}
      </>}
    </div>
  </>;
}

export function DrillSheet({ drill }: { drill: Drill }) {
  const { round, next } = drill;
  // A tap this soon was aimed at what was here before: the second half of a double tap.
  const since = useRef(0);
  useLayoutEffect(() => { since.current = performance.now(); }, [round?.at, !!round]);
  const steady = <T extends unknown[]>(act: (...args: T) => void) => (...args: T) => { if (performance.now() - since.current >= SETTLE_MS) act(...args); };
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
      if (event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || !text) return;
      // Another dialog can be on top.
      if (event.target !== document.body && !top.current?.closest('[role="dialog"]')?.contains(event.target as Node)) return;
      event.preventDefault();
      drill.choose(text);
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  if (!round) return null;
  const again = round.at >= round.first;
  const before = round.results.length - Math.min(round.at + (answered ? 1 : 0), round.first);
  const total = before + round.first;
  return (
    <SheetOrDialog open title={copy.name} onClose={steady(drill.close)} footer={item
      ? <button key="next" ref={button} type="button" className="amgi-btn amgi-btn-blue" disabled={!answered} onClick={next}
          onKeyDown={event => { if (event.repeat) event.preventDefault(); }}>
          {round.at + 1 === round.queue.length && answered ? copy.result : copy.next}</button>
      : <>
        <button key="more" type="button" className="amgi-btn amgi-btn-secondary" onClick={steady(drill.open)}>{copy.moreTen}</button>
        <button key="close" type="button" className="amgi-btn amgi-btn-primary" onClick={steady(drill.close)}>{copy.close}</button>
      </>}>
      <div className="jlpt-section jlpt-drill" style={{ '--jlpt-scale': drill.scale } as CSSProperties}>
        <div ref={top} className="jlpt-drill-bar">
          <div aria-hidden="true">{Array.from({ length: total }, (_, i) =>
            <i key={i} data-correct={round.results[i]?.correct} data-now={!!item && !again && i === before + round.at || undefined} />)}</div>
          {item && <span className="jlpt-muted tabular" aria-live="polite">{again ? copy.countAgain(round.at - round.first + 1, round.queue.length - round.first)
            : copy.count(before + round.at + 1, total)}</span>}
        </div>
        {item ? <Question key={round.at} item={item} chosen={round.chosen} again={again} choose={steady(drill.choose)} /> : <End round={round} />}
      </div>
    </SheetOrDialog>
  );
}
