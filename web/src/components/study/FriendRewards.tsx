import { useMemo } from 'react';
import type { HostPrefs } from '../../host';
import { IconSpark } from '../../ui';
import { FriendThumbnail } from './FriendArt';
import { FRIEND_DATA, GRADES, OUTFITS, type Friend, type Grade } from './friends';
import { twentyIncome } from './friendIncome';
import { MAX_DRAWS, type Companion, type HatchResult, type Meeting } from './hatching';
import { readGame, workingDraws } from './studyGame';

const compact = new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 1 });
const exact = new Intl.NumberFormat('ko-KR');
const multiplier = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function BeanAmount({ value }: { value: number }) {
  const full = exact.format(value);
  return <span role="group" aria-label={full} title={full}>
    <span aria-hidden="true">{value < 10_000 ? full : compact.format(value)}</span>
  </span>;
}

export function BeanSummary({ prefs }: { prefs: HostPrefs }) {
  const summary = useMemo(() => {
    const state = readGame(prefs);
    return state && { coins: state.wallet.coins, rate: twentyIncome(workingDraws(prefs, state)) };
  }, [prefs]);
  if (!summary) return null;
  return <div className="amgi-beans tabular">
    <strong>새김콩 <BeanAmount value={summary.coins} /></strong>
    <span>지금 카드 20장에 약 <BeanAmount value={summary.rate} />콩</span>
  </div>;
}

export function IncomeChange({ before, after }: Pick<HatchResult, 'before' | 'after'>) {
  const ratio = after / before;
  const gain = ratio >= 1.05 ? `${multiplier.format(ratio)}배` : <>+<BeanAmount value={after - before} />콩</>;
  return <div className="amgi-income-change tabular">
    <span>만남 전후 · 카드 20장 수입</span>
    <strong><BeanAmount value={before} /> → <BeanAmount value={after} />{after > before && <> · {gain}</>}</strong>
  </div>;
}

export function GradeBadge({ grade }: { grade: Grade }) {
  return <span className="amgi-friend-grade" data-grade={grade}>
    {(grade === '특별' || grade === '전설') && <IconSpark size={14}/>}{grade}
  </span>;
}

export function MeetingReward({ meeting, doubled }: { meeting: Meeting; doubled: boolean }) {
  const { previous, count, unlocked, first, golden } = meeting;
  const clothes = OUTFITS.filter(o => previous < o.at && previous + count >= o.at).map(o => o.label).join('·');
  const repeats = Math.min(count, MAX_DRAWS - previous) - Number(first);
  return <span className="amgi-meeting-reward">
    {first && <b>새 친구!</b>}
    {golden > 0 && <b>황금알{golden > 1 && ` ×${exact.format(golden)}`}</b>}
    {previous + count >= MAX_DRAWS ? <span>만남 {exact.format(MAX_DRAWS)}회 달성!</span>
      : repeats > 0 && <span>{exact.format(previous + count)}번째 만남</span>}
    {unlocked && <span>왕관 완성!</span>}
    {clothes ? <span>{clothes} 열림!</span> : repeats > 0 && <span>기본 생산력 +{exact.format(repeats * (doubled ? 2 : 1))}</span>}
  </span>;
}

export function BatchResults({ result, companion, doubled, select }: {
  result: HatchResult; companion: (friend: Friend) => Companion; doubled: boolean; select: (friend: Friend) => void;
}) {
  const rank = (m: Meeting) => GRADES.indexOf(FRIEND_DATA[m.friend].grade);
  const meetings = [...result.meetings].sort((a, b) => Number(b.first) - Number(a.first) || rank(b) - rank(a));
  const fresh = meetings.filter(m => m.first).length;
  return <div className={`amgi-batch ${result.golden ? 'is-golden' : ''}`}>
    <div className="amgi-hatch-caption" role="status">
      <strong>알 {exact.format(result.total)}개를 열었어요!</strong>
      <p>{fresh ? `새 친구 ${fresh}마리` : '친구들이 더 힘세졌어요!'}
        {result.golden > 0 && ` · 황금알 ${exact.format(result.golden)}개`}</p>
      <IncomeChange {...result} />
    </div>
    <div className="amgi-friend-album is-batch">
      {meetings.map((m, i) => {
        const { grade, nickname } = FRIEND_DATA[m.friend];
        return <button type="button" key={m.friend} data-friend={m.friend} data-grade={grade}
          autoFocus={i === 0} onClick={() => select(m.friend)}>
          <GradeBadge grade={grade} />
          <FriendThumbnail {...companion(m.friend)} />
          <strong>{m.friend} {nickname} ×{exact.format(m.count)}</strong>
          <MeetingReward meeting={m} doubled={doubled} />
        </button>;
      })}
    </div>
  </div>;
}
