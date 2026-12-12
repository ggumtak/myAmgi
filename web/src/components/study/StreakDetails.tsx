import { IconAward, IconFlameFilled, type HomeStreak } from '../../ui';
import { StreakWeek } from '../../ui/StreakWeek';
import { StudyReminderSettings } from '../settings/StudyReminderSettings';
import { STREAK_BADGES } from './streak';

export function StreakDetails({ streak }: { streak: HomeStreak }) {
  const hour = streak.rolloverHour;
  return (
    <div className="amgi-stack">
      <div className="amgi-streak-hub-hero">
        <div className="amgi-streak-hub-summary">
          <span className="amgi-streak-hub-icon"><IconFlameFilled size={32} /></span>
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
      <div className="amgi-badge-log">
        <h3>연속 학습 배지<span>최근 1년 최장 {streak.bestDays}{streak.bestCapped ? '+' : ''}일</span></h3>
        <div className="amgi-streak-badges">
          {STREAK_BADGES.map(day => {
            const earned = day <= streak.bestDays;
            return (
              <span key={day} role="img" className={earned ? 'is-earned' : ''}
                aria-label={day + '일 연속 ' + (earned ? '달성' : '미달성')}>
                <IconAward size={25} />{day}일
              </span>
            );
          })}
        </div>
        <p>매일 {hour}시부터 한 장만 채점해도 연속 기록이 쌓여요. ‘다시’도 포함돼요.</p>
      </div>
      <StudyReminderSettings />
    </div>
  );
}
