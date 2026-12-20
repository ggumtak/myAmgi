import { copy } from '../../copy/remaining';
import type { Counts } from '../../home/snapshot';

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
            <b style={value >= 10000 ? { fontSize: `min(1em, ${145 / String(value).length}cqi)` } : undefined}>
              {value >= 10000 ? value : value.toLocaleString()}
            </b>
          </span>
        );
      })}
    </span>
  );
}
