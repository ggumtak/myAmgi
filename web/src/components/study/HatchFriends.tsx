import { useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal, preload } from 'react-dom';
import { useApp } from '../../context/AppContext';
import { GameContext } from '../../gameGate';
import { resolveHaptics, resolveSoundEffects } from '../../studyPrefs';
import {
  IconArrowLeft, IconBook, IconCheck, IconChevronRight, IconSpark, IconStar,
  BP_SPLIT, SheetOrDialog, useMinWidth, type HomeStreak,
} from '../../ui';
import { playStudySound, triggerHaptic } from '../../ui/soundEffects';
import { artUrl, Egg, FriendArt, FriendThumbnail, preloadFriend, useFigureMotion } from './FriendArt';
import { FriendAlbum, Wardrobe } from './FriendAlbum';
import { BatchResults, GradeBadge, MeetingReward } from './FriendRewards';
import { FRIEND_DATA, FRIENDS, type Friend, type Look } from './friends';
import {
  BOOK_EGGS, companionFor, eggProgress, hatchEggs, homeCompanion, lookPatch, metToday,
  readAlbum, readDraws, type HatchResult,
} from './hatching';
import { readGame } from './studyGame';
import './hatching.css';

type Progress = ReturnType<typeof eggProgress>;
const growth = ['알이 따뜻해져요', '안에서 꼼지락거려요', '곧 깨어나요!'];
const eggNames = ['첫 알', '두 번째 알', '세 번째 알', '네 번째 알', '다섯 번째 황금알'];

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
  const { prefs } = useApp();
  const active = useContext(GameContext);
  const [open, setOpen] = useState(false);
  const buttonClass = compact ? 'amgi-friends is-compact' : 'amgi-friends';
  if (!active) return null;
  const { gameStatus } = active;
  const state = readGame(prefs);
  const progress = eggProgress(state ? state.wallet.work + gameStatus.pending : 0, state?.hatched);
  const { ready, next, books, page, slot, stage, nextGolden, remaining } = progress;
  const golden = next?.golden ?? nextGolden;
  const growing = `다음 알까지 ${remaining}장`;
  const action = !next ? growth[stage] : next.golden ? `황금알 깨기 · 총 ${ready}개` : `알 ${ready}개 깨기`;
  const book = `${books + 1}권째 · ${page}/100장 · ${eggNames[slot]}`;
  const waiting = gameStatus.unavailable ? '학습 기록을 다시 확인해 주세요.' : '학습 기록을 확인하고 있어요.';
  const label = !state ? waiting : [action, growing, book, `황금알까지 ${100 - page}장`].join(' · ');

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
  const { prefs, setPrefs, resolvedTheme, info } = useApp();
  const { game, gameStatus } = useContext(GameContext)!;
  const motion = useFigureMotion(resolvedTheme) && !!info;
  const wide = useMinWidth(BP_SPLIT);
  const animateShell = motion && !wide;
  const { ready, next, stage, nextGolden, books } = progress;
  const album = readAlbum(prefs);
  const draws = readDraws(prefs, album);
  const pick = homeCompanion(prefs, album);
  const companion = (f: Friend) => companionFor(prefs, f, album, draws);
  const found = FRIENDS.filter(f => album[f]).length;
  const met = metToday(day, prefs, album);
  const [collection, setCollection] = useState(false);
  const [friend, setFriend] = useState<Friend | null>(null);
  const [reveal, setReveal] = useState<HatchResult | null>(null);
  const [message, setMessage] = useState('');
  const [greeting, setGreeting] = useState(0);
  const [arrival, setArrival] = useState<'loading' | 'landing' | 'landed'>('landed');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const sheet = useRef<HTMLDivElement>(null);
  const origin = useRef<{ friend: Friend; top: number } | null>(null);
  const [crack, setCrack] = useState({ id: 0, taps: 0 });
  const eggId = next?.number ?? 0;
  const taps = crack.id === eggId ? crack.taps : 0;
  const cracked = taps > 0;
  const left = (next?.taps ?? 0) - taps;
  const batch = reveal && reveal.total > 1 ? reveal : null;
  const single = reveal?.total === 1 ? reveal : null;
  const waitingForArt = !!single && arrival === 'loading';
  const meeting = reveal?.meetings.find(m => m.friend === friend);
  const look = friend && companion(friend);
  const profile = friend && FRIEND_DATA[friend];
  const rare = profile?.grade === '특별' || profile?.grade === '전설';
  const golden = friend ? !!single?.golden : next?.golden ?? nextGolden;
  const showEgg = !!next && !collection && !friend && !batch;
  const pinned = pick?.friend === friend;

  useLayoutEffect(() => {
    const body = sheet.current?.parentElement;
    if (!body) return;
    const back = !friend && origin.current;
    body.scrollTop = back ? back.top : 0;
    if (back) {
      const target = sheet.current?.querySelector<HTMLElement>(`[data-friend="${back.friend}"]`);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: 'nearest' });
      origin.current = null;
    }
  }, [friend, collection, batch]);

  useEffect(() => {
    if (!showEgg || busy) return;
    const state = readGame(prefs);
    if (!state) return;
    // Preview just this egg without saving. The serialized opening still reads fresh preferences.
    const { patch, result } = hatchEggs(prefs, state.start, day < state.day ? state.day : day, eggId, eggId);
    preloadFriend(companionFor(prefs, result.meetings[0].friend, patch['friends.album'], patch['friends.draws']));
  }, [showEgg, busy, prefs, day, eggId]);

  useEffect(() => {
    if (!showEgg) return;
    if (!cracked) {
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
    const big = result?.golden || result?.meetings.some(m => ['특별', '전설'].includes(FRIEND_DATA[m.friend].grade));
    const finish = big ? 'complete' : 'milestone';
    playStudySound(result ? finish : 'good', { enabled: resolveSoundEffects(prefs, info), combo: tap || 1 });
    triggerHaptic(result ? finish : tap ? 5 + 3 * tap : 'flip', resolveHaptics(prefs, info));
  }

  function select(animal: Friend | null) {
    if (animal) origin.current = { friend: animal, top: sheet.current?.parentElement?.scrollTop ?? 0 };
    setMessage('');
    setGreeting(0);
    setFriend(animal);
  }

  function changePage(toCollection: boolean, animal: Friend | null = null) {
    origin.current = null;
    setCollection(toCollection);
    setReveal(null);
    setGreeting(0);
    setMessage('');
    setFriend(animal);
  }

  async function checkEgg(action: 'tap' | 'all' | 'retry') {
    if (writing.current) return;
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
      setArrival(result.total === 1 ? 'loading' : 'landed');
      setGreeting(0);
      setFriend(result.total === 1 ? result.meetings[0].friend : null);
      setReveal(result);
      feedback(target.taps, result);
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  async function dressOrPin(choice?: Look) {
    if (!look || writing.current) return;
    const { friend, crowned } = look;
    const patch = choice ? lookPatch(prefs, friend, choice) : { 'friends.home': pinned ? null : { friend, crowned } };
    if (!patch) {
      setMessage('모습을 저장할 수 없어요. 만남 기록을 확인해 주세요.');
      return;
    }
    writing.current = true;
    setBusy(true);
    try {
      if (await setPrefs(patch)) {
        setMessage('');
        if (choice) sheet.current?.querySelector('.amgi-hatch-scene')?.scrollIntoView({ block: 'nearest' });
        feedback();
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  const eggTitle = next ? busy ? '알을 열고 있어요' : `${golden ? '황금알' : '알'}을 ${left}번${cracked ? ' 더' : ''} 톡!`
    : growth[stage];
  const eggDetail = next ? cracked ? '껍질에 금이 가고 있어요.' : '어떤 친구가 나올까요?'
    : !progress.page && !books ? found ? '모은 친구는 그대로예요. 지금부터 새 책을 채워요.' : '지금부터 10장을 공부하면 첫 친구를 만나요.'
    : '내일도 여기서 이어가요.';
  const eggLabel = next
    ? `${next.number === 1 ? '첫' : '누적 ' + next.number + '번째'} ${golden ? '황금알' : '알'} 깨기 · ${left}번 남았어요` : eggTitle;
  const back = !!friend && (collection || !!batch);
  const nextAction = back ? collection ? '도감 목록' : '모두 열기 결과'
    : reveal ? ready ? `다음 ${next?.golden ? '황금알' : '알'}` : '알 보기' : null;

  return (
    <SheetOrDialog open dismissible={!busy} title="오늘의 친구" onClose={close} maxWidth={440}
      footer={<div className="amgi-hatch-footer">
        <button type="button" className={`amgi-btn ${nextAction ? 'amgi-btn-secondary' : 'amgi-btn-primary'}`}
          disabled={busy} onClick={close}>{fromHome ? '홈으로' : '학습으로 돌아가기'}</button>
        {nextAction && <button type="button" className={`amgi-btn amgi-btn-primary ${back ? 'amgi-album-back' : 'amgi-next-egg'}`}
          onClick={() => back ? select(null) : changePage(false)} disabled={busy}>
          {back && <IconArrowLeft size={16}/>}{nextAction}{!back && <IconChevronRight size={16}/>}
        </button>}
      </div>}>
      <div ref={sheet} className={`amgi-hatch-game ${collection ? 'is-book' : ''} ${single || (batch && !friend) ? 'is-reveal' : ''}`}>
        <div className="amgi-hatch-tabs" role="group" aria-label="친구 보기">
          <button type="button" aria-pressed={!collection} onClick={() => changePage(false)} disabled={busy}>
            <IconSpark size={17}/>모은 알{ready > 0 && <b aria-label={`${ready}개`}>{ready > 99 ? '99+' : ready}</b>}
          </button>
          <button type="button" aria-pressed={collection} onClick={() => changePage(true)} disabled={busy}>
            <IconBook size={17}/>내 도감 <b>{found}/{FRIENDS.length}</b>
          </button>
        </div>
        {gameStatus.unavailable && <div className="amgi-hatch-retry" role="status">
          기록을 확인하지 못했어요.
          <button type="button" disabled={busy} onClick={() => void checkEgg('retry')}>다시 확인</button>
        </div>}
        {message && <p role="status">{message}</p>}

        {collection && !friend ? <FriendAlbum album={album} home={pick?.friend} companion={companion}
          busy={busy} select={select} />
        : !started && !collection ? !gameStatus.unavailable && <p role="status">학습 기록을 확인하고 있어요.</p>
        : batch && !friend ? <BatchResults result={batch} companion={companion} select={select} />
        : <div className="amgi-hatch-scene" data-grade={profile?.grade}>
          <div className={`amgi-hatch-sky ${look?.crowned ? 'is-royal' : ''} ${golden ? 'is-golden' : ''} ${rare ? 'is-rare' : ''}`}>
            {resolvedTheme !== 'eink' && <img className="amgi-hatch-stage" alt="" draggable={false}
              src={artUrl(resolvedTheme === 'dark' || look?.crowned || profile?.grade === '전설' ? 'night' : 'garden')} />}
            <span className="amgi-hatch-glints" aria-hidden="true"><i/><i/><i/><i/></span>
            <span className="amgi-toy-shadow" />
            {waitingForArt && <span className="amgi-hatch-egg" aria-hidden="true"><Egg cracked /></span>}
            {animateShell && single && !waitingForArt && <Shell />}
            {look && profile ? (
              <>
                {single && !waitingForArt && motion && <span className="amgi-hatch-burst" aria-hidden="true">
                  <i/><i/><i/><i/><i/><i/>
                  {(golden || rare) && <><i/><i/><i/><i/><i/><i/></>}
                </span>}
                <button type="button" className="amgi-hatch-friend" autoFocus aria-busy={waitingForArt}
                  aria-label={`${profile.nickname}에게 인사하기`}
                  onClick={() => { if (!waitingForArt) { setGreeting(n => n + 1); feedback(); } }}>
                  <span key={look.outfit ? look.friend : look.friend + greeting}
                    className={waitingForArt ? 'is-loading' : single && !greeting ? 'is-hatching' : look.outfit ? '' : 'is-greeting'}
                    onAnimationEnd={e => { if (e.animationName === 'amgi-hatch-pop') setArrival('landed'); }}>
                    <FriendArt {...look} greeting={greeting}
                      onReady={waitingForArt ? () => setArrival('landing') : undefined}
                      play={motion && (!single || arrival === 'landed' || greeting > 0)} />
                  </span>
                </button>
              </>
            ) : (
              <button type="button" aria-label={eggLabel} aria-busy={busy} aria-disabled={busy || !next}
                disabled={!next} className="amgi-hatch-egg" onKeyDown={eggKeyDown} onClick={() => void checkEgg('tap')}>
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
            {friend && profile ? <>
              <strong><GradeBadge grade={profile.grade} />{friend} {profile.nickname}{single && ' 등장!'}</strong>
              {meeting ? <MeetingReward meeting={meeting} />
                : <p>{draws[friend].toLocaleString()}번째 만남 · 별 {album[friend]?.length}개</p>}
              <p className="amgi-friend-hello">{greeting % 2 ? profile.reply : profile.hello}</p>
            </> : <>
              <strong>{!next && golden && <b>황금알</b>}{eggTitle}</strong>
              <p>{eggDetail}</p>
            </>}
          </div>
          {friend && <div className="amgi-look-actions">
            {!collection && <button type="button" disabled={busy} onClick={() => changePage(true, friend)}>
              <IconBook size={16}/>옷 고르기
            </button>}
            <button type="button" className="amgi-hatch-pin" aria-pressed={pinned}
              disabled={busy} onClick={() => void dressOrPin()}>
              {pinned ? <IconCheck size={16}/> : <IconStar size={16}/>}
              {pinned ? '홈에서 빼기' : '홈에 두기'}
            </button>
          </div>}
          {showEgg && (ready > 1 || !motion) && <button type="button" className="amgi-hatch-all"
            disabled={busy} onKeyDown={eggKeyDown} onClick={() => void checkEgg('all')}>
            <IconSpark size={17}/>{ready > 1 ? `알 ${ready.toLocaleString()}개 모두 열기` : '한 번에 열기'}
          </button>}
        </div>}

        {collection && look && <Wardrobe companion={look} count={draws[look.friend]}
          days={album[look.friend]?.length ?? 0} busy={busy} change={choice => void dressOrPin(choice)} />}
        {!collection && <>
          {books > 0 && <p className="amgi-book-done">
            <IconBook size={16}/> 책 {books.toLocaleString()}권 완성! · 누적 {(books * 100 + progress.page).toLocaleString()}장
          </p>}
          {started && <BookProgress progress={progress} />}
          <div className="amgi-hatch-head">
            <strong>오늘 만난 친구</strong>
            {started && <span>모은 알 {ready.toLocaleString()}개</span>}
          </div>
          {met.length > 0 ? <div className="amgi-friend-album is-today" role="group" aria-label="오늘 만난 친구">
            {met.map(animal => (
              <button type="button" key={animal} disabled={busy}
                aria-label={`${animal} ${FRIEND_DATA[animal].nickname} · ${draws[animal]}번째 만남`}
                aria-pressed={friend === animal} onClick={() => changePage(true, animal)}>
                <FriendThumbnail {...companion(animal)} />
                {FRIEND_DATA[animal].nickname}
              </button>
            ))}
          </div> : <p>알을 열면 여기에 친구가 모여요.</p>}
          <p>‘다시’도 한 장이에요. 날이 바뀌어도 모은 알과 진행도는 그대로예요.</p>
        </>}
      </div>
    </SheetOrDialog>
  );
}
