import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { StudyBuddy } from '../../ui/StudyBuddy';
import { FriendAlbum, Wardrobe } from './FriendAlbum';
import { FriendArt } from './FriendArt';
import { BatchResults, BeanSummary, IncomeChange, MeetingReward } from './FriendRewards';
import { FRIENDS, FRIEND_DATA, OUTFITS, type Friend } from './friends';
import { hatchEggs, type Companion } from './hatching';

const { app } = vi.hoisted(() => ({ app: { prefs: {} as Record<string, unknown>, resolvedTheme: 'eink', info: {} } }));
vi.mock('../../context/AppContext', () => ({ useApp: () => app }));

const day = '2026-12-16';
const basic = (friend: Friend): Companion => ({ friend, crowned: false });

describe('collectible screens', () => {
  it('keeps all names and abilities public without mounting offscreen images up front', () => {
    const list = renderToStaticMarkup(<FriendAlbum album={{}} hatched={29} busy={false}
      companion={basic} select={() => {}} />);
    expect(list.match(/class="is-missing"/g)).toHaveLength(30);
    expect(list).not.toContain('/friends/');
    for (const f of FRIENDS) {
      expect(list).toContain(FRIEND_DATA[f].ability);
      expect(list).toContain(`${FRIEND_DATA[f].grade} · ${f}`);
    }
    expect(list).toContain('알 11개');
    expect(list).toContain('알 1개');
    expect(list).toContain('짝꿍 조합 0/12');
  });

  it('renders a locked wardrobe without requesting locked previews', () => {
    const wardrobe = renderToStaticMarkup(<Wardrobe companion={basic('토끼')} count={2} days={1}
      busy={false} change={() => {}} />);
    expect(wardrobe).toContain('앞으로 2일 더 만나면');
    expect(wardrobe).toContain('앞으로 6번 더 만나면');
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

  it('compares the acquired team and announces the exact balance behind the compact display', () => {
    const summary = renderToStaticMarkup(<BeanSummary prefs={{
      'room.start': day, 'room.day': day, 'friends.hatched': 0,
      'room.wallet': { coins: 123456789, earned: 123456789, work: 10, at: 10 },
    }} />);
    expect(summary).toContain('aria-label="123,456,789"');
    expect(summary).toContain('1.2억');
    expect(summary).toContain('280');
    const comparison = renderToStaticMarkup(<IncomeChange before={952} after={6512} />);
    expect(comparison.replace(/<[^>]+>/g, '')).toContain('952 → 6,512 · 6.8배');
  });

  it('sorts fresh friends first, highest grade first within each group, without changing the saved order', () => {
    const { result } = hatchEggs({ 'friends.album': { 개구리: [day] } }, day, day, 1, 30);
    const before = structuredClone(result);
    const list = renderToStaticMarkup(<BatchResults result={result} companion={basic} doubled select={() => {}} />);
    expect(list).toMatch(/전설.*특별.*드묾.*흔함/);
    expect(list).toMatch(/새 친구!.*data-friend="개구리"/);
    expect(list).toContain('<b>황금알');
    expect(result).toEqual(before);
    const repeated = { friend: '토끼' as const, previous: 4, count: 1, first: false, unlocked: false, golden: 0 };
    const reward = renderToStaticMarkup(<MeetingReward meeting={repeated} doubled />);
    expect(reward).toContain('5번째 만남');
    expect(reward).toContain('기본 생산력 +2');
    expect(renderToStaticMarkup(<MeetingReward meeting={{ ...repeated, count: 4 }} doubled />)).toContain('망토·날개 열림');
  });
});
