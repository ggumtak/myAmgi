import { useEffect, useMemo, useRef, useState } from 'react';
import { collectionStamp } from '../anki/noteFields';
import { useApp } from '../context/AppContext';
import { resolveVoice } from '../audio/voice';
import { copy } from '../copy/remaining';
import { onlyInMemory } from '../pendingOperations';
import { SheetOrDialog, useToast } from '../ui';
import { useKeepAwake } from '../ui/useKeepAwake';
import { localRing, mergeRing, prepareEar, requeue, syncRing, type EarItem } from './earData';
import { InlineRetry } from './InlineRetry';
import { KanjiText, useKanjiOpen } from './KanjiSheet';
import { optionalRead } from './optionalRead';
import type { Level } from './settings';
import { useOptional } from './usePlan';

type Beat = 'sentence' | 'word';
// Only for picking other words next time. A restart forgets it.
const heard = new Set<string>();
// Words asked for again, for the collection they were heard in. Kept here because the words can be
// read again, or the screen left, before they are stored.
const tapped = { stamp: '', ids: [] as string[], unsaved: false };
onlyInMemory(() => tapped.unsaved);
export function Ear({ level, bonus = false }: { level: Level; bonus?: boolean }) {
  const { collectionVersion, prefs, setPrefs, markLocalActivity } = useApp();
  const { showToast } = useToast();
  const [round, setRound] = useState(0);
  const source = useMemo(() => optionalRead(s => prepareEar(level, prefs[localRing], s, heard)), [level, collectionVersion, round]);
  const data = useOptional(source, true);
  const [queue, setQueue] = useState<EarItem[]>([]);
  const [revealed, reveal] = useState(false);
  const [blocked, block] = useState<Beat>();
  const [continuous, setContinuous] = useState(false);
  const [total, setTotal] = useState(0);
  const [finished, finish] = useState(false);
  // Something was heard in this round, so the next one needs other words.
  const progress = useRef(false);
  useKeepAwake(continuous);
  const sheet = useKanjiOpen();
  const current = useRef<{ audio?: HTMLAudioElement; timer?: number }>({});
  const writes = useRef(Promise.resolve());
  const session = useRef<Awaited<ReturnType<typeof prepareEar>>>(undefined);
  const latest = useRef(data?.value);
  latest.current = data?.value;
  const item = queue[0];

  function stop() {
    const old = current.current;
    current.current = {};
    window.clearTimeout(old.timer);
    old.audio?.pause();
  }
  function close() {
    stop();
    setQueue([]);
    setContinuous(false);
    finish(false);
    renew();
  }
  function renew() {
    if (progress.current) setRound(n => n + 1);
    progress.current = false;
  }
  function begin(items: EarItem[]) {
    setTotal(items.length);
    finish(false);
    play(items, 'sentence', false);
  }
  function mark(id: string, again = false) {
    progress.current = true;
    if (again) heard.delete(id);
    else heard.add(id);
  }
  useEffect(() => {
    function hide() {
      if (!document.hidden) return;
      stop();
      setContinuous(false);
    }
    document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); stop(); };
  }, []);
  useEffect(() => { close(); }, [level]);
  // Every sync reads the words again. A running queue goes on unless the collection was replaced
  // or one of its words is gone.
  useEffect(() => {
    const set = data?.value;
    if (!set) return;
    if (session.current && (session.current.stamp !== set.stamp || queue.some(q => !set.started.has(q.id)))) close();
    session.current = set;
    // The ring was read before the last taps, or while they had nowhere to go.
    if (tapped.stamp === set.stamp && tapped.ids.some(id => !set.ring.includes(id))) tapped.unsaved = true;
    store();
  }, [data?.value]);
  useEffect(() => { if (sheet) { stop(); setContinuous(false); } }, [sheet]);

  // The last recording of a queue could not be played, so the sheet closes with a reason.
  function pass(items: EarItem[], auto: boolean) {
    if (items.length === 1) showToast('음성을 재생할 수 없어요. 덱 미디어를 확인해 주세요.', 'error');
    play(items.slice(1), 'sentence', auto);
  }
  function play(items: EarItem[], beat: Beat, auto: boolean): void {
    stop();
    block(undefined);
    setQueue(items);
    reveal(beat === 'word' || (items === queue && revealed && !auto));
    const first = items[0];
    if (!first) {
      if (!progress.current) return close();
      setContinuous(false);
      finish(true);
      return renew();
    }
    const voice = resolveVoice(beat === 'word' ? first.audio : first.example.file);
    if (!voice) return pass(items, auto);
    const audio = new Audio(voice.url);
    current.current.audio = audio;
    const active = () => current.current.audio === audio;
    function skip() {
      if (active()) pass(items, auto);
    }
    audio.onerror = skip;
    audio.onended = () => {
      if (!active() || !auto) return;
      current.current.timer = window.setTimeout(() => {
        if (!active()) return;
        if (beat === 'sentence') play(items, 'word', true);
        else {
          mark(first.id);
          play(items.slice(1), 'sentence', true);
        }
      }, beat === 'sentence' ? 2000 : 900);
    };
    void audio.play().catch(error => {
      if (!active()) return;
      if (error?.name === 'NotAllowedError') block(beat);
      else skip();
    });
  }

  // Only the ring read last is written, and only over the collection it came from. While the words
  // are being read again the taps wait for that ring.
  function store() {
    writes.current = writes.current.then(async () => {
      const read = latest.current;
      if (!read || !tapped.unsaved || tapped.stamp !== read.stamp || await collectionStamp() !== read.stamp) return;
      const set = latest.current;
      if (set?.stamp !== read.stamp) return;
      tapped.unsaved = false;
      const ids = set.ring = mergeRing(set.ring, tapped.ids);
      await setPrefs({ [localRing]: { stamp: set.stamp, ids } });
      await syncRing(ids);
      markLocalActivity();
    }).catch(() => { /* The local ring remains usable offline. */ });
  }

  function next(again: boolean) {
    const stamp = session.current?.stamp;
    if (again && stamp) {
      tapped.ids = mergeRing(tapped.stamp === stamp ? tapped.ids : [], [item.id]);
      tapped.stamp = stamp;
      tapped.unsaved = true;
      store();
    }
    mark(item.id, again);
    play(requeue(queue, again), 'sentence', continuous);
  }

  const ready = data?.value?.items;
  const start = data?.failed ? <InlineRetry message="듣기 연습을 준비하지 못했어요." retry={source.retry} />
    : (!!ready?.length || (data?.pending && total > 0)) && <button type="button" className="amgi-btn amgi-btn-secondary jlpt-ear-start"
      disabled={!ready?.length} onClick={() => begin(ready!)}>{bonus ? '5분 귀로 익히기' : '귀로 익히기'}</button>;
  if (!start && !item && !finished) return null;
  return <>
    {start}
    {!item && finished && <SheetOrDialog open title="귀로 익히기" onClose={close} footer={<>
      <button type="button" className="amgi-btn amgi-btn-secondary" onClick={close}>{copy['ear.finish']}</button>
      <button type="button" className="amgi-btn amgi-btn-primary" disabled={!ready?.length} onClick={() => begin(ready!)}>{copy['ear.more']}</button>
    </>}>
      <strong role="status">{copy['ear.done'](total)}</strong>
    </SheetOrDialog>}
    {item && <SheetOrDialog open title="귀로 익히기" onClose={close}>
      <div className="jlpt-section jlpt-ear">
        <div className="jlpt-muted tabular" aria-live="polite">{copy['ear.count'](total - queue.length + 1, total)}</div>
        <label><input type="checkbox" checked={continuous} onChange={e => {
          const on = e.currentTarget.checked;
          setContinuous(on);
          if (on) play(queue, 'sentence', true);
          else stop();
        }} /> {copy['ear.continuous']}</label>
        {revealed && <div className="jlpt-section jlpt-heard">
          <div lang="ja"><KanjiText>{item.example.sentence}</KanjiText></div>
          <div>{item.example.translation}</div>
          <strong lang="ja"><KanjiText>{item.word}</KanjiText> · {item.reading}</strong>
          <div>{item.meaning}</div>
        </div>}
        <div className="jlpt-line">
          <button type="button" className="amgi-btn amgi-btn-secondary" onClick={() => play(queue, 'sentence', continuous)}>
            {blocked === 'sentence' ? '문장 듣기' : '문장 다시 듣기'}
          </button>
          {revealed && <button type="button" className="amgi-btn amgi-btn-secondary"
            onClick={() => play(queue, 'word', continuous)}>단어 듣기</button>}
        </div>
        {revealed ? <>
          <div className="jlpt-line">
            <button type="button" className="amgi-btn amgi-btn-secondary" onClick={() => next(true)}>다시</button>
            <button type="button" className="amgi-btn amgi-btn-blue" onClick={() => next(false)}>다음</button>
          </div>
          <div className="jlpt-muted">{copy['ear.note']}</div>
        </> : <button type="button" className="amgi-btn amgi-btn-blue" onClick={() => {
          if (continuous) play(queue, 'word', true);
          else reveal(true);
        }}>문장과 뜻 보기</button>}
      </div>
    </SheetOrDialog>}
  </>;
}
