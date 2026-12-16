import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal, preload } from 'react-dom';
import { useApp } from '../../context/AppContext';
import { resolveHaptics, resolveSoundEffects } from '../../studyPrefs';
import {
  IconBook, IconCheck, IconChevronRight, IconSpark, IconStar, playStudySound,
  BP_SPLIT, SheetOrDialog, triggerHaptic, useMinWidth, type HomeStreak,
} from '../../ui';
import { artUrl, Egg, FriendArt, useFigureMotion } from './FriendArt';
import {
  APPEARANCES, BOOK_EGGS, CROWN_DAYS, collected, eggProgress, FRIENDS,
  homeCompanion, metToday, readAlbum, readDraws, type Friend, type HatchResult,
} from './hatching';
import { readGame } from './studyGame';
import './hatching.css';

const bios = {
  토끼: ['모찌', '다음 카드까지 나랑 깡충!', '간질간질! 귀가 쫑긋 섰어.'],
  곰: ['호두', '한 장씩 천천히, 내 옆에 앉을래?', '꼬옥 안아 줄게. 고생했어!'],
  고양이: ['보리', '네가 공부할 때 옆에서 골골거릴게.', '냐옹! 내 발바닥은 말랑해.'],
  개구리: ['콩이', '오늘은 어제보다 한 뼘 더 뛰었어!', '하이파이브! 짝!'],
  여우: ['단풍', '헷갈린 카드도 같이 풀면 재밌어!', '내 꼬리, 꼭 구름 같지?'],
  펭귄: ['포포', '뒤뚱뒤뚱, 우리 꽤 멀리 왔어!', '날개를 흔들면 시원해질 거야!'],
};

type Progress = ReturnType<typeof eggProgress>;
const growth = ['알이 따뜻해져요', '안에서 꼼지락거려요', '곧 깨어나요!'];
const eggNames = ['첫 알', '두 번째 알', '세 번째 알', '네 번째 알', '다섯 번째 황금알'];
const goldenHint = '가장 적게 만난 친구가 나와요.';

function eggKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key !== ' ' && event.key !== 'Enter') return;
  event.stopPropagation(); // Don't grade a card or leave the results behind the focused button.
  if (event.repeat) event.preventDefault();
}

function EggMeter({ progress }: { progress: Progress }) {
  return (
    <span className="amgi-egg-meter" aria-hidden="true">
      <span style={{ width: `${100 * progress.filled / progress.steps}%` }} />
    </span>
  );
}

function BookProgress({ progress }: { progress: Progress }) {
  const { books, page, slot, filled, steps, remaining, nextGolden } = progress;
  return (
    <div className="amgi-book-progress">
      <div className="amgi-book-head">
        <strong><IconBook size={17}/>{books + 1}권째 · {page}/100장</strong>
        <span><IconSpark size={14}/>황금알까지 {100 - page}장</span>
      </div>
      <ol className="amgi-book-marks" aria-label="이번 책의 알 다섯 개">
        {BOOK_EGGS.map((at, i) =>
          <li key={at} className={i < slot ? 'is-earned' : ''} aria-current={i === slot ? 'step' : undefined}
            aria-label={`${at}장 ${at === 100 ? '황금알' : '알'}${i < slot ? ' 받음' : ''}`}>
            {i < slot && <IconCheck size={13} strokeWidth={3}/>}
            {at === 100 && <IconSpark size={13}/>}{at}
          </li>)}
      </ol>
      <div className={`amgi-egg-progress ${nextGolden ? 'is-golden' : ''}`}>
        <strong>다음 알까지 {remaining}장</strong>
        <span>{eggNames[slot]} · {filled}/{steps}장</span>
        <div role="progressbar" aria-label={nextGolden ? '다음 황금알' : '다음 알'}
          aria-valuenow={filled} aria-valuemin={0} aria-valuemax={steps}
          aria-valuetext={`다음 알까지 ${remaining}장`}>
          <EggMeter progress={progress} />
        </div>
      </div>
    </div>
  );
}

/** No interruption on earning an egg. The learner decides when to open it. */
export function HatchFriends({ streak, placement = 'result' }: {
  streak: HomeStreak; placement?: 'home' | 'review' | 'result';
}) {
  const compact = placement !== 'result';
  const { prefs, game, gameStatus } = useApp();
  const [open, setOpen] = useState(false);
  const buttonClass = compact ? 'amgi-friends is-compact' : 'amgi-friends';
  if (!game) {
    const waiting = '설정을 불러온 뒤 알을 열 수 있어요.';
    return <button type="button" disabled className={buttonClass} aria-label={waiting} title={waiting}>
      <span className="amgi-friend-icon"><Egg /></span>{!compact && waiting}
    </button>;
  }
  const state = readGame(prefs);
  const progress = eggProgress(state ? state.wallet.work + gameStatus.pending : 0, state?.hatched);
  const { ready, next, books, page, slot, stage, nextGolden, remaining } = progress;
  const golden = next?.golden ?? nextGolden;
  const growing = `다음 알까지 ${remaining}장`;
  const action = !next ? growth[stage] : next.golden ? `황금알 깨기 · 총 ${ready}개` : `알 ${ready}개 깨기`;
  const book = `${books + 1}권째 · ${page}/100장 · ${eggNames[slot]}`;
  const waiting = gameStatus.unavailable ? '학습 기록을 다시 확인해 주세요.' : '학습 기록을 확인하고 있어요.';
  const label = !state ? waiting : [action, growing, book, `황금알까지 ${100 - page}장`, golden || nextGolden ? goldenHint : '']
    .filter(Boolean).join(' · ');

  return (
    <>
      <button type="button"
        className={`${buttonClass} ${ready ? 'is-ready' : ''} ${golden ? 'is-golden' : ''}`}
        aria-label={`오늘의 친구 · ${label}`} title={label} onKeyDown={eggKeyDown} onClick={() => setOpen(true)}>
        <span className="amgi-friend-icon" data-stage={stage} key={next ? 'egg' + next.number : stage}>
          <Egg />
          {golden && <IconSpark size={14}/>}
        </span>
        {!state ? !compact && waiting : compact ? <>
          {ready > 0 && <span className="amgi-egg-count">{ready > 99 ? '99+' : ready}</span>}
          <EggMeter progress={progress} />
        </> : <>
          <span className="amgi-friends-result">
            <strong>{books > 0 && `책 ${books}권 완성! · `}{action}</strong>
            <span>{growing} · {ready > 0 ? growth[stage] : `황금알까지 ${100 - page}장`}</span>
            <EggMeter progress={progress} />
            <span>{book}</span>
            {(golden || nextGolden) && <span>황금알에선 {goldenHint}</span>}
          </span>
          <IconChevronRight size={18}/>
        </>}
      </button>
      {open && createPortal(
        <HatchSheet progress={progress} started={!!state} day={streak.dayKey} fromHome={placement === 'home'} close={() => setOpen(false)} />,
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

function HatchSheet({ progress, started, day, fromHome, close }: {
  progress: Progress; started: boolean; day: string; fromHome: boolean; close: () => void;
}) {
  const { prefs, setPrefs, game, gameStatus, resolvedTheme, info } = useApp();
  const motion = useFigureMotion(resolvedTheme) && !!info;
  const wide = useMinWidth(BP_SPLIT);
  const animateShell = motion && !wide;
  const { ready, next, stage, nextGolden, books } = progress;
  const album = readAlbum(prefs);
  const draws = readDraws(prefs, album);
  const pick = homeCompanion(prefs, album);
  const [collection, setCollection] = useState(false);
  const [friend, setFriend] = useState<Friend | null>(null);
  const [basic, setBasic] = useState(false);
  const [reveal, setReveal] = useState<HatchResult | null>(null);
  const [message, setMessage] = useState('');
  const batch = reveal && reveal.total > 1 ? reveal : null;
  const single = reveal?.total === 1 ? reveal.meetings[0] : null;
  const [greeting, setGreeting] = useState(false);
  const [landed, setLanded] = useState(false);
  const [play, setPlay] = useState(0);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [crack, setCrack] = useState({ id: 0, taps: 0 });
  const eggId = next?.number ?? 0;
  const taps = crack.id === eggId ? crack.taps : 0;
  const cracked = taps > 0;
  const left = (next?.taps ?? 0) - taps;
  const days = friend ? album[friend]?.length ?? 0 : 0;
  const crowned = !basic && days >= CROWN_DAYS;
  const pinned = !!pick && pick.friend === friend && pick.crowned === crowned;
  const count = collected(album);
  const met = metToday(day, prefs, album);
  const golden = friend ? !!single?.golden : !collection && (next?.golden ?? nextGolden);
  const showEgg = !!next && !collection && !friend && !batch;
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

  function feedback(tap = 0, result?: HatchResult) {
    if (resolvedTheme === 'eink') return;
    const finish = result?.golden ? 'complete' : 'milestone';
    playStudySound(result ? finish : 'good', { enabled: resolveSoundEffects(prefs, info), combo: tap || 1 });
    triggerHaptic(result ? finish : tap ? 5 + 3 * tap : 'flip', resolveHaptics(prefs, info));
  }

  function show(animal: Friend | null) {
    setReveal(null);
    setMessage('');
    setGreeting(false);
    setPlay(n => n + 1);
    setBasic(pick?.friend === animal && !pick.crowned);
    setFriend(animal);
  }

  function changePage(toCollection: boolean) {
    if (collection === toCollection) return;
    setCollection(toCollection);
    show(toCollection ? friend ?? pick?.friend ?? FRIENDS.find(f => album[f]?.length) ?? null : null);
  }

  async function checkEgg(action: 'tap' | 'all' | 'retry') {
    if (!game || writing.current) return;
    const target = action === 'retry' ? null : next;
    if (action !== 'retry' && (!target || !showEgg)) return;
    setMessage('');
    if (action === 'tap' && left > 1) {
      setCrack({ id: eggId, taps: taps + 1 });
      feedback(taps + 1);
      return;
    }
    writing.current = true;
    setBusy(true);
    try {
      const result = await game.settle(target ? { number: target.number, all: action === 'all' } : undefined);
      if (!target || result === undefined) return;
      setCrack({ id: 0, taps: 0 });
      if (!result) {
        setMessage('학습 기록이 바뀌어 알을 다시 확인했어요.');
        return;
      }
      const { friend: animal, unlocked } = result.meetings[0];
      setLanded(false);
      setFriend(result.total === 1 ? animal : null);
      setBasic(!unlocked && pick?.friend === animal && !pick.crowned);
      setReveal(result);
      feedback(target.taps, result);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function pin() {
    if (!friend || writing.current) return;
    writing.current = true;
    setBusy(true);
    const ok = await setPrefs({ 'friends.home': pinned ? null : { friend, crowned } });
    if (ok && !pinned) {
      setReveal(null);
      setGreeting(false);
      setPlay(n => n + 1);
      feedback();
    }
    writing.current = false;
    setBusy(false);
  }

  const title = friend
    ? `${friend} ${bios[friend][0]}${single ? ' 등장!' : ''}`
    : collection ? '첫 친구를 기다리고 있어요'
    : next ? busy ? '알을 열고 있어요' : `${golden ? '황금알' : '알'}을 ${left}번${cracked ? ' 더' : ''} 톡!`
    : growth[stage];
  const detail = friend
    ? single?.unlocked ? '서로 다른 세 날에 만나 왕관이 열렸어요!'
    : greeting ? bios[friend][2]
    : collection && days < CROWN_DAYS ? `${CROWN_DAYS - days}일 더 만나면 왕관 모습이 열려요.`
    : single?.first ? '처음 만났어요! 함께 책을 완성해요.'
    : single ? '또 만나 더 친해졌어요!'
    : bios[friend][1]
    : collection ? '만난 친구는 이 기기의 도감에 계속 남아요.'
    : golden ? goldenHint
    : next ? cracked ? '껍질에 금이 가고 있어요.' : '어떤 친구가 나올까요?'
    : !progress.page && !books ? count ? '모은 친구는 그대로예요. 지금부터 새 책을 채워요.' : '지금부터 10장을 공부하면 첫 친구를 만나요.'
    : '내일도 여기서 이어가요.';
  const eggLabel = collection ? '모은 알 보기' : next
    ? `${next.number === 1 ? '첫' : '누적 ' + next.number + '번째'} ${golden ? '황금알' : '알'} 깨기 · ${left}번 남았어요` : title;

  return (
    <SheetOrDialog open dismissible={!busy} title="오늘의 친구" onClose={close} maxWidth={440}
      footer={<button type="button" className="amgi-btn amgi-btn-primary" disabled={busy} onClick={close}>
        {fromHome ? '홈으로' : '학습으로 돌아가기'}
      </button>}>
      <div className={`amgi-hatch-game ${collection ? 'is-book' : ''} ${reveal ? 'is-reveal' : ''}`}>
        <div className="amgi-hatch-tabs" role="group" aria-label="친구 보기">
          <button type="button" aria-pressed={!collection} onClick={() => changePage(false)} disabled={busy}>
            <IconSpark size={17}/>모은 알{ready > 0 && <b>{ready}</b>}
          </button>
          <button type="button" aria-label={`내 도감 ${count}/${APPEARANCES}`} aria-pressed={collection} onClick={() => changePage(true)} disabled={busy}>
            <IconBook size={17}/>내 도감 <b>{count}/{APPEARANCES}</b>
          </button>
        </div>

        {gameStatus.unavailable && <div className="amgi-hatch-retry" role="status">
          기록을 확인하지 못했어요.
          <button type="button" disabled={busy} onClick={() => void checkEgg('retry')}>다시 확인</button>
        </div>}
        {message && <p role="status">{message}</p>}

        {!started && !collection ? !gameStatus.unavailable && <p role="status">학습 기록을 확인하고 있어요.</p>
        : batch ? <div className={`amgi-batch ${batch.golden ? 'is-golden' : ''}`}>
          <div className="amgi-hatch-caption" role="status">
            <strong>알 {batch.total.toLocaleString()}개를 열었어요!</strong>
            <p>{batch.golden > 0 && <b>황금알 {batch.golden.toLocaleString()}개</b>}{' '}
              {batch.meetings.every(m => m.first) ? '새 친구' : '친구'} {batch.meetings.length}마리</p>
          </div>
          <div className="amgi-friend-album is-collection is-batch">
            {batch.meetings.map(({ friend: animal, count: times, first, unlocked, golden: gold }, i) =>
              <button type="button" key={animal} autoFocus={i === 0} onClick={() => show(animal)}
                aria-label={`${animal} ${bios[animal][0]} · 이번에 ${times}번 · 총 ${draws[animal]}번${gold ? ' · 황금알 ' + gold + '개' : ''}${unlocked ? ' · 왕관 완성' : first ? ' · 새 친구' : ''}`}>
                <FriendArt friend={animal} crowned={album[animal]?.length === CROWN_DAYS} />
                <span>{bios[animal][0]} ×{times.toLocaleString()}</span>
                {gold > 0 && <span className="amgi-batch-gold">황금알 ×{gold}</span>}
                <span>{unlocked ? '왕관 완성!' : first && times === 1 ? '새 친구!' : `${draws[animal].toLocaleString()}번째 만남`}</span>
              </button>)}
          </div>
        </div> : <div className="amgi-hatch-scene">
          <div className={`amgi-hatch-sky ${crowned ? 'is-royal' : ''} ${golden ? 'is-golden' : ''}`}>
            {resolvedTheme !== 'eink' && <img className="amgi-hatch-stage" alt="" draggable={false}
              src={artUrl(resolvedTheme === 'dark' || crowned ? 'night' : 'garden')} />}
            <span className="amgi-hatch-glints" aria-hidden="true"><i/><i/><i/><i/></span>
            <span className="amgi-toy-shadow" />
            {animateShell && reveal && <Shell />}
            {friend ? (
              <>
                {reveal && motion && <span className="amgi-hatch-burst" aria-hidden="true">
                  <i/><i/><i/><i/><i/><i/>
                  {golden && <><i/><i/><i/><i/><i/><i/></>}
                </span>}
                <button type="button" className="amgi-hatch-friend" autoFocus={!!reveal} aria-label={`${bios[friend][0]}에게 인사하기`}
                  onClick={() => { setReveal(null); setGreeting(!greeting); setPlay(n => n + 1); feedback(); }}>
                  <span key={friend + play + crowned} className={reveal ? 'is-hatching' : 'is-greeting'}
                    onAnimationEnd={e => { if (e.animationName === 'amgi-hatch-pop') setLanded(true); }}>
                    <FriendArt friend={friend} crowned={crowned} play={motion && (!reveal || landed)} />
                  </span>
                </button>
                {days >= CROWN_DAYS &&
                  <button type="button" className="amgi-hatch-look" disabled={busy}
                    onClick={() => { setReveal(null); setGreeting(false); setBasic(!basic); }}>
                    <IconStar size={15} fill="currentColor"/>{crowned ? '기본 모습' : '왕관 모습'}
                  </button>}
                <button type="button" className="amgi-hatch-pin" aria-pressed={pinned}
                  disabled={busy} onClick={() => void pin()}>
                  {pinned ? <IconCheck size={15}/> : <IconStar size={15}/>}
                  {pinned ? '홈에서 빼기' : '홈에 두기'}
                </button>
              </>
            ) : (
              <button type="button" aria-label={eggLabel} aria-busy={busy} aria-disabled={busy || (!collection && !next)}
                disabled={!collection && !next} className="amgi-hatch-egg"
                onKeyDown={eggKeyDown}
                onClick={() => collection ? changePage(false) : void checkEgg('tap')}>
                <span key={(eggId || stage) + '/' + taps} data-stage={stage}
                  className={`amgi-egg-shell ${cracked ? 'is-cracked' : ''}`}
                  style={{ '--taps': taps, '--crack': next && cracked ? .25 + .75 * taps / (next.taps - 1) : 0 } as CSSProperties}>
                  <Egg cracked={left === 1} />
                  {cracked && left > 1 && <Egg cracked />}
                </span>
              </button>
            )}
          </div>
          <div className="amgi-hatch-caption" aria-live="polite" aria-atomic="true">
            <strong>
              {!!single?.golden && <b>황금알</b>}
              {(single?.first || single?.unlocked) && <b>새 모습</b>}
              {!friend && !next && golden && <b>황금알</b>}
              {title}
            </strong>
            <p>
              {friend && draws[friend] > 1 && <b>{draws[friend].toLocaleString()}번째 만남</b>}{' '}
              {detail}
            </p>
          </div>
          {showEgg && ready > 1 && <button type="button" className="amgi-hatch-all"
            disabled={busy} onKeyDown={eggKeyDown} onClick={() => void checkEgg('all')}>
            <IconSpark size={17}/>알 {ready.toLocaleString()}개 모두 열기
          </button>}
        </div>}

        {collection ? <>
          <div className="amgi-friend-album is-collection">
            {FRIENDS.map(animal => {
              const stars = album[animal]?.length ?? 0;
              const home = pick?.friend === animal;
              return <button type="button" key={animal} disabled={!stars || busy}
                aria-label={stars ? `${animal} ${bios[animal][0]} · ${draws[animal]}번째 만남 · 별 ${stars}개${home ? ' · 홈 친구' : ''}` : `${animal} · 아직 만나지 못함`}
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
          <p>{count === APPEARANCES ? '왕관까지 전부 모았어요! 오늘도 함께해 줘서 고마워요.' : '친구를 만난 날마다 별 하나, 세 개면 왕관을 써요.'}</p>
        </> : <>
          {books > 0 && <p className="amgi-book-done">
            <IconBook size={16}/> 책 {books.toLocaleString()}권 완성! · 누적 {(books * 100 + progress.page).toLocaleString()}장
          </p>}
          {started && <BookProgress progress={progress} />}
          <div className="amgi-hatch-head">
            <strong>오늘 만난 친구</strong>
            {friend || batch ? <button type="button" disabled={busy} onClick={() => show(null)}>
              {ready ? `다음 ${next?.golden ? '황금알' : '알'} · ${ready}개` : '알 보기'}<IconChevronRight size={16}/>
            </button> : started && <span>모은 알 {ready.toLocaleString()}개</span>}
          </div>
          {met.length > 0 && <div className="amgi-friend-album is-today" role="group" aria-label="오늘 만난 친구">
            {met.map(animal => (
              <button type="button" key={animal} disabled={busy}
                aria-label={`${animal} ${bios[animal][0]} · ${draws[animal]}번째 만남`}
                aria-pressed={friend === animal} onClick={() => show(animal)}>
                <FriendArt friend={animal} crowned={album[animal]?.length === CROWN_DAYS} />
                {bios[animal][0]}
              </button>
            ))}
          </div>}
          {!met.length && <p>알을 열면 여기에 친구가 모여요.</p>}
          <p>100장을 공부하면 책 한 권을 완성해요. ‘다시’도 한 장이에요.
            처음 세 알과 황금알에선 가장 적게 만난 친구가 나와요.
            날이 바뀌어도 모은 알과 진행도는 그대로예요.</p>
        </>}
      </div>
    </SheetOrDialog>
  );
}
