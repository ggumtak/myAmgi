import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { GameContext, studyGameLoader } from '../../gameGate';
import { computeHomeStreakMetrics } from '../decks/deckListLogic';
import { StudyBuddy } from '../../ui/StudyBuddy';
import { FriendAlbum, Wardrobe } from './FriendAlbum';
import { FriendArt, preloadFriend } from './FriendArt';
import { BatchResults, MeetingReward } from './FriendRewards';
import { FRIENDS, FRIEND_DATA, OUTFITS, type Friend } from './friends';
import { hatchEggs, type Companion } from './hatching';

const { app } = vi.hoisted(() => ({ app: { prefs: {} as Record<string, unknown>, resolvedTheme: 'eink', info: {} } }));
vi.mock('../../context/AppContext', () => ({ useApp: () => app }));

const day = '2026-12-16';
const basic = (friend: Friend): Companion => ({ friend, crowned: false });

describe('collectible screens', () => {
  it('lists only friends already met, without placeholder slots or collection targets', () => {
    const render=(album:Parameters<typeof FriendAlbum>[0]['album'])=>renderToStaticMarkup(
      <FriendAlbum album={album} busy={false} companion={basic} select={() => {}} />);
    const empty=render({});
    expect(empty).not.toMatch(/is-missing|data-friend=|amgi-album-group|\/friends\//);
    const list=render({토끼:[day]});
    expect(list).toContain('data-friend="토끼"');
    expect(list.match(/class="amgi-album-group"/g)).toHaveLength(1);
    for (const f of FRIENDS.filter(f=>f!=='토끼')) {
      expect(list).not.toContain(`${FRIEND_DATA[f].grade} · ${f}`);
    }
    expect(list).not.toMatch(/확정|확률|%|짝꿍|새김콩|생산력|is-missing|\d+\s*\/\s*\d+/);
  });

  it('offers only wearable looks with no countdowns or preview requests for other looks', () => {
    const wardrobe = renderToStaticMarkup(<Wardrobe companion={basic('토끼')} count={OUTFITS[0].at} days={1}
      busy={false} change={() => {}} />);
    expect(wardrobe).not.toMatch(/앞으로|더 만나면|왕관|잠김|disabled/);
    expect(wardrobe).toContain('bunny-wear-ribbon.webp');
    expect(wardrobe).not.toMatch(/bunny-(star|wear-(hat|wings|scarf|cape))/);
  });

  it('layers clothes on the still even while waving and uses them at home', () => {
    for (const friend of FRIENDS) {
      const { file } = FRIEND_DATA[friend];
      for (const { id } of OUTFITS) {
        const dressed = renderToStaticMarkup(<FriendArt friend={friend} outfit={id} play lazy />);
        expect(dressed).toContain(`${file}.webp`);
        expect(dressed).toContain(`${file}-wear-${id}.webp`);
        expect(dressed.match(/loading="lazy"/g)).toHaveLength(2);
        expect(dressed).not.toMatch(/-wave\.webp|-star\.webp/);
      }
    }
    app.prefs = { 'friends.home': { friend: '개구리', crowned: false }, 'friends.album': { 개구리: [day] },
      'friends.draws': { 개구리: 8 }, 'friends.outfits': { 개구리: 'wings' } };
    const home = renderToStaticMarkup(<StudyBuddy celebrate />);
    expect(home).toContain('frog-wear-wings.webp');
    expect(home).not.toContain('-wave.webp');
  });

  it.each([10, 30])('shows only egg progress before opening egg %i, including on the result screen', async k => {
    const game = (await studyGameLoader({ flavor: 'pro', eink: false, profileProtocol: 2 })!()).createGame(vi.fn(), vi.fn());
    const streak = computeHomeStreakMetrics({}, 4, 0);
    app.prefs = { 'room.start': day, 'room.day': day, 'friends.hatched': k - 1,
      'room.wallet': { coins: 19, earned: 80, work: k * 20, at: k * 20 } };
    for (const placement of ['home', 'review', 'result'] as const) {
      const markup = renderToStaticMarkup(
        <GameContext.Provider value={game}>
          <game.Button placement={placement} streak={streak} />
        </GameContext.Provider>);
      expect(markup).toContain('다음 알까지 10장');
      expect(markup).toContain('황금알 깨기');
      expect(markup).not.toMatch(/확정|확률|특별|전설|새김콩|생산력|수입/);
    }
  });

  it('preloads only the still layers of the upcoming friend', () => {
    function Preview({ look }: { look: Companion }) {
      preloadFriend(look);
      return null;
    }
    const crowned = renderToStaticMarkup(<Preview look={{ friend: '토끼', crowned: true }} />);
    expect(crowned).toContain('bunny-star.webp');
    expect(crowned.match(/rel="preload"/g)).toHaveLength(1);
    const dressed = renderToStaticMarkup(<Preview look={{ ...basic('토끼'), outfit: 'cape' }} />);
    expect(dressed).toContain('bunny.webp');
    expect(dressed).toContain('bunny-wear-cape.webp');
    expect(dressed.match(/rel="preload"/g)).toHaveLength(2);
    expect(crowned + dressed).not.toMatch(/-wave\.webp/);
  });

  it('sorts fresh friends first, highest grade first within each group, without changing the saved order', () => {
    const { result } = hatchEggs({ 'friends.album': { 개구리: [day] } }, day, day, 1, 30);
    const before = structuredClone(result);
    const list = renderToStaticMarkup(<BatchResults result={result} companion={basic} select={() => {}} />);
    expect(list).toMatch(/전설.*특별.*드묾.*흔함/);
    expect(list).toMatch(/새 친구!.*data-friend="개구리"/);
    expect(list).toContain('<b>황금알');
    expect(result).toEqual(before);
    const repeated = { friend: '토끼' as const, previous: 4, count: 1, first: false, unlocked: false, golden: 0 };
    const reward = renderToStaticMarkup(<MeetingReward meeting={repeated} />);
    expect(reward).toContain('5번째 만남');
    expect(reward).not.toMatch(/새 친구|생산력|수입|새김콩/);
    expect(renderToStaticMarkup(<MeetingReward meeting={{ ...repeated, unlocked: true }} />)).toContain('왕관 완성!');
    expect(renderToStaticMarkup(<MeetingReward meeting={{ ...repeated, count: 4 }} />)).toContain('망토·날개 열림');
  });
});
