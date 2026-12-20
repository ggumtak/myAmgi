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
  return <p className="amgi-home-answers tabular">{copy['home.answers'](today.answerCount, answerDuration(today.answerMillis))}</p>;
}

// 18초 · 12분 5초 · 1시간 15분 (copy rule from the copywriter).
export function answerDuration(ms: number) {
  const total = Math.floor(ms / 1000);
  if (total < 60) return `${total}초`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return total % 60 ? `${minutes}분 ${total % 60}초` : `${minutes}분`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours}시간 ${minutes % 60}분` : `${hours}시간`;
}
