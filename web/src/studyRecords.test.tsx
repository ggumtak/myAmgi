import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DailyGoal } from './components/decks/DailyGoal';
import { computeHomeStreakMetrics } from './components/decks/deckListLogic';
import { StreakDetails } from './components/study/StreakDetails';
import { StudyQuickSettingsSheet } from './components/study/StudyQuickSettingsSheet';
import OfflineTransfer from './components/settings/OfflineTransfer';
import { host } from './host';

const streak = computeHomeStreakMetrics({ '-1': { learn: 2 }, '0': { young: 3 } }, 4, 3);
let resolvedTheme = 'light';
const prefs = new Proxy({ 'study.soundEffects': true, 'study.haptics': true }, {
  get(target, key) {
    if (/^(friends\.|room\.|study\.(soundEffects|haptics))/.test(String(key))) {
      throw Error('Unexpected game preference read: ' + String(key));
    }
    return Reflect.get(target, key);
  },
});

vi.mock('./context/AppContext', () => ({
  useApp: () => ({ prefs, resolvedTheme }),
}));

function screens() {
  return renderToStaticMarkup(<>
    <DailyGoal goal={{ mode: 'allDue', targetCards: 0 }} streak={streak} due={10} pace={null}
      onEdit={vi.fn()} onStreak={vi.fn()} />
    <StreakDetails streak={streak} />
    <StudyQuickSettingsSheet open onClose={vi.fn()} />
    <OfflineTransfer formatDate={String} formatSize={String} />
  </>);
}

afterEach(() => {
  resolvedTheme = 'light';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('study records', () => {
  it('shows plain streaks, goal and audio settings without reading the old profile', () => {
    const get = vi.spyOn(host, 'prefsGet');
    const set = vi.spyOn(host, 'prefsSet');
    for (resolvedTheme of ['light', 'dark', 'eink']) {
      const html = screens();
      expect(html).toContain('오늘의 목표');
      expect(html).toContain('최근 7일 학습 기록');
      expect(html).toContain('2일 연속 학습');
      expect(html).toContain('최근 1년 최장 연속 학습 2일');
      expect(html).toContain('오디오 자동 재생');
      expect(html).not.toMatch(/friends\/|amgi-buddy|친구|도감|배지|효과음|진동|황금알|미달성/);
    }
    expect(get).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });
});
