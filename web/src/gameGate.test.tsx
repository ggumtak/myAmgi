import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameContext, studyGameLoader, type StudyGame } from './gameGate';
import { DailyGoal } from './components/decks/DailyGoal';
import { computeHomeStreakMetrics } from './components/decks/deckListLogic';
import { StreakDetails } from './components/study/StreakDetails';
import { StudyQuickSettingsSheet } from './components/study/StudyQuickSettingsSheet';
import OfflineTransfer from './components/settings/OfflineTransfer';
import { host } from './host';
import { Rating } from './anki';
import { SessionProgress } from './components/study/sessionProgress';
import * as effects from './ui/soundEffects';

const streak = computeHomeStreakMetrics({ '-1': { learn: 2 }, '0': { young: 3 } }, 4, 3);
const pro = { flavor: 'pro', eink: false };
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
  it('updates the egg display between checkpoints without publishing a profile or calling the host', async () => {
    const save = vi.fn(), publish = vi.fn(), listener = vi.fn();
    const get = vi.spyOn(host, 'prefsGet');
    const make = (await studyGameLoader(pro)!()).createGame;
    const first = make(save, publish);
    const other = make(save, publish);
    const before = first.progress.read();
    const stop = first.progress.subscribe(listener);
    first.answered();
    expect(before).toEqual({ pending: 0, unavailable: false });
    expect(first.progress.read().pending).toBe(1);
    expect(first.progress.read()).toBe(first.progress.read());
    stop();
    first.answered();
    expect(first.progress.read().pending).toBe(2);
    expect(other.progress.read().pending).toBe(0);
    expect(listener).toHaveBeenCalledTimes(1);
    for (const action of [save, publish, get]) expect(action).not.toHaveBeenCalled();
  });

  it.each([
    null, { flavor: 'pro' }, { flavor: 'comet', eink: true }, { flavor: 'comet', eink: false },
    { flavor: 'pro', eink: true },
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
    expect(html).toContain('진동 피드백');
    expect(html).not.toContain('-wave.webp');
    expect(game.feedbackSettings(prefs, true).every(row => !row.checked)).toBe(true);
    expect(game.feedbackSettings(prefs, false).every(row => row.checked)).toBe(true);
    expect(render(<game.Button placement="home" streak={streak} />)).toContain('오늘의 친구');
  });

  it('keeps Pro milestones after accepted answers, including sounds, haptics and completion', async () => {
    game = (await studyGameLoader(pro)!()).createGame(vi.fn(), vi.fn());
    const sound = vi.spyOn(effects, 'playStudySound').mockImplementation(() => {});
    const haptic = vi.spyOn(effects, 'triggerHaptic').mockImplementation(() => {});
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    const show = vi.fn();
    const feedback = game.createFeedback(() => ({ prefs, isEink: false }), show);
    const session = new SessionProgress();
    for (let i = 0; i < 4; ++i) session.record(i, true);
    const accepted = feedback.prepare(session, null, 5, Rating.GOOD, 'good', {});
    expect(show).not.toHaveBeenCalled();
    expect(sound).not.toHaveBeenCalled();
    expect(haptic).not.toHaveBeenCalled();
    accepted();
    feedback.dispose();
    expect(render(show.mock.calls[0][0])).toContain('5연속 정답!');
    expect(sound).toHaveBeenCalledWith('milestone', { enabled: true });
    expect(haptic).toHaveBeenCalledWith('milestone', true);
    expect(render(feedback.complete())).toContain('amgi-study-burst');
    expect(sound).toHaveBeenLastCalledWith('complete', { enabled: true });
    expect(haptic).toHaveBeenLastCalledWith('complete', true);
  });
});
