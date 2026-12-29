import { copy } from '../../copy/remaining';
import type { ReactNode } from 'react';
import type { DailyGoalPref } from '../../studyPrefs';
import { IconChevronRight, IconEdit, IconTarget, type HomeStreak } from '../../ui';
import { useStudyGame } from '../../gameGate';
import { StreakWeek } from '../../ui/StreakWeek';
import { computeDailyGoalProgress, formatEstimatedMinutesKo } from './deckListLogic';

interface DailyGoalProps {
  goal: DailyGoalPref;
  streak: HomeStreak | null;
  /** The week is still being read. Its space is kept so the buttons below do not move. */
  pending?: boolean;
  /** The week shown is from before a refresh. Its details have nothing to show yet. */
  held?: boolean;
  /** Undefined while today's portion is still being read, so that the whole backlog never shows first. */
  due?: number;
  pace: number | null;
  startAction?: ReactNode;
  /** Which decks the number covers, beside a card that counts a part of them. */
  scope?: string;
  onEdit: () => void;
  onStreak: () => void;
}

const blankWeek = [...'월화수목금토일'].map(label => ({ label, count: 0, isToday: false }));

export function DailyGoal({ goal, streak, pending = false, held = false, due: known, pace, startAction, scope, onEdit, onStreak }: DailyGoalProps) {
  const game = useStudyGame();
  const count = streak?.todayCount ?? 0;
  const due = known ?? 0;
  const progress = computeDailyGoalProgress(count, due, goal);
  const allClear = known === 0 && count > 0;
  const estimate = formatEstimatedMinutesKo(Math.min(progress.remainingForGoal, due), pace);
  // The total includes all decks. A fixed goal and the deck on the start button can both be smaller.
  const title = known === undefined ? copy['home.scheduledWait'] : copy['home.scheduled'](due);
  const weekWaiting = !streak && pending;
  const waiting = weekWaiting || known === undefined;
  const detail = !streak && !waiting ? ''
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
        aria-label={[scope, title, !waiting && detail, '목표 설정'].filter(Boolean).join('. ')}
      >
        {game && <game.GoalArt celebrate={known !== undefined && (progress.done || allClear)} />}
        <span className="amgi-goal-copy tabular">
          <span className="amgi-goal-top">
            <span className="amgi-goal-edit"><IconTarget size={17} />오늘의 목표<IconEdit size={14} /></span>
            {scope && <span className="amgi-goal-scope">{scope}</span>}
          </span>
          <strong>{title}</strong>
          {detail && <span className="amgi-goal-detail" data-waiting={waiting || undefined}>{detail}</span>}
          {(waiting || (streak && !progress.restDay)) && (
            <span className="amgi-progress" aria-hidden="true">
              <span className="amgi-progress-fill" style={{ width: (known === undefined ? 0 : progress.value * 100) + '%' }} />
            </span>
          )}
        </span>
      </button>
      {startAction && <div className="amgi-goal-action">{startAction}</div>}
      {streak && (
        <button className="amgi-week-link" type="button" inert={held} onClick={onStreak}>
          <span className="amgi-week-heading">
            {game ? <game.WeekHeading streak={streak} due={known ?? 1} /> : <strong>최근 7일 학습 기록</strong>}
            <span>기록 보기<IconChevronRight size={15} /></span>
          </span>
          <StreakWeek days={streak.weekDays} />
        </button>
      )}
      {weekWaiting && (
        <div className="amgi-week-link" data-waiting aria-hidden="true">
          <span className="amgi-week-heading"><strong>최근 7일 학습 기록</strong><span>기록 보기<IconChevronRight size={15} /></span></span>
          <StreakWeek days={blankWeek} />
        </div>
      )}
    </section>
  );
}
