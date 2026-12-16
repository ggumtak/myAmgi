import { IconAward, IconFlame, IconFlameFilled, type HomeStreak } from '../ui';
import { StudyBuddy } from '../ui/StudyBuddy';
import { HatchFriends } from '../components/study/HatchFriends';
import { createStudyGame } from '../components/study/studyGame';
import { STREAK_BADGES, streakNudge } from '../components/study/streak';
import { Combo, retryLabel, createFeedback, feedbackSettings } from './feedback';
import './game.css';

// Register new game UI (including any future tab) here, never in the shared import graph.
export function createGame(...args: Parameters<typeof createStudyGame>) {
  return {
    ...createStudyGame(...args),
    Button: HatchFriends, Companion: StudyBuddy, GoalArt, WeekHeading, Badges,
    Flame: IconFlame, FlameFilled: IconFlameFilled, Combo, retryLabel, createFeedback, feedbackSettings,
    soundTitle: '소리 · 피드백', soundKeywords: '효과음 진동',
    settingsLabel: '설정과 도감', backupLabel: '설정·도감', albumLabel: '수집 도감',
  };
}

function GoalArt({ celebrate }: { celebrate: boolean }) {
  return (
    <>
      <span className="amgi-goal-scenery" aria-hidden="true">
        <svg viewBox="0 0 340 145" preserveAspectRatio="none">
          <path fill="var(--sky-cloud)" d="M136 45q0-9 12-9 7-27 29-5 15-3 16 14zM285 27q4-7 13-6 9-21 23-4 10 0 11 10z" />
          <path fill="var(--hill-back)" d="M25 145Q98 131 144 115T228 107Q311 72 340 83V145Z" />
          <path fill="var(--hill-front)" d="M0 145Q107 123 174 132T272 121Q325 101 340 105V145Z" />
        </svg>
      </span>
      <StudyBuddy celebrate={celebrate} />
    </>
  );
}

function WeekHeading({ streak, due }: { streak: HomeStreak; due: number }) {
  return <><IconAward size={19} /><strong>{streakNudge(streak, due > 0)}</strong></>;
}

function Badges({ streak }: { streak: HomeStreak }) {
  return (
    <>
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
    </>
  );
}
