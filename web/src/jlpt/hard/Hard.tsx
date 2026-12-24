import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { renderExistingCard } from '../../anki';
import { CardFrame, type CardFrameHandle } from '../../components/shared/CardFrame';
import { previewSide, previewSoundUrl, usePreviewSound, type PreviewSide } from '../../components/shared/cardPreview';
import { useApp } from '../../context/AppContext';
import { hardCopy as copy } from '../../copy/hard';
import { resolveAudioRate, resolveFontScale, resolveLineHeight } from '../../studyPrefs';
import { SheetOrDialog, useToast } from '../../ui';
import { SETTLE_MS } from '../../ui/useSteadyTaps';
import { Check } from '../Check';
import { InlineRetry } from '../InlineRetry';
import { optionalDeadline, optionalRead } from '../optionalRead';
import { useOptional } from '../useOptional';
import type { Plan } from '../usePlan';
import { answerRound, loadHard, mark, pickRound, practiceSize, practised, skipRound, startRound, type HardCard, type HardSource, type Practised, type Round } from './hardData';
import './hard.css';

type View = { list: true; card?: HardCard } | { round: Round; turn: number; shown: boolean };

// A plan read again at the end of the day takes the page away for a moment. What was open comes back with it.
let interrupted: { view: View; source?: HardSource; at: number } | undefined;
function resume() {
  const last = interrupted;
  interrupted = undefined;
  return last && Date.now() - last.at < 15_000 ? last : undefined;
}

/** `hold`: a card session is about to start, and it comes first. */
export function useHard(plan: Plan, hold = false) {
  const { collectionVersion, prefs, patchPrefsFromLatest } = useApp();
  const { showToast } = useToast();
  const source = useMemo(() => optionalRead(loadHard), [collectionVersion, plan.day]);
  const data = useOptional(hold ? undefined : source, true);
  // Every sync reads the cards again. Until then the last ones serve.
  const [before] = useState(resume);
  const kept = useRef(before?.source);
  if (data?.value) kept.current = data.value;
  const value = data?.value ?? kept.current;
  const [view, setView] = useState(before?.view);
  const shown = useRef(view);
  shown.current = view;
  useEffect(() => () => {
    // Leaving for another page changes the address first. That is the end of it.
    if (shown.current && /^#\/jlpt(\?|$)/.test(window.location.hash)) interrupted = { view: shown.current, source: kept.current, at: Date.now() };
  }, []);
  // This sitting knows its marks at once, also when they could not be saved.
  const [made, setMade] = useState<Practised>();
  const seen = useMemo(() => value ? { ...practised(value, prefs), ...(made?.stamp === value.stamp && made.at) } : {}, [value, prefs, made]);
  const today = value ? value.cards.filter(card => seen[card.id]?.[0] === plan.day).length : 0;
  const total = value?.cards.length ?? 0;
  const size = Math.min(practiceSize, total);

  function practise() {
    if (value && size) setView({ round: startRound(pickRound(value, seen, Date.now())), turn: 0, shown: false });
  }
  function answer(known: boolean) {
    if (!view || !('round' in view) || !view.shown || !value) return;
    const card = view.round.queue[0];
    if (!card) return;
    if (known) {
      const now = Date.now();
      setMade(last => ({ stamp: value.stamp, at: { ...(last?.stamp === value.stamp && last.at), [card.id]: [plan.day, now] } }));
      void patchPrefsFromLatest(latest => mark(value, latest, card.id, plan.day, now)).then(saved => { if (!saved) showToast(copy.unsaved, 'error'); });
    }
    setView({ round: answerRound(view.round, known), turn: view.turn + 1, shown: false });
  }
  function skip() {
    if (!view || !('round' in view)) return;
    const round = skipRound(view.round);
    setView(round.size ? { round, turn: view.turn + 1, shown: false } : undefined);
  }
  return { failed: !value && !!data?.failed, retry: source.retry, cards: value?.cards ?? [], seen, day: plan.day, today, total, size,
    view, setView, practise, answer, skip, show: () => setView(v => v && 'round' in v ? { ...v, shown: true } : v), close: () => setView(undefined) };
}
type Hard = ReturnType<typeof useHard>;

export function HardTask({ hard }: { hard: Hard }) {
  const { today, total, size } = hard;
  if (hard.failed) return <li className="jlpt-task"><InlineRetry message={copy.failed} retry={hard.retry} /></li>;
  if (!total) return null;
  const done = today >= size;
  return (
    <li className="jlpt-task jlpt-line">
      <div className="jlpt-task-name">
        <Check done={done} />
        <div>
          <h3>{copy.name}</h3>
          <div className="jlpt-muted">{done ? copy.doneToday : today ? copy.progress(total, today) : copy.gathered(total)}</div>
        </div>
      </div>
      <div className="jlpt-hard-buttons">
        <button type="button" className="amgi-btn amgi-btn-ghost" onClick={() => hard.setView({ list: true })}>{copy.list}</button>
        <button type="button" className="amgi-btn amgi-btn-secondary" aria-label={copy.name + ' ' + (done ? copy.more : copy.start)}
          onClick={hard.practise}>{done ? copy.more : copy.start}</button>
      </div>
    </li>
  );
}

interface Rendered { front: PreviewSide; back: PreviewSide; css: string }

/** The card as the deck shows it. Rendering reads only: nothing is answered. */
function useRendered(id: string | undefined, key: string) {
  const [state, setState] = useState<{ key: string; card?: Rendered; failed?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    const settle = (next: { card?: Rendered; failed?: boolean }) => { if (!controller.signal.aborted) setState({ key, ...next }); };
    void optionalDeadline(async () => {
      const rendered = await renderExistingCard(Number(id));
      const [front, back] = await Promise.all([previewSide(rendered.questionNodes, true), previewSide(rendered.answerNodes, false)]);
      // An answer cannot be typed here.
      const text = (side: PreviewSide) => ({ ...side, html: side.html.replace(/\[\[type:[^\]]*\]\]/g, '') });
      return { front: text(front), back: text(back), css: rendered.css ?? '' };
    }, controller.signal).then(card => settle({ card }), () => settle({ failed: true }));
    return () => controller.abort();
  }, [id, key, attempt]);
  const now = state?.key === key ? state : undefined;
  return { card: now?.card, failed: !!now?.failed, retry: () => { setState(undefined); setAttempt(n => n + 1); } };
}

function Card({ rendered, answer, onTap }: { rendered: ReturnType<typeof useRendered>; answer: boolean; onTap?: () => void }) {
  const { prefs, resolvedTheme } = useApp();
  const frame = useRef<CardFrameHandle>(null);
  const { card, failed, retry } = rendered;
  const { play, stop } = usePreviewSound(resolveAudioRate(prefs));
  const fontScale = resolveFontScale(prefs);
  const lineHeight = resolveLineHeight(prefs);
  useEffect(() => {
    if (!card) return;
    frame.current?.render({ side: answer ? 'answer' : 'question', html: answer ? card.back.html : card.front.html,
      ...(!answer && { preloadAnswerHtml: card.back.html }), css: card.css, theme: resolvedTheme, fontScale, lineHeight, tapToFlip: !!onTap });
  }, [card, answer, resolvedTheme, fontScale, lineHeight, !onTap]);
  useEffect(() => stop, [answer, stop]);
  if (failed) return <InlineRetry message={copy.failed} retry={retry} />;
  return (
    <div className="jlpt-hard-card">
      <CardFrame ref={frame} theme={resolvedTheme} fontScale={fontScale} lineHeight={lineHeight} title={copy.frame} onCardTap={onTap}
        onPlaySound={tag => play(card ? previewSoundUrl(tag, card.front, card.back) : null)} />
    </div>
  );
}

function List({ hard }: { hard: Hard }) {
  return <>
    <div className="jlpt-muted">{copy.why} {copy.schedule}</div>
    <ul className="jlpt-hard-list">
      {hard.cards.map(card => (
        <li key={card.id}>
          <button type="button" className="jlpt-link-row" onClick={() => hard.setView({ list: true, card })}>
            <span><strong lang="ja">{card.text}</strong>{card.reading && <span lang="ja"> {card.reading}</span>}{card.meaning && <span> · {card.meaning}</span>}</span>
            <small>{copy.days(card.days)}{hard.seen[card.id]?.[0] === hard.day && ' · ' + copy.today}</small>
          </button>
        </li>
      ))}
    </ul>
  </>;
}

export function HardSheet({ hard }: { hard: Hard }) {
  const { view } = hard;
  const round = view && 'round' in view ? view : undefined;
  const open = view && 'list' in view ? view.card : undefined;
  const item = round?.round.queue[0];
  // A tap this soon was aimed at what was here before: the second half of a double tap.
  const since = useRef(0);
  const key = !view ? '' : round ? round.turn + '/' + round.shown : open?.id ?? 'list';
  const steady = (act: () => void) => () => { if (performance.now() - since.current >= SETTLE_MS) act(); };
  const rendered = useRendered(item?.id ?? open?.id, round ? 'turn ' + round.turn + ' ' + item?.id : 'card ' + open?.id);
  useLayoutEffect(() => { since.current = performance.now(); }, [key, rendered.failed]);
  const main = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (round) main.current?.focus({ preventScroll: true }); }, [key, rendered.card, rendered.failed]);
  // The list comes back where it was left.
  const top = useRef<HTMLDivElement>(null);
  const left = useRef(0);
  useLayoutEffect(() => {
    const box = top.current?.parentElement;
    if (!box) return;
    if (open || round) box.scrollTop = 0;
    else if (view) box.scrollTop = left.current;
    if (!view || round) left.current = 0;
  }, [open, !view, round?.turn]);
  if (!view) return null;
  const cleared = round?.round.cleared.length ?? 0;
  const button = (label: string, act: () => void, look: string, first = false, disabled = false) =>
    <button disabled={disabled} ref={first ? main : undefined} type="button" className={'amgi-btn amgi-btn-' + look} onClick={steady(act)}
      onKeyDown={event => { if (event.repeat) event.preventDefault(); }}>{label}</button>;
  const footer = !round ? open ? button(copy.back, () => hard.setView({ list: true }), 'secondary')
    : <button type="button" className="amgi-btn amgi-btn-blue" onClick={steady(hard.practise)}>{hard.today >= hard.size ? copy.more : copy.start}</button>
    : !item ? <>{button(hard.total > practiceSize ? copy.next(hard.size) : copy.more, hard.practise, 'secondary')}{button(copy.close, hard.close, 'primary', true)}</>
    : rendered.failed ? button(copy.skip, hard.skip, 'secondary', true)
    : round.shown ? <div className="jlpt-hard-answers">{button(copy.missed, () => hard.answer(false), 'secondary', false, !rendered.card)}{button(copy.known, () => hard.answer(true), 'blue', true, !rendered.card)}</div>
    : button(copy.show, hard.show, 'blue', true, !rendered.card);
  return (
    <SheetOrDialog open title={copy.name} footer={footer}
      onClose={steady(open ? () => hard.setView({ list: true }) : hard.close)}>
      <div ref={top} className="jlpt-section" onClickCapture={() => { if (!round && !open) left.current = top.current?.parentElement?.scrollTop ?? 0; }}>
        {round ? item ? <>
          <div className="jlpt-line jlpt-muted tabular">
            <span aria-live="polite">{copy.count(cleared, round.round.size)}</span>
            {round.round.again.includes(item.id) && <span>{copy.again}</span>}
          </div>
          <Card key={round.turn} rendered={rendered} answer={round.shown} onTap={round.shown || !rendered.card ? undefined : steady(hard.show)} />
        </> : (
          <div className="jlpt-drill-end" role="status">
            <strong>{copy.end(cleared)}</strong>
            {hard.total >= 2 * practiceSize && <div>{copy.rested}</div>}
            <div className="jlpt-muted">{copy.schedule}</div>
          </div>
        ) : open ? <><div className="jlpt-muted">{copy.days(open.days)}</div><Card key={open.id} rendered={rendered} answer /></> : <List hard={hard} />}
      </div>
    </SheetOrDialog>
  );
}
