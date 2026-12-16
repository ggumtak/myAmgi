import { lazy, memo } from 'react';
import type { IconProps } from '../ui/Icons';
import { IconAward, IconFlame, IconFlameFilled, type HomeStreak } from '../ui';
import { StudyBuddy } from '../ui/StudyBuddy';
import { HatchFriends } from '../components/study/HatchFriends';
import { createStudyGame, type Writer } from '../components/study/studyGame';
import type { HostPrefs } from '../host';
import { createProgress } from './progress';
import { STREAK_BADGES, streakNudge } from '../components/study/streak';
import { Combo, retryLabel, createFeedback, feedbackSettings } from './feedback';
import './game.css';

const Button = memo(HatchFriends);
const tab = {
  id: 'extension' as const, label: '동물키우기', hash: '#/animals', shell: 'with-friends',
  icon: BookFriend, View: lazy(() => import('./world/View')),
};

function BookFriend({ size = 24, strokeWidth = 2, ...rest }: IconProps) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
    <path d="M5 12V9C1 5 7 1 9 5q3-1 6 0c2-4 8 0 4 4v3M12 14c-3-2-6.6-2.5-10-2v8c3.4-.5 7 0 10 2 3-2 6.6-2.5 10-2v-8c-3.4-.5-7 0-10 2v8M9 9v.5m6-.5v.5"/>
  </svg>;
}

function navigation() {
  let guard: ((url: string) => boolean) | undefined;
  return {
    ...tab,
    canLeave: (url: string) => guard?.(url) ?? true,
    onLeave(next: typeof guard) {
      guard = next;
      return () => { if (guard === next) guard = undefined; };
    },
  };
}

export function createGame(save: Writer, publishPrefs: (prefs: HostPrefs) => void, reload?: () => void) {
  const { notify, progress } = createProgress();
  return {
    ...createStudyGame(save, notify, publishPrefs, reload), progress,
    tab: navigation(), Button, Companion: StudyBuddy, GoalArt, WeekHeading, Badges,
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
