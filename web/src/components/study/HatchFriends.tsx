import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../../context/AppContext';
import { resolveHaptics, resolveSoundEffects } from '../../studyPrefs';
import { IconChevronRight, IconStar, playStudySound, SheetOrDialog, triggerHaptic, type HomeStreak } from '../../ui';
import { Egg, FriendArt } from './FriendArt';
import { eggProgress, friendsToday, HATCH_AT } from './hatching';
import './hatching.css';

const greetings = {
  토끼: '다음 카드로 깡충! 나랑 같이 가자.',
  곰: '천천히 해도 괜찮아. 나도 한 장씩 할래.',
  고양이: '나도 네 옆에서 공부할 거다냥.',
  개구리: '방금 한 장만큼 또 뛰어올랐어!',
  여우: '헷갈린 카드가 있으면 같이 풀어 보자.',
  펭귄: '한 걸음씩, 뒤뚱뒤뚱. 우리 꽤 멀리 왔어!',
};

/** No interruption on earning an egg. The learner decides when to open it. */
export function HatchFriends({ streak, compact = false }: { streak: HomeStreak; compact?: boolean }) {
  const { prefs, setPrefs, resolvedTheme, info } = useApp();
  const [open, setOpen] = useState(false);
  const [cracked, setCracked] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const saved = prefs['friends.day'] === streak.dayKey ? prefs['friends.opened'] : 0;
  const { ready, earned, hatched, remaining, filled, steps } = eggProgress(streak.todayCount, saved);
  const friends = friendsToday(streak.dayKey);
  const complete = hatched === friends.length;
  const index = selected !== null && selected < hatched ? selected : null;
  const friend = index !== null ? friends[index] : null;
  const label = ready ? `알 깨기 · ${ready}개` : complete ? '오늘의 친구를 다 만났어요!' : `${earned ? '다음' : '첫'} 알까지 ${remaining}장`;
  const feedback = (hatch: boolean) => {
    if (resolvedTheme === 'eink') return;
    playStudySound(hatch ? 'milestone' : 'good', { enabled: resolveSoundEffects(prefs, info) });
    triggerHaptic(hatch ? 'milestone' : 'flip', resolveHaptics(prefs, info));
  };
  const tapEgg = async () => {
    if (!ready || busy) return;
    if (!cracked) {
      setCracked(true);
      feedback(false);
      return;
    }
    setBusy(true);
    const ok = await setPrefs({ 'friends.day': streak.dayKey, 'friends.opened': hatched + 1 });
    if (ok) {
      setSelected(hatched);
      setCracked(false);
      feedback(true);
    }
    setBusy(false);
  };

  return (
    <>
      <button type="button" className={`amgi-friends ${compact ? 'is-compact' : ''} ${ready ? 'is-ready' : ''}`}
        aria-label={`오늘의 친구 · ${label}`} title={label}
        onClick={() => { setCracked(false); setSelected(ready || !hatched ? null : hatched - 1); setOpen(true); }}>
        <span className="amgi-friend-icon" key={streak.todayCount}>
          {ready || !hatched ? <Egg /> : <FriendArt friend={friends[hatched - 1]} />}
        </span>
        {compact ? (ready > 0 && <span className="amgi-egg-count">{ready}</span>) : <>
          <strong>{label}</strong>
          {!complete && <span className="amgi-friend-meter" aria-hidden="true">
            {Array.from({ length: steps }, (_, i) => <IconStar key={i} size={15}
              fill={i < filled ? 'currentColor' : 'none'} />)}
          </span>}
          <span className="amgi-friends-book">친구 {hatched}/{friends.length}<IconChevronRight size={15}/></span>
        </>}
      </button>
      {open && createPortal(
        <SheetOrDialog open title="오늘의 친구" onClose={() => setOpen(false)} maxWidth={440}
          footer={<button type="button" className="amgi-btn amgi-btn-primary"
            onClick={() => setOpen(false)}>{compact ? '홈으로' : '학습으로 돌아가기'}</button>}>
          <div className="amgi-hatch-game">
            <div className="amgi-hatch-scene">
              {friend ? <div key={friend} className="amgi-hatch-friend"><FriendArt friend={friend} /></div> :
                <button type="button" aria-label={cracked ? '한 번 더 톡' : '알 깨기'} className="amgi-hatch-egg"
                  disabled={busy || !ready} key={String(cracked)} onClick={() => void tapEgg()}>
                  <Egg cracked={cracked} />
                </button>}
              <div aria-live="polite">
                <strong>{friend ? friend + ' 등장!' : ready ? cracked ? '한 번 더 톡!' : '알을 두 번 톡톡!' : `${remaining}장 더 풀면 알이 생겨요`}</strong>
                <p>{friend ? greetings[friend] : ready ? '어떤 친구가 나올까요?' : '한 장씩 풀면서 친구들을 만나 보세요.'}</p>
              </div>
            </div>
            <div className="amgi-hatch-head">
              <strong>오늘 만난 친구 {hatched}/{friends.length}</strong>
              {ready > 0 && <button type="button" className="amgi-chip"
                disabled={busy} onClick={() => friend ? setSelected(null) : void tapEgg()}>
                {friend ? '다음 알' : '알 깨기'} · {ready}개
              </button>}
            </div>
            <div className="amgi-friend-album">
              {friends.map((animal, i) => (
                <button type="button" key={i} disabled={i >= earned || busy} aria-pressed={index === i}
                  onClick={() => setSelected(i < hatched ? i : null)}>
                  {i < hatched ? <FriendArt friend={animal} /> : <Egg />}
                  {i < hatched ? animal : i < earned ? '톡톡!' : HATCH_AT[i] + '장'}
                </button>
              ))}
            </div>
            <p>첫 장을 풀면 알을 받아요. 이후 5장째부터 5장마다 하나씩, 하루에 총 6개예요. ‘다시’도 포함돼요. 매일 {streak.rolloverHour}시에 새 도감이 열려요.</p>
          </div>
        </SheetOrDialog>, document.body
      )}
    </>
  );
}
