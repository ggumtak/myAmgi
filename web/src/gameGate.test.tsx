import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameContext, studyGameLoader, type StudyGame } from './gameGate';
import { DailyGoal } from './components/decks/DailyGoal';
import { computeHomeStreakMetrics } from './components/decks/deckListLogic';
import { StreakDetails } from './components/study/StreakDetails';
import { StudyQuickSettingsSheet } from './components/study/StudyQuickSettingsSheet';
import OfflineTransfer from './components/settings/OfflineTransfer';
import { host } from './host';
const streak = computeHomeStreakMetrics({ '-1': { learn: 2 }, '0': { young: 3 } }, 4, 3);
const pro = { flavor: 'pro', eink: false, profileProtocol: 2 };
let game: StudyGame | null = null;
let resolvedTheme = 'light';
const prefs = new Proxy({ 'study.soundEffects': true, 'study.haptics': true }, {
  get(target, key) {
    if (!game && /^(friends\.|room\.|study\.(soundEffects|haptics))/.test(String(key))) {
      throw Error('Unexpected game preference read: ' + String(key));
    }
    return Reflect.get(target, key);
  },
});

vi.mock('./context/AppContext', () => ({
  useApp: () => ({ prefs, resolvedTheme }),
}));

function render(children: React.ReactNode) {
  return renderToStaticMarkup(<GameContext.Provider value={game}>{children}</GameContext.Provider>);
}

function screens() {
  return render(<>
    <DailyGoal goal={{ mode: 'allDue', targetCards: 0 }} streak={streak} due={10} pace={null}
      onEdit={vi.fn()} onStreak={vi.fn()} />
    <StreakDetails streak={streak} />
    <StudyQuickSettingsSheet open onClose={vi.fn()} />
    <OfflineTransfer formatDate={String} formatSize={String} />
  </>);
}

afterEach(() => {
  game = null;
  resolvedTheme = 'light';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('study game boundary', () => {
  it('has no per-card interface or study feedback in the game', async () => {
    const publish = vi.fn(), read = vi.spyOn(host, 'prefsGet');
    game = (await studyGameLoader(pro)!()).createGame(publish);
    expect(game).not.toHaveProperty('answered');
    expect(game).not.toHaveProperty('createFeedback');
    expect(game.progress.read()).toEqual({ pending: 0, unavailable: false });
    expect(publish).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    null, { flavor: 'pro' }, { flavor: 'comet', eink: true }, { flavor: 'comet', eink: false },
    { flavor: 'pro', eink: true }, { flavor: 'pro', eink: false }, { ...pro, profileProtocol: 1 },
    { ...pro, flavor:'comet' }, { eink:false,profileProtocol:2 },
  ])('keeps study records without loading game code on %j', info => {
    const get = vi.spyOn(host, 'prefsGet');
    const set = vi.spyOn(host, 'prefsSet');
    expect(studyGameLoader(info)).toBeNull();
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

  it('keeps a Pro phone game available with the e-ink theme, without motion or effects', async () => {
    resolvedTheme = 'eink';
    const loading = studyGameLoader(pro)!();
    expect(screens()).not.toMatch(/friends\/|친구|도감|배지|효과음|진동|황금알/);
    game = (await loading).createGame(vi.fn(), vi.fn());
    const html = screens();
    expect(html).toContain('friends/reader.webp');
    expect(html).toContain('연속 학습 배지');
    expect(html).toContain('설정과 도감');
    expect(html).not.toContain('진동 피드백');
    expect(html).not.toContain('-wave.webp');
    expect(game.feedbackSettings(prefs, true).every(row => !row.checked)).toBe(true);
    expect(game.feedbackSettings(prefs, false).every(row => row.checked)).toBe(true);
    expect(render(<game.Button placement="home" streak={streak} />)).toContain('오늘의 친구');
  });

});
