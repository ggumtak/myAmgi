import type { StreakDayPoint } from './homeStreak';
import { IconCheck, IconFlameFilled } from './Icons';

export function StreakWeek({ days, showCounts = false }: { days: StreakDayPoint[]; showCounts?: boolean }) {
  return (
    <span className="amgi-streak-week">
      {days.map(({ label, count, isToday }) => {
        const title = (isToday ? '오늘' : label + '요일') + ' ' + count.toLocaleString() + '장';
        return (
          <span
            key={label}
            className={['amgi-streak-day', count > 0 && 'is-done', isToday && 'is-today'].filter(Boolean).join(' ')}
            title={title}
            role="img"
            aria-label={title}
          >
            <span className="amgi-streak-day-label">{isToday ? '오늘' : label}</span>
            <span className="amgi-streak-dot" aria-hidden="true">
              {count > 0 ? (isToday ? <IconFlameFilled size={18} /> : <IconCheck size={17} strokeWidth={3.4} />) : '·'}
            </span>
            {showCounts && <span className="amgi-day-count tabular">{count || '–'}</span>}
          </span>
        );
      })}
    </span>
  );
}
