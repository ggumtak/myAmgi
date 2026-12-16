import { IconSpark } from '../../ui';
import { FriendThumbnail } from './FriendArt';
import { FRIEND_DATA, GRADES, OUTFITS, type Friend, type Grade } from './friends';
import { MAX_DRAWS, type Companion, type HatchResult, type Meeting } from './hatching';

const exact = new Intl.NumberFormat('ko-KR');

export function GradeBadge({ grade }: { grade: Grade }) {
  return <span className="amgi-friend-grade" data-grade={grade}>
    {(grade === '특별' || grade === '전설') && <IconSpark size={14}/>}{grade}
  </span>;
}

export function MeetingReward({ meeting }: { meeting: Meeting }) {
  const { previous, count, unlocked, first, golden } = meeting;
  const clothes = OUTFITS.filter(o => previous < o.at && previous + count >= o.at).map(o => o.label).join('·');
  return <span className="amgi-meeting-reward">
    {first && <b>새 친구!</b>}
    {golden > 0 && <b>황금알{golden > 1 && ` ×${exact.format(golden)}`}</b>}
    {previous + count >= MAX_DRAWS ? <span>만남 {exact.format(MAX_DRAWS)}회 달성!</span>
      : (!first || count > 1) && <span>{exact.format(previous + count)}번째 만남</span>}
    {unlocked && <span>왕관 완성!</span>}
    {clothes && <span className="amgi-new-look">{clothes} 열림!</span>}
  </span>;
}

export function BatchResults({ result, companion, select }: {
  result: HatchResult; companion: (friend: Friend) => Companion; select: (friend: Friend) => void;
}) {
  const rank = (m: Meeting) => GRADES.indexOf(FRIEND_DATA[m.friend].grade);
  const meetings = [...result.meetings].sort((a, b) => Number(b.first) - Number(a.first) || rank(b) - rank(a));
  const fresh = meetings.filter(m => m.first).length;
  return <div className={`amgi-batch ${result.golden ? 'is-golden' : ''}`}>
    <div className="amgi-hatch-caption" role="status">
      <strong>알 {exact.format(result.total)}개를 열었어요!</strong>
      <p>{fresh ? `새 친구 ${fresh}마리` : '다시 만나서 반가워요!'}
        {result.golden > 0 && ` · 황금알 ${exact.format(result.golden)}개`}</p>
    </div>
    <div className="amgi-friend-album is-batch">
      {meetings.map((m, i) => {
        const { grade, nickname } = FRIEND_DATA[m.friend];
        return <button type="button" key={m.friend} data-friend={m.friend} data-grade={grade}
          autoFocus={i === 0} onClick={() => select(m.friend)}>
          <GradeBadge grade={grade} />
          <FriendThumbnail {...companion(m.friend)} />
          <strong>{m.friend} {nickname} ×{exact.format(m.count)}</strong>
          <MeetingReward meeting={m} />
        </button>;
      })}
    </div>
  </div>;
}
