import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { resolveVoice } from '../audio/voice';
import { SheetOrDialog } from '../ui';
import { localRing, mergeRing, prepareEar, requeue, syncRing, type EarItem } from './earData';
import { InlineRetry } from './InlineRetry';
import { KanjiText, useKanjiOpen } from './KanjiSheet';
import { optionalRead } from './optionalRead';
import type { Level } from './settings';
import { useOptional } from './usePlan';

type Beat = 'sentence' | 'word';
export function Ear({ level, bonus = false }: { level: Level; bonus?: boolean }) {
  const { collectionVersion, prefs, setPrefs, markLocalActivity } = useApp();
  const source = useMemo(() => optionalRead(s => prepareEar(level, prefs[localRing], s)), [level, collectionVersion]);
  const data = useOptional(source, true);
  const [queue, setQueue] = useState<EarItem[]>([]);
  const [revealed, reveal] = useState(false);
  const [blocked, block] = useState<Beat>();
  const [continuous, setContinuous] = useState(false);
  const sheet = useKanjiOpen();
  const current = useRef<{ audio?: HTMLAudioElement; timer?: number }>({});
  const writes = useRef(Promise.resolve());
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
  useEffect(() => { close(); }, [source]);
  useEffect(() => { if (sheet) { stop(); setContinuous(false); } }, [sheet]);

  function play(items: EarItem[], beat: Beat, auto: boolean): void {
    stop();
    block(undefined);
    setQueue(items);
    reveal(beat === 'word' || (items === queue && revealed && !auto));
    const first = items[0];
    if (!first) { close(); return; }
    const voice = resolveVoice(beat === 'word' ? first.audio : first.example.file);
    if (!voice) return play(items.slice(1), 'sentence', auto);
    const audio = new Audio(voice.url);
    current.current.audio = audio;
    const active = () => current.current.audio === audio;
    function skip() {
      if (active()) play(items.slice(1), 'sentence', auto);
    }
    audio.onerror = skip;
    audio.onended = () => {
      if (!active() || !auto) return;
      current.current.timer = window.setTimeout(() => {
        if (!active()) return;
        if (beat === 'sentence') play(items, 'word', true);
        else play(items.slice(1), 'sentence', true);
      }, beat === 'sentence' ? 2000 : 900);
    };
    void audio.play().catch(error => {
      if (!active()) return;
      if (error?.name === 'NotAllowedError') block(beat);
      else skip();
    });
  }

  function next(again: boolean) {
    const set = data?.value;
    if (again && set) {
      const ids = set.ring = mergeRing(set.ring, [item.id]);
      writes.current = writes.current.then(async () => {
        await setPrefs({ [localRing]: { stamp: set.stamp, ids } });
        await syncRing(ids);
        markLocalActivity();
      }).catch(() => { /* The local ring remains usable offline. */ });
    }
    play(requeue(queue, again), 'sentence', continuous);
  }

  if (data?.failed) return <InlineRetry message="듣기 연습을 준비하지 못했어요." retry={source.retry} />;
  const ready = data?.value?.items;
  if (!ready?.length) return null;
  return <>
    <button type="button" className="amgi-btn amgi-btn-secondary jlpt-ear-start"
      onClick={() => play(ready, 'sentence', false)}>{bonus ? '5분 귀로 익히기' : '귀로 익히기'}</button>
    {item && <SheetOrDialog open title="귀로 익히기" onClose={close}>
      <div className="jlpt-section jlpt-ear">
        <label><input type="checkbox" checked={continuous} onChange={e => {
          const on = e.currentTarget.checked;
          setContinuous(on);
          if (on) play(queue, 'sentence', true);
          else stop();
        }} /> 이어 듣기 · 화면을 켜 두세요</label>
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
        {revealed ? <div className="jlpt-line">
          <button type="button" className="amgi-btn amgi-btn-secondary" onClick={() => next(true)}>다시</button>
          <button type="button" className="amgi-btn amgi-btn-blue" onClick={() => next(false)}>다음</button>
        </div> : <button type="button" className="amgi-btn amgi-btn-blue" onClick={() => {
          if (continuous) play(queue, 'word', true);
          else reveal(true);
        }}>문장과 뜻 보기</button>}
      </div>
    </SheetOrDialog>}
  </>;
}
