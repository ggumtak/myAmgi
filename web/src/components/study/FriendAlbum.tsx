import { IconCheck, IconStar } from '../../ui';
import { FriendArt, FriendThumbnail } from './FriendArt';
import { GradeBadge } from './FriendRewards';
import { BASE, BY_GRADE, CHANCE, FRIEND_DATA, FRIENDS, GRADES, OUTFITS, PAIRS, type Friend, type Grade, type Look } from './friends';
import { APPEARANCES, CROWN_DAYS, collected, untilGuaranteed, type Album, type Companion } from './hatching';
import './friendAlbum.css';

interface AlbumProps {
  album: Album;
  home?: Friend;
  companion: (friend: Friend) => Companion;
  busy: boolean;
  select: (friend: Friend) => void;
}

function GradeGroup({ grade, album, home, companion, busy, select }: AlbumProps & { grade: Grade }) {
  const group = BY_GRADE[grade];
  return <section className="amgi-album-group" data-grade={grade}>
    <h3><GradeBadge grade={grade} /><span>기본 +{BASE[grade]} · 일반 알 {CHANCE[grade]}%</span>
      <strong>{group.filter(f => album[f]).length}/{group.length}</strong>
    </h3>
    <div className="amgi-friend-album is-collection">
      {group.map(f => {
        const { nickname, ability } = FRIEND_DATA[f];
        const stars = album[f]?.length ?? 0;
        return <button type="button" key={f} disabled={!stars || busy} data-friend={f}
          className={stars ? '' : 'is-missing'} onClick={() => select(f)}
          aria-label={`${grade} · ${f} ${stars ? nickname + ' · 별 ' + stars + '개' : '· 아직 만나지 못함'} · 기본 +${BASE[grade]} · ${ability}${home === f ? ' · 홈 친구' : ''}`}>
          <FriendThumbnail {...companion(f)} />
          {home === f && <span className="amgi-home-pick"><IconCheck size={12} strokeWidth={3.4}/></span>}
          <strong>{f}{stars > 0 && ` ${nickname}`}</strong>
          <span className="amgi-album-ability">{ability}</span>
          <span className="amgi-friend-meter" aria-hidden="true">
            {Array.from({ length: CROWN_DAYS }, (_, i) =>
              <IconStar key={i} size={14} fill={i < stars ? 'currentColor' : 'none'} />)}
          </span>
        </button>;
      })}
    </div>
  </section>;
}

export function FriendAlbum({ hatched, ...props }: AlbumProps & { hatched: number }) {
  const { album } = props;
  const found = FRIENDS.filter(f => album[f]).length;
  const looks = collected(album);
  const { special, legendary } = untilGuaranteed(hatched);
  const pairs = PAIRS.filter(([a, b]) => album[a] && album[b]).length;
  const bonus = album.사자 ? 10 : 5;
  return <>
    <div className="amgi-album-summary">
      <strong>친구 {found}/{FRIENDS.length}</strong>
      <strong><IconStar size={16} fill="currentColor" /> 왕관 {looks - found}/{FRIENDS.length}</strong>
    </div>
    <div className="amgi-pity">
      <span>특별 확정까지 <strong>알 {special}개</strong></span>
      <span>전설 확정까지 <strong>알 {legendary}개</strong></span>
    </div>
    <details className="amgi-pairs">
      <summary>짝꿍 조합 {pairs}/{PAIRS.length} · 협동 +{pairs * bonus}%</summary>
      <p>{album.사자 ? '사자 덕분에 한 쌍마다 협동이 10%p 올라요.'
        : '한 쌍마다 협동이 5%p 올라요. 사자를 만나면 한 쌍에 10%p예요.'}</p>
      <ul>{PAIRS.map(([a, b]) => <li key={a} className={album[a] && album[b] ? 'is-complete' : ''}>
        <span>{a} · {b}</span>
        {album[a] && album[b] ? <IconCheck size={16} aria-label="완성" /> : <b>{Number(!!album[a]) + Number(!!album[b])}/2</b>}
      </li>)}</ul>
    </details>
    <p>{looks === APPEARANCES ? '왕관까지 전부 모았어요! 오늘도 함께해 줘서 고마워요.'
      : '만난 친구를 눌러 옷을 골라 보세요. 서로 다른 세 날에 만나면 왕관이 열려요.'}</p>
    {GRADES.map(grade => <GradeGroup key={grade} grade={grade} {...props} />)}
  </>;
}

export function Wardrobe({ companion, count, days, busy, change }: {
  companion: Companion; count: number; days: number; busy: boolean; change: (look: Look) => void;
}) {
  const { friend, crowned, outfit } = companion;
  const selected = outfit ?? (crowned ? 'crown' : 'basic');
  function choice(id: Look, label: string, locked?: string) {
    return <button key={id} type="button" className={locked ? 'is-locked' : ''} disabled={!!locked || busy} aria-pressed={selected === id}
      onClick={() => change(id)}>
      {!locked && <FriendArt friend={friend} crowned={id === 'crown'}
        outfit={id === 'basic' || id === 'crown' ? undefined : id} lazy />}
      <strong>{label}</strong>
      {locked ? <span>{locked}</span> : selected === id && <IconCheck size={18} />}
    </button>;
  }
  return <div className="amgi-wardrobe" role="group" aria-label={`${friend} 모습 고르기`}>
    {choice('basic', '기본 모습')}
    {choice('crown', '왕관 모습', days < CROWN_DAYS ? `앞으로 ${CROWN_DAYS - days}일 더 만나면 열려요` : undefined)}
    {OUTFITS.map(o => choice(o.id, o.label, count < o.at ? `앞으로 ${o.at - count}번 더 만나면 열려요` : undefined))}
    <p>옷은 기본 모습에만 입혀요. 어떤 모습을 골라도 수입은 같아요.</p>
  </div>;
}
