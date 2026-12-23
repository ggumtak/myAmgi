import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { useApp } from '../context/AppContext';
import { host } from '../host';
import { SheetOrDialog, useToast } from '../ui';
import { activeBooks, archivedBooks, bookPace, elapsed, finishedBooks, removedBook, safeLink, skills, skillTarget as target, timerDay, timerSession, units, nextAt, restoredBook, type Book, type Session, type Skill, type Timer } from './companion';
import { displayTicks } from './displayTicks';
import { activeTimer, timerPatch } from './companionStorage';
import { InlineRetry, retryLabel } from './InlineRetry';
import { DeleteSheet, readScore, RecordActions, SessionEdit, SessionFields, SessionRecords } from './Records';
import { copy } from '../copy/remaining';
import { writerId } from './questions/storage';
import type { Plan } from './usePlan';

type Practice = NonNullable<Plan['practice']>;
const audioKey = 'jlpt.audioLink.v1';
const unitName = (b: Book) => b.current + units[b.unit];

function BookSetup({ book, skill, deadline, practice, close }: {
  book?: Book; skill: Skill; deadline: string; practice: Practice; close: () => void;
}) {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A finished book sits one past its last unit.
  const finished = !!book && book.current > book.total;
  const [done, setDone] = useState(finished);
  // One form is one book, also when its save is repeated after a lost reply.
  const [newId] = useState(writerId);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    const current = Number(data.get('current'));
    const total = Number(data.get('total'));
    const title = String(data.get('title')).trim();
    const link = String(data.get('link')).trim();
    if (!title || current > total || (link && !safeLink(link))) return setError('제목과 현재 위치, 링크를 확인해 주세요.');
    if (finished && !done && !book.archived && activeBooks(practice.books, skill).length >= 2) {
      return setError(copy['book.reopenFull'](skills[skill]));
    }
    setBusy(true);
    try {
      await practice.save({ book: {
        id: book?.id ?? newId, at: book ? nextAt(book) : Date.now(), skill, title, current: done ? total + 1 : current, total,
        unit: Number(data.get('unit')), deadline: String(data.get('deadline')), link, ...(book?.archived && { archived: true }),
      } });
      close();
    } catch { setError('저장하지 못했어요. 다시 시도해 주세요.'); }
    finally { setBusy(false); }
  }
  return (
    <SheetOrDialog open title={skills[skill] + ' 교재 설정'} onClose={close} dismissible={!busy}
      footer={<button className="amgi-btn amgi-btn-primary" type="submit" form="jlpt-book" disabled={busy}>저장</button>}>
      {book && !finished && !book.archived && <button type="button" className="amgi-btn amgi-btn-secondary" disabled={busy}
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          try {
            await practice.save({ book: { ...book, archived: true, at: nextAt(book) } });
            showToast('교재를 보관했어요. 보관한 교재에서 복원할 수 있어요.', 'success');
            close();
          }
          catch { setError('저장하지 못했어요. 다시 시도해 주세요.'); }
          finally { setBusy(false); }
        }}>교재 보관</button>}
      <form className="jlpt-section jlpt-form jlpt-companion" id="jlpt-book" onSubmit={save}>
        <label>교재 제목<input name="title" className="amgi-input" maxLength={100} required defaultValue={book?.title} /></label>
        <div className="jlpt-fields jlpt-numbers">
          <label>단위<select name="unit" className="amgi-select" defaultValue={book?.unit}>
            {units.map((u, i) => <option key={u} value={i}>{u}</option>)}
          </select></label>
          <label>현재 위치<input type="number" inputMode="numeric" name="current" required min={1}
            max="9999" className="amgi-input" onChange={() => setDone(false)} defaultValue={finished ? book.total : book?.current ?? 1} /></label>
          <label>전체<input type="number" inputMode="numeric" name="total" required min="1" max="9999"
            className="amgi-input" onChange={() => setDone(false)} defaultValue={book?.total} /></label>
        </div>
        {finished && <label><input type="checkbox" name="finished" checked={done} onChange={e => setDone(e.target.checked)} /> {copy['book.finishedCheck']}</label>}
        <label>완료 목표일<input name="deadline" className="amgi-input" type="date" required defaultValue={book?.deadline ?? deadline} /></label>
        <label>교재·음원 링크 (선택)<input name="link" type="url" placeholder="https://" maxLength={1024}
          className="amgi-input" defaultValue={book?.link} /></label>
        {error && <div role="status">{error}</div>}
      </form>
    </SheetOrDialog>
  );
}

const position = (b: Book) => `${Math.min(b.current, b.total)} / ${b.total}${units[b.unit]}${b.link ? ' · 링크 있음' : ''}`;

export function ArchivedBooks({ skill, books, save, restored, edit, remove }: {
  skill: Skill; books: Book[]; save: Practice['save']; restored: (id: string) => void;
  edit: (book: Book) => void; remove: (book: Book) => void;
}) {
  const [busy, setBusy] = useState<string>();
  const [failed, setFailed] = useState(false);
  const lock = useRef(false);
  const archived = archivedBooks(books, skill);
  const active = activeBooks(books, skill);
  const full = active.length >= 2;
  async function restore(book: Book) {
    if (lock.current || full) return;
    lock.current = true;
    setBusy(book.id);
    setFailed(false);
    try {
      await save({ book: restoredBook(book) });
      restored(book.id);
    } catch { setFailed(true); }
    finally {
      lock.current = false;
      setBusy(undefined);
    }
  }
  if (!archived.length) return null;
  return (
    <details className="jlpt-archived">
      <summary>보관한 교재 {archived.length}권</summary>
      <div className="jlpt-archived-body">
        {full && <div className="jlpt-muted">{skills[skill]} 교재 2권({active[0].title} · {active[1].title})을 쓰고 있어요. 복원하려면 먼저 한 권을 보관해 주세요.</div>}
        <ul>
          {archived.map(b => (
            <li key={b.id} className="jlpt-line">
              <div>
                <strong>{b.title}</strong>
                <div className="jlpt-muted">{position(b)}</div>
              </div>
              <RecordActions name={b.title} edit={() => edit(b)} remove={() => remove(b)}>
                <button type="button" className="amgi-btn amgi-btn-secondary" aria-label={b.title + ' 복원'}
                  disabled={full || busy !== undefined} onClick={() => restore(b)}>{busy === b.id ? '복원 중…' : '복원'}</button>
              </RecordActions>
            </li>
          ))}
        </ul>
        {failed && <div role="status">복원하지 못했어요. 다시 시도해 주세요.</div>}
      </div>
    </details>
  );
}

// A book marked finished by mistake leaves the launchers, so this list is the way back.
export function FinishedBooks({ skill, books, edit, remove }: {
  skill: Skill; books: Book[]; edit: (book: Book) => void; remove: (book: Book) => void;
}) {
  const finished = finishedBooks(books, skill);
  if (!finished.length) return null;
  return (
    <div className="jlpt-section">
      <strong>{copy['book.finished'](finished.length)}</strong>
      <ul className="jlpt-records">
        {finished.map(b => (
          <li key={b.id} className="jlpt-line">
            <div className="jlpt-record-name">
              <strong>{b.title}</strong>
              <div className="jlpt-muted">{position(b)}</div>
            </div>
            <RecordActions name={b.title} edit={() => edit(b)} remove={() => remove(b)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function useClock(timer: Timer) {
  const { prefs } = useApp();
  const [now, setNow] = useState(Date.now);
  const mono = prefs.theme === 'eink';
  useEffect(() => displayTicks(() => setNow(Date.now()), mono ? 60000 : 1000), [mono]);
  const { seconds } = elapsed(timer, now);
  return { seconds, time: Math.floor(seconds / 60) + (mono ? '분' : ':' + String(seconds % 60).padStart(2, '0')) };
}

function Elapsed({ timer }: { timer: Timer }) {
  return <span role="timer" className="tabular">{useClock(timer).time}</span>;
}

function Clock({ timer }: { timer: Timer }) {
  const { seconds, time } = useClock(timer);
  const overtime = seconds >= target * 60;
  return (
    <div className="jlpt-clock">
      <div className="jlpt-line">
        <strong role="timer">{time}</strong>
        <span>{overtime ? '목표보다 더 공부 중이에요' : `목표 ${target}분`}</span>
      </div>
      <div className="amgi-progress amgi-progress-sm" aria-hidden="true">
        <div className="amgi-progress-fill" style={{ width: Math.min(100, 100 * seconds / (target * 60)) + '%' }} />
      </div>
    </div>
  );
}

const alert = (e: HTMLElement | null) => e?.scrollIntoView({ block: 'nearest' });

export function DiscardConfirm({ minutes, keep, discard }: { minutes: number; keep: () => void; discard: () => void }) {
  return (
    <SheetOrDialog open title={copy['session.discardTitle'](minutes)} onClose={keep}
      footer={<>
        <button type="button" className="amgi-btn amgi-btn-danger" onClick={discard}>{copy['session.discard']}</button>
        <button type="button" className="amgi-btn amgi-btn-primary" onClick={keep}>{copy['session.discardKeep']}</button>
      </>}>
      <div>{copy['session.discardBody']}</div>
    </SheetOrDialog>
  );
}

/** The sheet opens where a button was just tapped. The rest of a double tap must not end the clock it started. */
const SECOND_PRESS_MS = 600;
function useSettledPress(step: unknown) {
  const since = useRef(0);
  const pressed = useRef<number>(undefined);
  useLayoutEffect(() => { since.current = performance.now(); }, [step]);
  return (act?: () => void) => ({
    onPointerDown: () => { pressed.current = performance.now(); },
    onClick: (e: MouseEvent) => {
      const at = pressed.current ?? performance.now();
      pressed.current = undefined;
      // The keyboard aims at what is there, so only presses count.
      if (e.detail > 0 && at - since.current < SECOND_PRESS_MS) return e.preventDefault();
      act?.();
    },
  });
}

function SessionSheet({ plan, practice, timer, book, close }: {
  plan: Plan; practice: Practice; timer: Timer; book?: Book; close: () => void;
}) {
  const { prefs, setPrefs } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selected, select] = useState<number[]>([]);
  const [link, setLink] = useState(book?.link || String(prefs[audioKey] ?? ''));
  const [edit, setEdit] = useState(!link);
  const [discard, setDiscard] = useState<number>();
  const [moved, setMoved] = useState<boolean>();
  const [unanswered, setUnanswered] = useState(false);
  const listening = timer.skill === 'listening';
  const settled = useSettledPress(!!timer.end);
  const { minutes, capped } = elapsed(timer, Date.now());
  const advance = book && book.current === timer.unit && book.current <= book.total;
  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await action(); }
    catch { setError('잠시 문제가 생겼어요. 다시 시도해 주세요.'); }
    finally { setBusy(false); }
  }
  async function update(next?: Timer) {
    if (!await setPrefs(timerPatch(practice.stamp, next))) throw new Error('Timer write failed');
    if (!next) close();
  }
  async function open() {
    if (!safeLink(link)) return setError('링크를 확인해 주세요.');
    if (book && link !== book.link) await practice.save({ book: { ...book, at: nextAt(book), link } });
    if (!book && !await setPrefs({ [audioKey]: link })) throw new Error('Link write failed');
    setEdit(false);
    await host.platformOpenExternal(link);
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const score = readScore(data);
    // The book must neither stay behind nor move on without her saying so.
    setUnanswered(!!advance && moved === undefined);
    if (advance && moved === undefined) return;
    if (!score) return setError('정답 수와 전체 문제 수를 함께 확인해 주세요.');
    void perform(async () => {
      const at = Date.now();
      await practice.save({
        session: { id: timerSession(timer), at, day: timerDay(timer, plan), minutes: Number(data.get('minutes')),
          skill: timer.skill, book: book?.id, ...score, reasons: selected },
        book: advance && moved ? { ...book, current: book.current + 1, at: nextAt(book, at) } : undefined,
      });
      close();
    });
  }
  return (
    <SheetOrDialog open title={skills[timer.skill] + (timer.end ? ' 기록' : ' 연습')} onClose={close} dismissible={!busy}
      footer={timer.end
        ? <button className="amgi-btn amgi-btn-primary" form="jlpt-finish" type="submit" disabled={busy} {...settled()}>기록 저장</button>
        : <button className="amgi-btn amgi-btn-primary" type="button" disabled={busy}
          {...settled(() => void perform(() => update({ ...timer, end: Date.now() })))}>마치고 시간 입력</button>}>
      <div className="jlpt-section jlpt-companion">
        {book && <strong>{book.title} · {timer.unit}{units[book.unit]}</strong>}
        {!timer.end ? (
          <>
            {(listening || book?.link) && (
              <>
                {edit && <label>링크<input type="url" className="amgi-input" placeholder="https://" maxLength={1024}
                  value={link} onChange={e => setLink(e.target.value)} /></label>}
                <div className="jlpt-line">
                  <button type="button" className="amgi-btn amgi-btn-blue" disabled={busy || !link}
                    onClick={() => perform(open)}>{listening ? '음원 열기' : '교재 열기'}</button>
                  {!edit && <button type="button" className="amgi-btn amgi-btn-secondary" onClick={() => setEdit(true)}>링크 수정</button>}
                </div>
              </>
            )}
            <Clock timer={timer} />
          </>
        ) : (
          <form id="jlpt-finish" className="jlpt-section jlpt-form" onSubmit={save}>
            {capped && <strong>90분이 지나 우선 90분으로 맞춰 두었어요. 실제 공부한 시간을 확인해 주세요.</strong>}
            {advance && <div className="jlpt-section jlpt-unit" role="group" aria-label={copy['session.unitDone'](timer.unit + units[book.unit])}>
              <strong>{copy['session.unitDone'](timer.unit + units[book.unit])}</strong>
              <div className="jlpt-chips">
                {[true, false].map(value => (
                  <button key={String(value)} type="button" aria-pressed={moved === value}
                    className={'amgi-btn ' + (moved === value ? 'amgi-btn-blue' : 'amgi-btn-secondary')}
                    onClick={() => { setMoved(value); setUnanswered(false); }}>{copy[value ? 'session.unitYes' : 'session.unitNo']}</button>
                ))}
              </div>
              {unanswered && <div role="alert" ref={alert}>{copy['session.unitMissing']}</div>}
            </div>}
            <SessionFields skill={timer.skill} minutes={minutes} selected={selected} select={select} />
          </form>
        )}
        <button className="amgi-btn amgi-btn-secondary" type="button" disabled={busy} {...settled(() => {
          // A clock opened by mistake goes at once. Real minutes are asked about first.
          const spent = elapsed(timer, Date.now());
          if (spent.seconds < 60) void perform(() => update());
          else setDiscard(Math.floor(spent.seconds / 60));
        })}>{copy['session.discard']}</button>
        {error && <div role="status">{error}</div>}
        {discard !== undefined && <DiscardConfirm minutes={discard} keep={() => setDiscard(undefined)}
          discard={() => { setDiscard(undefined); void perform(() => update()); }} />}
      </div>
    </SheetOrDialog>
  );
}

/** One clock at a time. The notice at the top of Today and the list below share it. */
export function useSession(practice?: Practice) {
  const { prefs, setPrefs } = useApp();
  const [show, setShow] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<Timer>();
  const [choice, choose] = useState<Partial<Record<Skill, string>>>({});
  const timer = practice && activeTimer(practice.stamp, prefs);
  // Saving clears the clock at once and puts it back when it fails. The open sheet must outlast that,
  // or the answers typed into it are gone.
  const held = useRef<{ stamp: string; timer: Timer }>(undefined);
  if (timer) held.current = { stamp: practice.stamp, timer };
  const open = show ? timer ?? (held.current?.stamp === practice?.stamp ? held.current?.timer : undefined) : undefined;
  async function begin(t: Timer) {
    if (!practice || pending) return;
    setPending(true);
    const ok = await setPrefs(timerPatch(practice.stamp, t));
    setPending(false);
    setFailed(ok ? undefined : t);
    setShow(ok);
  }
  function book(skill: Skill) {
    const books = practice ? activeBooks(practice.books, skill) : [];
    return books.find(b => b.id === choice[skill]) ?? books[0];
  }
  function start(skill: Skill) {
    if (timer) return setShow(true);
    const reading = book(skill);
    void begin({ skill, start: Date.now(), book: reading?.id, unit: reading?.current });
  }
  return { timer, open, setShow, pending, failed, begin, book, choice, choose, start };
}
type SessionControl = ReturnType<typeof useSession>;

export function RunningSession({ timer, setShow }: SessionControl) {
  if (!timer) return null;
  return (
    <button type="button" className="amgi-btn jlpt-launch" onClick={() => setShow(true)}>
      <strong>{timer.end ? copy['session.unsaved'] : copy['session.running'](skills[timer.skill])}</strong>
      <Elapsed timer={timer} />
    </button>
  );
}

export function Practice({ plan, session }: { plan: Plan; session: SessionControl }) {
  const { practice } = plan;
  const { timer, open, setShow, pending, failed, begin, choice, choose, start } = session;
  const [editing, setEditing] = useState<{ skill: Skill; book?: Book }>();
  const [removing, setRemoving] = useState<Book>();
  const [adding, setAdding] = useState<Session>();
  const spent = plan.skills;
  if (plan.retryJournals && !practice && !plan.minutes) return null;
  return (
    <li id="jlpt-practice" className="jlpt-task jlpt-section" tabIndex={-1}>
      <div className="jlpt-line"><h3>독해·청해</h3>{!spent ? plan.minutes > 0 && <strong>오늘 {plan.minutes}분</strong>
        : Object.values(spent).every(n => n >= target) && <strong className="jlpt-done">완료</strong>}</div>
      {practice && <>
        {practice.unsynced && <InlineRetry message="이 기기에 저장했어요. 동기화를 다시 시도해 주세요." retry={practice.retry} />}
        {failed && <button type="button" className="amgi-btn amgi-btn-secondary" onClick={() => begin(failed)}>{retryLabel}</button>}
        {(Object.keys(skills) as Skill[]).map(skill => {
          const books = activeBooks(practice.books, skill);
          const book = session.book(skill);
          const minutes = spent?.[skill] ?? 0;
          const running = timer?.skill === skill;
          return (
            <div className="jlpt-section" key={skill}>
              <button className="amgi-btn jlpt-launch" disabled={pending || (!!timer && !running)} type="button"
                onClick={() => start(skill)}>
                <strong>{skills[skill]} {running ? (timer.end ? '기록 이어 쓰기' : '계속하기') : '시작'}</strong>
                {running ? <Elapsed timer={timer} /> : <span>{book && `${book.title} ${unitName(book)} · `}{target}분</span>}
              </button>
              {timer && !running && <div className="jlpt-muted">{copy['session.otherRunning'](skills[timer.skill])}</div>}
              <div className="jlpt-line"><span>오늘 {minutes} / {target}분</span>
                {minutes >= target && <strong className="jlpt-done">완료</strong>}</div>
              {book && <div className="jlpt-muted">오늘 {bookPace(book, plan.day)}{units[book.unit]} · {book.deadline}까지</div>}
              <div className="jlpt-chips">
                {books.length === 2 && <select className="amgi-select" value={book.id} aria-label={skills[skill] + ' 교재'}
                  onChange={e => choose({ ...choice, [skill]: e.target.value })}>
                  {books.map(b => <option key={b.id} value={b.id}>{b.title}</option>)}
                </select>}
                {book && <button type="button" className="amgi-btn amgi-btn-secondary"
                  aria-label={book.title + ' 교재 수정'} onClick={() => setEditing({ skill, book })}>교재 수정</button>}
                {books.length < 2 && <button type="button" className="amgi-btn amgi-btn-secondary"
                  onClick={() => setEditing({ skill })}>{skills[skill]} 교재 추가</button>}
                {book && <button type="button" className="amgi-btn amgi-btn-secondary jlpt-delete"
                  aria-label={`${book.title} ${copy['book.delete']}`} onClick={() => setRemoving(book)}>{copy['book.delete']}</button>}
              </div>
              <ArchivedBooks skill={skill} books={practice.books} save={practice.save}
                restored={id => choose(old => ({ ...old, [skill]: id }))}
                edit={b => setEditing({ skill, book: b })} remove={setRemoving} />
              <FinishedBooks skill={skill} books={practice.books} edit={b => setEditing({ skill, book: b })} remove={setRemoving} />
            </div>
          );
        })}
        <button type="button" className="amgi-btn amgi-btn-secondary" onClick={() => {
          const skill = spent && spent.reading >= target && spent.listening < target ? 'listening' : 'reading';
          setAdding({ id: writerId(), at: Date.now(), day: plan.day, skill, minutes: 0, book: session.book(skill)?.id, reasons: [] });
        }}>{copy['session.add']}</button>
        <SessionRecords practice={practice} day={plan.day} />
        {adding && <SessionEdit adding session={adding} books={practice.books} day={plan.day} save={practice.save}
          close={() => setAdding(undefined)} />}
        {removing && <DeleteSheet title={copy['book.deleteTitle']} name={removing.title} body={copy['book.deleteBody']}
          remove={() => practice.save({ book: removedBook(removing) })} close={() => setRemoving(undefined)} />}
        {editing && <BookSetup {...editing} deadline={plan.time.deadline} practice={practice} close={() => setEditing(undefined)} />}
        {open && <SessionSheet plan={plan} practice={practice} timer={open}
          book={practice.books.find(b => b.id === open.book)} close={() => setShow(false)} />}
      </>}
    </li>
  );
}
