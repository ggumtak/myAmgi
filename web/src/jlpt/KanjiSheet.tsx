import { Children, cloneElement, createContext, isValidElement, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SheetOrDialog } from '../ui';
import { resolveVoice } from '../audio/voice';
import { gloss, linkedWords } from './earData';
import { InlineRetry } from './InlineRetry';
import { optionalRead } from './optionalRead';
import type { Level } from './settings';
import { useOptional } from './usePlan';

const Kanji = createContext<{ open: (glyph: string) => void; active: boolean } | null>(null);
export function useKanjiOpen() { return useContext(Kanji)?.active; }

export function KanjiProvider({ level, children }: { level: Level; children: ReactNode }) {
  const [glyph, setGlyph] = useState('');
  return <Kanji.Provider value={{ open: setGlyph, active: !!glyph }}>
    {children}
    {glyph && <KanjiSheet level={level} glyph={glyph} close={() => setGlyph('')} />}
  </Kanji.Provider>;
}

// Only traverse the inert renderer's output. Keep ruby annotations intact.
export function KanjiText({ children }: { children: ReactNode }) {
  const sheet = useContext(Kanji);
  if (!sheet) return children;
  const { open } = sheet;
  function link(nodes: ReactNode): ReactNode {
    return Children.map(nodes, node => {
      if (typeof node === 'string') {
        return node.split(/(\p{Unified_Ideograph})/gu).map((part, i) => i % 2
          ? <button className="jlpt-glyph" type="button" key={i}
              onClick={() => open(part.normalize('NFKC'))}>{part}</button> : part);
      }
      return isValidElement<{ children?: ReactNode }>(node) && node.type !== 'rt' && node.props.children
        ? cloneElement(node, {}, link(node.props.children)) : node;
    });
  }
  return <>{link(children)}</>;
}

function KanjiSheet({ glyph, level, close }: { glyph: string; level: Level; close: () => void }) {
  const sources = useMemo(() => ({
    gloss: optionalRead(s => gloss(glyph, s)), words: optionalRead(s => linkedWords(level, glyph, s)),
  }), [glyph, level]);
  const label = useOptional(sources.gloss);
  const words = useOptional(sources.words);
  const playing = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => { playing.current?.pause(); }, []);
  function play(file?: string) {
    const voice = resolveVoice(file);
    if (!voice) return;
    playing.current?.pause();
    const audio = new Audio(voice.url);
    playing.current = audio;
    void audio.play().catch(() => {});
  }
  return <SheetOrDialog open title="한자와 단어" onClose={close}>
    <div className="jlpt-section jlpt-links">
      <div className="jlpt-line"><strong lang="ja">{glyph}</strong>{label?.value}</div>
      {label?.failed && <InlineRetry message="훈음을 불러오지 못했어요." retry={sources.gloss.retry} />}
      {words?.failed && <InlineRetry message="단어를 불러오지 못했어요." retry={sources.words.retry} />}
      {words?.value?.length === 0 && <div className="jlpt-muted">목표 범위에 이 한자가 들어간 단어가 없어요.</div>}
      {words?.value?.map(([reading, list]) => <section key={reading}>
        {reading ? <h3 lang="ja">{reading}</h3> : words.value!.length > 1 && <h3>그 밖의 단어</h3>}
        {list.map(item => <button type="button" key={item.id} className="jlpt-link-row"
          disabled={!item.audio} onClick={() => play(item.audio)}>
          <span lang="ja"><strong>{item.word}</strong> {item.reading}</span>
          <small>{item.started ? '공부한 단어' : '앞으로 배울 단어'} {item.audio && '▶'}</small>
          <span>{item.meaning}</span>
        </button>)}
      </section>)}
    </div>
  </SheetOrDialog>;
}
