import { IconCheck, IconStar } from '../../ui';
import { FriendArt, FriendThumbnail } from './FriendArt';
import { GradeBadge } from './FriendRewards';
import { BY_GRADE, FRIEND_DATA, FRIENDS, GRADES, OUTFITS, type Friend, type Grade, type Look } from './friends';
import { CROWN_DAYS, collected, type Album, type Companion } from './hatching';
import './friendAlbum.css';

interface AlbumProps {
  album: Album;
  home?: Friend;
  companion: (friend: Friend) => Companion;
  busy: boolean;
  select: (friend: Friend) => void;
}

function GradeGroup({ grade, album, home, companion, busy, select }: AlbumProps & { grade: Grade }) {
  const group = BY_GRADE[grade].filter(f => album[f]);
  if (!group.length) return null;
  return <section className="amgi-album-group" data-grade={grade}>
    <h3><GradeBadge grade={grade} />
      <strong>{group.length}마리</strong>
    </h3>
    <div className="amgi-friend-album is-collection">
      {group.map(f => {
        const { nickname } = FRIEND_DATA[f];
        const stars = album[f]?.length ?? 0;
        return <button type="button" key={f} disabled={busy} data-friend={f}
          onClick={() => select(f)}
          aria-label={`${grade} · ${f} ${nickname} · 별 ${stars}개${home === f ? ' · 홈 친구' : ''}`}>
          <FriendThumbnail {...companion(f)} />
          {home === f && <span className="amgi-home-pick"><IconCheck size={12} strokeWidth={3.4}/></span>}
          <strong>{f} {nickname}</strong>
          <span className="amgi-friend-meter" aria-hidden="true">
            {Array.from({ length: stars }, (_, i) =>
              <IconStar key={i} size={14} fill="currentColor" />)}
          </span>
        </button>;
      })}
    </div>
  </section>;
}

export function FriendAlbum(props: AlbumProps) {
  const { album } = props;
  const found = FRIENDS.filter(f => album[f]).length;
  const looks = collected(album);
  return <>
    <div className="amgi-album-summary">
      <strong>만난 친구 {found}마리</strong>
      {looks > found && <strong><IconStar size={16} fill="currentColor" /> 왕관 {looks - found}개</strong>}
    </div>
    <p>{found ? '인사하고 싶은 친구를 눌러 보세요.' : '알에서 만난 친구들이 여기에 모여요.'}</p>
    {GRADES.map(grade => <GradeGroup key={grade} grade={grade} {...props} />)}
  </>;
}

export function Wardrobe({ companion, count, days, busy, change }: {
  companion: Companion; count: number; days: number; busy: boolean; change: (look: Look) => void;
}) {
  const { friend, crowned, outfit } = companion;
  const selected = outfit ?? (crowned ? 'crown' : 'basic');
  function choice(id: Look, label: string) {
    return <button key={id} type="button" disabled={busy} aria-pressed={selected === id}
      onClick={() => change(id)}>
      <FriendArt friend={friend} crowned={id === 'crown'}
        outfit={id === 'basic' || id === 'crown' ? undefined : id} lazy />
      <strong>{label}</strong>
      {selected === id && <IconCheck size={18} />}
    </button>;
  }
  return <div className="amgi-wardrobe" role="group" aria-label={`${friend} 모습 고르기`}>
    {choice('basic', '기본 모습')}
    {days >= CROWN_DAYS && choice('crown', '왕관 모습')}
    {OUTFITS.filter(o => count >= o.at).map(o => choice(o.id, o.label))}
    {days >= CROWN_DAYS && OUTFITS.some(o => count >= o.at) && <p>왕관과 옷은 따로 입을 수 있어요.</p>}
  </div>;
}
