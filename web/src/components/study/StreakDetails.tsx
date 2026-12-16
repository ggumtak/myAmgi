import type { HomeStreak } from '../../ui';
import { useStudyGame } from '../../gameGate';
import { StreakWeek } from '../../ui/StreakWeek';
import { StudyReminderSettings } from '../settings/StudyReminderSettings';

export function StreakDetails({ streak }: { streak: HomeStreak }) {
  const game = useStudyGame();
  const hour = streak.rolloverHour;
  return (
    <div className="amgi-stack">
      <div className="amgi-streak-hub-hero">
        <div className="amgi-streak-hub-summary">
          {game && <span className="amgi-streak-hub-icon"><game.FlameFilled size={32} /></span>}
          <span>
            <strong className="amgi-streak-hub-days tabular">
              {streak.days ? streak.days + (streak.capped ? '+' : '') + '일 연속 학습' : '오늘부터 시작해요'}
            </strong>
            <span className="amgi-streak-hub-sub">
              {streak.studiedToday ? '오늘 ' + streak.todayCount.toLocaleString() + '장 완료' : '오늘은 아직 학습 전이에요'}
            </span>
          </span>
        </div>
        <StreakWeek days={streak.weekDays} showCounts />
      </div>
      <div className="amgi-streak-record">
        {game ? <game.Badges streak={streak} /> : (
          <h3>최근 1년 최장 연속 학습 {streak.bestDays}{streak.bestCapped ? '+' : ''}일</h3>
        )}
        <p>매일 {hour}시부터 한 장만 채점해도 연속 기록이 쌓여요. ‘다시’도 포함돼요.</p>
      </div>
      <StudyReminderSettings />
    </div>
  );
}
