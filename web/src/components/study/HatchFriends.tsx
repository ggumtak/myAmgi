import { useEffect, useRef, useState } from 'react';
import { createPortal, preload } from 'react-dom';
import { useApp } from '../../context/AppContext';
import { resolveHaptics, resolveSoundEffects } from '../../studyPrefs';
import {
  IconBook, IconCheck, IconChevronRight, IconSpark, IconStar, playStudySound,
  BP_SPLIT, SheetOrDialog, triggerHaptic, useMinWidth, type HomeStreak,
} from '../../ui';
import { artUrl, Egg, FriendArt, useFigureMotion } from './FriendArt';
import {
  APPEARANCES, CROWN_DAYS, collected, eggProgress, FRIENDS, friendsToday, HATCH_AT,
  homeCompanion, readAlbum, visit, type Friend,
} from './hatching';
import './hatching.css';

const bios = {
  토끼: ['모찌', '다음 카드까지 나랑 깡충!', '간질간질! 귀가 쫑긋 섰어.'],
  곰: ['호두', '한 장씩 천천히, 내 옆에 앉을래?', '꼬옥 안아 줄게. 고생했어!'],
  고양이: ['보리', '네가 공부할 때 옆에서 골골거릴게.', '냐옹! 내 발바닥은 말랑해.'],
  개구리: ['콩이', '오늘은 어제보다 한 뼘 더 뛰었어!', '하이파이브! 짝!'],
  여우: ['단풍', '헷갈린 카드도 같이 풀면 재밌어!', '내 꼬리, 꼭 구름 같지?'],
  펭귄: ['포포', '뒤뚱뒤뚱, 우리 꽤 멀리 왔어!', '날개를 흔들면 시원해질 거야!'],
};

function progressFor(streak: HomeStreak, prefs: Record<string, unknown>) {
  const saved = prefs['friends.day'] === streak.dayKey ? prefs['friends.opened'] : 0;
  return eggProgress(streak.todayCount, saved);
}

/** No interruption on earning an egg. The learner decides when to open it. */
export function HatchFriends({ streak, placement = 'result' }: {
  streak: HomeStreak; placement?: 'home' | 'review' | 'result';
}) {
  const compact = placement !== 'result';
  const { prefs } = useApp();
  const [open, setOpen] = useState(false);
  const { ready, earned, hatched, remaining, filled, steps } = progressFor(streak, prefs);
  const complete = hatched === FRIENDS.length;
  const label = ready ? `알 깨기 · ${ready}개` : complete ? '오늘의 친구를 다 만났어요!' : `${earned ? '다음' : '첫'} 알까지 ${remaining}장`;

  return (
    <>
      <button type="button" className={`amgi-friends ${compact ? 'is-compact' : ''} ${ready ? 'is-ready' : ''}`}
        aria-label={`오늘의 친구 · ${label}`} title={label} onClick={() => setOpen(true)}>
        <span className="amgi-friend-icon" key={earned}>
          {ready || !hatched ? <Egg /> : <FriendArt friend={friendsToday(streak.dayKey)[hatched - 1]} />}
        </span>
        {compact ? (ready > 0 && <span className="amgi-egg-count">{ready}</span>) : <>
          <strong>{label}</strong>
          {!complete && <span className="amgi-friend-meter" aria-hidden="true">
            {Array.from({ length: steps }, (_, i) => <IconStar key={i} size={15}
              fill={i < filled ? 'currentColor' : 'none'} />)}
          </span>}
          <span className="amgi-friends-book">친구 {hatched}/{FRIENDS.length}<IconChevronRight size={15}/></span>
        </>}
      </button>
      {open && createPortal(
        <HatchSheet key={streak.dayKey} streak={streak} fromHome={placement === 'home'} close={() => setOpen(false)} />,
        document.body
      )}
    </>
  );
}

// Start on reveal so a slow image cannot replay the shell over a friend who has landed.
function Shell() {
  const [done, setDone] = useState(false);
  if (done) return null;
  return (
    <span className="amgi-hatch-split" aria-hidden="true">
      <img className="amgi-toy-strip is-playing" alt="" draggable={false} src={artUrl('split-wave')}
        onAnimationEnd={() => setDone(true)} onError={() => setDone(true)} />
    </span>
  );
}

function HatchSheet({ streak, fromHome, close }: { streak: HomeStreak; fromHome: boolean; close: () => void }) {
  const { prefs, setPrefs, resolvedTheme, info } = useApp();
  const motion = useFigureMotion(resolvedTheme) && !!info;
  const wide = useMinWidth(BP_SPLIT);
  const animateShell = motion && !wide;
  const { ready, earned, hatched, remaining } = progressFor(streak, prefs);
  const lineup = friendsToday(streak.dayKey);
  const album = readAlbum(prefs);
  const pick = homeCompanion(prefs, album);
  const newest = !ready && hatched ? lineup[hatched - 1] : null;
  const [book, setBook] = useState(false);
  const [selected, setSelected] = useState<Friend | null>(newest);
  const [cracked, setCracked] = useState(false);
  const [basic, setBasic] = useState(pick?.friend === newest && !pick.crowned);
  const [surprise, setSurprise] = useState<'first' | 'crown' | 'again' | null>(null);
  const [greeting, setGreeting] = useState(false);
  const [landed, setLanded] = useState(false);
  const [play, setPlay] = useState(0);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const friend = selected && (book || lineup.indexOf(selected) < hatched) ? selected : null;
  const days = friend ? album[friend]?.length ?? 0 : 0;
  const crowned = !basic && days >= CROWN_DAYS;
  const pinned = !!pick && pick.friend === friend && pick.crowned === crowned;
  const allDone = hatched === FRIENDS.length;
  const count = collected(album);

  const showEgg = !!ready && !book && !friend;
  useEffect(() => {
    if (!showEgg) return;
    if (!cracked) {
      // Decode the small still while the sheet opens, before the first tap.
      const still = new Image();
      still.src = artUrl('cracked');
      void still.decode().catch(() => {}); // The visible image can retry on tap.
      return;
    }
    if (!animateShell) return;
    // Give the crack a frame before fetching the optional shell animation.
    const timer = window.setTimeout(() => preload(artUrl('split-wave'), { as: 'image' }), 32);
    return () => window.clearTimeout(timer);
  }, [showEgg, cracked, animateShell]);

  function feedback(hatch: boolean) {
    if (resolvedTheme === 'eink') return;
    playStudySound(hatch ? 'milestone' : 'good', { enabled: resolveSoundEffects(prefs, info) });
    triggerHaptic(hatch ? 'milestone' : 'flip', resolveHaptics(prefs, info));
  }

  function show(animal: Friend | null) {
    setSurprise(null);
    setGreeting(false);
    setPlay(n => n + 1);
    setBasic(pick?.friend === animal && !pick.crowned);
    setSelected(animal);
  }

  function changePage(toBook: boolean) {
    if (book === toBook) return;
    setBook(toBook);
    show(toBook ? friend ?? pick?.friend ?? FRIENDS.find(f => album[f]?.length) ?? null : newest);
  }

  async function tapEgg() {
    if (!ready || writing.current) return;
    if (!cracked) {
      setCracked(true);
      feedback(false);
      return;
    }
    writing.current = true;
    setBusy(true);
    const next = lineup[hatched];
    const updated = visit(album, next, streak.dayKey);
    const ok = await setPrefs({
      'friends.day': streak.dayKey, 'friends.opened': hatched + 1, 'friends.album': updated,
    });
    if (ok) {
      const unlocked = updated !== album && updated[next]?.length === CROWN_DAYS;
      setLanded(false);
      setSelected(next);
      setBasic(!unlocked && pick?.friend === next && !pick.crowned);
      setCracked(false);
      setSurprise(!album[next] ? 'first' : unlocked ? 'crown' : 'again');
      feedback(true);
    }
    writing.current = false;
    setBusy(false);
  }

  async function pin() {
    if (!friend || writing.current) return;
    writing.current = true;
    setBusy(true);
    const ok = await setPrefs({ 'friends.home': pinned ? null : { friend, crowned } });
    if (ok && !pinned) {
      setSurprise(null);
      setGreeting(false);
      setPlay(n => n + 1);
      feedback(false);
    }
    writing.current = false;
    setBusy(false);
  }

  const title = friend
    ? `${friend} ${bios[friend][0]}${surprise ? ' 등장!' : ''}`
    : book ? '첫 친구를 기다리고 있어요'
    : ready || busy ? cracked ? '한 번 더 톡!' : '알을 두 번 톡톡!'
    : `${remaining}장 더 풀면 알이 생겨요`;
  const detail = friend
    ? surprise === 'crown' ? '세 번의 만남으로 왕관 모습이 열렸어요!'
    : greeting ? bios[friend][2]
    : book && days < CROWN_DAYS ? `${CROWN_DAYS - days}일 더 만나면 왕관 모습이 열려요.`
    : bios[friend][1]
    : book ? '만난 친구는 이 기기의 도감에 계속 남아요.'
    : ready || busy ? cracked ? '안에서 꼼지락거리는 소리가 나요.' : '어떤 친구가 나올까요?'
    : '첫 카드를 풀면 오늘의 알을 받아요.';

  return (
    <SheetOrDialog open title="오늘의 친구" onClose={close} maxWidth={440}
      footer={<button type="button" className="amgi-btn amgi-btn-primary" onClick={close}>
        {fromHome ? '홈으로' : '학습으로 돌아가기'}
      </button>}>
      <div className={`amgi-hatch-game ${book ? 'is-book' : ''} ${surprise ? 'is-reveal' : ''}`}>
        <div className="amgi-hatch-tabs" role="group" aria-label="친구 보기">
          <button type="button" aria-pressed={!book} onClick={() => changePage(false)} disabled={busy}>
            <IconSpark size={17}/>오늘의 알{ready > 0 && <b>{ready}</b>}
          </button>
          <button type="button" aria-pressed={book} onClick={() => changePage(true)} disabled={busy}>
            <IconBook size={17}/>내 도감 <b>{count}/{APPEARANCES}</b>
          </button>
        </div>

        <div className="amgi-hatch-scene">
          <div className={`amgi-hatch-sky ${crowned ? 'is-royal' : ''}`}>
            {resolvedTheme !== 'eink' && <img className="amgi-hatch-stage" alt="" draggable={false}
              src={artUrl(resolvedTheme === 'dark' || crowned ? 'night' : 'garden')} />}
            <span className="amgi-hatch-glints" aria-hidden="true"><i/><i/><i/><i/></span>
            <span className="amgi-toy-shadow" />
            {animateShell && surprise && <Shell />}
            {friend ? (
              <>
                {surprise && motion && <span className="amgi-hatch-burst" aria-hidden="true">
                  <i/><i/><i/><i/><i/><i/>
                </span>}
                <button type="button" className="amgi-hatch-friend" aria-label={`${bios[friend][0]}에게 인사하기`}
                  onClick={() => { setSurprise(null); setGreeting(!greeting); setPlay(n => n + 1); feedback(false); }}>
                  <span key={friend + play + crowned} className={surprise ? 'is-hatching' : 'is-greeting'}
                    onAnimationEnd={e => { if (e.animationName === 'amgi-hatch-pop') setLanded(true); }}>
                    <FriendArt friend={friend} crowned={crowned} play={motion && (!surprise || landed)} />
                  </span>
                </button>
                {days >= CROWN_DAYS &&
                  <button type="button" className="amgi-hatch-look" disabled={busy}
                    onClick={() => { setSurprise(null); setGreeting(false); setBasic(!basic); }}>
                    <IconStar size={15} fill="currentColor"/>{crowned ? '기본 모습' : '왕관 모습'}
                  </button>}
                <button type="button" className="amgi-hatch-pin" aria-pressed={pinned}
                  disabled={busy} onClick={() => void pin()}>
                  {pinned ? <IconCheck size={15}/> : <IconStar size={15}/>}
                  {pinned ? '홈에서 빼기' : '홈에 두기'}
                </button>
              </>
            ) : (
              <button type="button" aria-label={book ? '오늘의 알 보기' : cracked ? '한 번 더 톡' : '알 깨기'}
                disabled={!ready || busy} className={`amgi-hatch-egg ${cracked ? 'is-cracked' : ''}`}
                onClick={() => book ? changePage(false) : void tapEgg()}>
                <Egg cracked={cracked} />
              </button>
            )}
          </div>
          <div className="amgi-hatch-caption" aria-live="polite" aria-atomic="true">
            <strong>
              {(surprise === 'first' || surprise === 'crown') && <b>새 모습</b>}
              {title}
            </strong>
            <p>{detail}</p>
          </div>
        </div>

        {book ? <>
          <div className="amgi-friend-album is-collection">
            {FRIENDS.map(animal => {
              const stars = album[animal]?.length ?? 0;
              const home = pick?.friend === animal;
              return <button type="button" key={animal} disabled={!stars || busy}
                aria-label={stars ? `${animal} ${bios[animal][0]} · 별 ${stars}개${home ? ' · 홈 친구' : ''}` : `${animal} · 아직 만나지 못함`}
                aria-pressed={friend === animal} onClick={() => show(animal)}>
                <FriendArt friend={animal} crowned={home ? pick.crowned : stars >= CROWN_DAYS} />
                {home && <span className="amgi-home-pick"><IconCheck size={12} strokeWidth={3.4}/></span>}
                {stars ? bios[animal][0] : animal}
                <span className="amgi-friend-meter" aria-hidden="true">
                  {Array.from({ length: CROWN_DAYS }, (_, i) =>
                    <IconStar key={i} size={13} fill={i < stars ? 'currentColor' : 'none'} />)}
                </span>
              </button>;
            })}
          </div>
          <p>{count === APPEARANCES ? '왕관까지 전부 모았어요! 오늘도 함께해 줘서 고마워요.' : '친구마다 하루에 별 하나, 세 개를 모으면 왕관을 써요.'}</p>
        </> : <>
          <div className="amgi-hatch-head">
            <strong>{allDone ? '오늘의 친구를 다 만났어요!' : `오늘 만난 친구 ${hatched}/${FRIENDS.length}`}</strong>
            {ready > 0 && friend ? <button type="button" disabled={busy} onClick={() => show(null)}>
              다음 알 · {ready}개<IconChevronRight size={16}/>
            </button> : <span>{ready ? `알 ${ready}개 남음` : allDone ? '6/6' : `다음 알까지 ${remaining}장`}</span>}
          </div>
          <div className="amgi-friend-album is-today">
            {lineup.map((animal, i) => (
              <button type="button" key={animal} disabled={i >= earned || busy}
                aria-label={i < hatched ? `${animal} ${bios[animal][0]}` : i < earned ? `알 ${i + 1} · 톡톡!` : `${HATCH_AT[i]}장째 알`}
                aria-pressed={friend ? friend === animal : i === hatched && ready > 0}
                onClick={() => i < hatched ? show(animal) : friend ? show(null) : void tapEgg()}>
                {i < hatched ? <FriendArt friend={animal} crowned={album[animal]?.length === CROWN_DAYS} /> : <Egg />}
                {i < hatched ? bios[animal][0] : i < earned ? '톡톡!' : HATCH_AT[i] + '장'}
              </button>
            ))}
          </div>
          <p>첫 장과 5·10·15·20·25장째에 알을 받아요. ‘다시’도 한 장이에요. 매일 {streak.rolloverHour}시에 새 알이 준비돼요.</p>
        </>}
      </div>
    </SheetOrDialog>
  );
}
