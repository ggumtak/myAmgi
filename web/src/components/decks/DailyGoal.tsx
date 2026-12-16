import type { ReactNode } from 'react';
import type { DailyGoalPref } from '../../studyPrefs';
import { IconChevronRight, IconEdit, IconTarget, type HomeStreak } from '../../ui';
import { useStudyGame } from '../../gameGate';
import { StreakWeek } from '../../ui/StreakWeek';
import { computeDailyGoalProgress, formatEstimatedMinutesKo } from './deckListLogic';

interface DailyGoalProps {
  goal: DailyGoalPref;
  streak: HomeStreak | null;
  due: number;
  pace: number | null;
  startAction?: ReactNode;
  onEdit: () => void;
  onStreak: () => void;
}

export function DailyGoal({ goal, streak, due, pace, startAction, onEdit, onStreak }: DailyGoalProps) {
  const game = useStudyGame();
  const count = streak?.todayCount ?? 0;
  const progress = computeDailyGoalProgress(count, due, goal);
  const allClear = due === 0 && count > 0;
  const estimate = formatEstimatedMinutesKo(Math.min(progress.remainingForGoal, due), pace);
  // The total includes all decks. A fixed goal and the deck on the start button can both be smaller.
  const title = due > 0 ? due.toLocaleString() + '장 남았어요'
    : progress.done ? '오늘 목표 달성!'
    : allClear ? '예정 카드 완료!' : '오늘은 쉬는 날';
  const detail = !streak ? '학습 기록을 불러오지 못했어요'
    : progress.restDay ? '지금 학습할 카드가 없어요'
    : progress.done ? (due ? '목표 달성 · ' : '오늘 ') + count.toLocaleString() + '장 완료'
    : (goal.mode === 'cards' ? '목표 ' : '') + count.toLocaleString() + ' / '
      + progress.target.toLocaleString() + '장 완료' + (estimate ? ' · ' + estimate : '');

  return (
    <section className="amgi-daily" aria-label="오늘의 학습">
      <button
        type="button"
        className="amgi-home-goal"
        onClick={onEdit}
        aria-label={title + '. ' + detail + '. 목표 설정'}
      >
        {game && <game.GoalArt celebrate={progress.done || allClear} />}
        <span className="amgi-goal-copy tabular">
          <span className="amgi-goal-edit"><IconTarget size={17} />오늘의 목표<IconEdit size={14} /></span>
          <strong>{due > 0 ? <><b>{due.toLocaleString()}장</b> 남았어요</> : title}</strong>
          <span className="amgi-goal-detail">{detail}</span>
          {streak && !progress.restDay && (
            <span className="amgi-progress" aria-hidden="true">
              <span className="amgi-progress-fill" style={{ width: (progress.value * 100) + '%' }} />
            </span>
          )}
        </span>
      </button>
      {startAction && <div className="amgi-goal-action">{startAction}</div>}
      {streak && (
        <button className="amgi-week-link" type="button" onClick={onStreak}>
          <span className="amgi-week-heading">
            {game ? <game.WeekHeading streak={streak} due={due} /> : <strong>최근 7일 학습 기록</strong>}
            <span>기록 보기<IconChevronRight size={15} /></span>
          </span>
          <StreakWeek days={streak.weekDays} />
        </button>
      )}
    </section>
  );
}
