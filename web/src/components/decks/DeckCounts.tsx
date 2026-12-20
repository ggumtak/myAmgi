import { copy } from '../../copy/remaining';
import type { Answers, Counts } from '../../home/snapshot';

const columns = [
  ['newCount', 'home.new', 'new'],
  ['learnCount', 'home.learning', 'learn'],
  ['reviewCount', 'home.review', 'review'],
] as const;

// The parent button announces the deck and all three values once.
export function DeckCounts({ counts }: { counts: Counts }) {
  return (
    <span className="amgi-deck-counts tabular" aria-hidden="true">
      {columns.map(([key, label, tone]) => {
        const value = counts[key];
        return (
          <span key={key} className={'is-' + (value ? tone : 'zero')}>
            <span>{copy[label]}</span>
            <b className={value >= 1000 ? 'long-count' : undefined}
              style={value >= 1000 ? { fontSize: `min(1em, ${145 / String(value).length}cqi)` } : undefined}>
              {value >= 1000 ? value : value.toLocaleString()}
            </b>
          </span>
        );
      })}
    </span>
  );
}

export function HomeAnswers({ today }: { today?: Answers }) {
  if (!today) return null;
  const seconds = Math.floor(today.answerMillis / 1000);
  const duration = `${Math.floor(seconds / 60)}분 ${seconds % 60}초`;
  return <p className="amgi-home-answers tabular">{copy['home.answers'](today.answerCount, duration)}</p>;
}
