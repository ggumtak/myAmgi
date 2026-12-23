import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { copy } from '../copy/remaining';
import { SheetOrDialog, useToast } from '../ui';
import { firstDay, newestFirst, reasons, removedSession, skills, validPair, type Book, type Session, type Skill } from './companion';
import type { Plan } from './usePlan';

type Practice = NonNullable<Plan['practice']>;

// Always on screen. An edit or delete behind a menu or a long press is hard to find.
export function RecordActions({ name, edit, remove, children }: {
  name: string; edit: () => void; remove: () => void; children?: ReactNode;
}) {
  return (
    <div className="jlpt-chips jlpt-record-actions">
      {children}
      <button type="button" className="amgi-btn amgi-btn-secondary" aria-label={`${name} ${copy['record.edit']}`}
        onClick={edit}>{copy['record.edit']}</button>
      <button type="button" className="amgi-btn amgi-btn-secondary jlpt-delete" aria-label={`${name} ${copy['record.delete']}`}
        onClick={remove}>{copy['record.delete']}</button>
    </div>
  );
}

export function DeleteSheet({ title, name, body, remove, close }: {
  title: string; name: string; body: string; remove: () => Promise<void>; close: () => void;
}) {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function confirm() {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      await remove();
      showToast(copy['record.deleted'], 'success');
      close();
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return (
    <SheetOrDialog open title={title} onClose={close} dismissible={!busy}
      footer={<>
        <button type="button" className="amgi-btn amgi-btn-secondary" disabled={busy} onClick={close}>{copy['record.cancel']}</button>
        <button type="button" className="amgi-btn amgi-btn-danger" disabled={busy} onClick={confirm}>{copy['record.delete']}</button>
      </>}>
      <div className="jlpt-section jlpt-companion">
        <strong>{name}</strong>
        <div>{body}</div>
        <div className="jlpt-muted">{copy['record.deleteFinal']}</div>
        {failed && <div role="status">{copy['record.deleteFailed']}</div>}
      </div>
    </SheetOrDialog>
  );
}

export function SessionFields({ skill, minutes, correct, total, selected, select }: {
  skill: Skill; minutes?: number; correct?: number; total?: number; selected: number[]; select: (next: number[]) => void;
}) {
  return (
    <>
      <label>공부한 시간 (분)<input className="amgi-input" type="number" inputMode="numeric" required min="1" max="1440"
        name="minutes" defaultValue={minutes} /></label>
      <div className="jlpt-fields jlpt-numbers">
        <label>정답 (선택)<input className="amgi-input" type="number" inputMode="numeric" name="correct" min="0" max="999"
          defaultValue={correct} /></label>
        <label>전체 (선택)<input className="amgi-input" type="number" inputMode="numeric" name="total" min="1" max="999"
          defaultValue={total} /></label>
      </div>
      <strong>어려웠던 점 (최대 2개)</strong>
      <div className="jlpt-chips">
        {reasons.slice(0, skill === 'listening' ? 5 : 4).map((reason, i) => (
          <button type="button" key={i} aria-pressed={selected.includes(i)}
            className={'amgi-btn ' + (selected.includes(i) ? 'amgi-btn-blue' : 'amgi-btn-secondary')}
            disabled={!selected.includes(i) && selected.length === 2}
            onClick={() => select(selected.includes(i) ? selected.filter(n => n !== i) : [...selected, i])}>{reason}</button>
        ))}
      </div>
    </>
  );
}

// Null when only half of the optional score is filled in or it does not add up.
export function readScore(data: FormData) {
  const read = (name: string) => data.get(name) ? Number(data.get(name)) : undefined;
  const score = { correct: read('correct'), total: read('total') };
  return score.correct === undefined && score.total === undefined || validPair(score.correct, score.total) ? score : null;
}

export const sessionName = (s: Session) => `${s.day} · ${skills[s.skill]} · ${s.minutes}분`;

/** Corrects a session, or adds one that was not timed (`adding`). */
export function SessionEdit({ session, books, day, save, close, adding }: {
  adding?: boolean; session: Session; books: Book[]; day: string; save: Practice['save']; close: () => void;
}) {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [skill, setSkill] = useState(session.skill);
  const [selected, select] = useState(session.reasons);
  const options = books.filter(b => b.skill === skill);
  const used = skill === session.skill ? session.book : undefined;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    const score = readScore(data);
    if (!score) return setError('정답 수와 전체 문제 수를 함께 확인해 주세요.');
    setBusy(true);
    setError('');
    try {
      await save({ session: { ...session, ...score, skill, reasons: selected, day: String(data.get('day')),
        minutes: Number(data.get('minutes')), book: String(data.get('book') ?? '') || undefined } });
      showToast(copy[adding ? 'session.added' : 'record.edited'], 'success');
      close();
    } catch { setError('저장하지 못했어요. 다시 시도해 주세요.'); }
    finally { setBusy(false); }
  }
  return (
    <SheetOrDialog open title={copy[adding ? 'session.addTitle' : 'session.editTitle']} onClose={close} dismissible={!busy}
      footer={<button className="amgi-btn amgi-btn-primary" type="submit" form="jlpt-session" disabled={busy}>저장</button>}>
      <form id="jlpt-session" className="jlpt-section jlpt-form jlpt-companion" onSubmit={submit}>
        <div className="jlpt-fields">
          <label>{copy['session.day']}<input className="amgi-input" type="date" name="day" required min={firstDay}
            max={session.day > day ? session.day : day} defaultValue={session.day} /></label>
          <label>{copy['session.skill']}<select className="amgi-select" value={skill} onChange={e => {
            const next = e.target.value as Skill;
            setSkill(next);
            // The last reason only exists for listening.
            if (next === 'reading') select(selected.filter(n => n < 4));
          }}>
            {(Object.keys(skills) as Skill[]).map(s => <option key={s} value={s}>{skills[s]}</option>)}
          </select></label>
        </div>
        {(options.length > 0 || used) && <label>{copy['session.book']}<select key={skill} name="book" className="amgi-select" defaultValue={used ?? ''}>
          <option value="">{copy['session.noBook']}</option>
          {used && !options.some(b => b.id === used) && <option value={used}>{copy['session.goneBook']}</option>}
          {options.map(b => <option key={b.id} value={b.id}>{b.title}</option>)}
        </select></label>}
        <SessionFields skill={skill} minutes={session.minutes || undefined} correct={session.correct} total={session.total}
          selected={selected} select={select} />
        {error && <div role="status">{error}</div>}
      </form>
    </SheetOrDialog>
  );
}

export function SessionRecords({ practice, day }: { practice: Practice; day: string }) {
  const { sessions, books, save } = practice;
  const [count, setCount] = useState(3);
  const [editing, setEditing] = useState<Session>();
  const [removing, setRemoving] = useState<Session>();
  const rows = useMemo(() => [...sessions].sort(newestFirst), [sessions]);
  return (
    <>
      {rows.length > 0 && <div className="jlpt-section">
        <strong>{copy['session.listTitle']}</strong>
        <ul className="jlpt-records">
          {rows.slice(0, count).map(s => {
            const details = [books.find(b => b.id === s.book)?.title, s.total !== undefined && `정답 ${s.correct}/${s.total}`,
              ...s.reasons.map(r => reasons[r])].filter(Boolean).join(' · ');
            return (
              <li key={s.id} className="jlpt-line">
                <div className="jlpt-record-name">
                  <strong>{sessionName(s)}</strong>
                  {details && <div className="jlpt-muted">{details}</div>}
                </div>
                <RecordActions name={sessionName(s)} edit={() => setEditing(s)} remove={() => setRemoving(s)} />
              </li>
            );
          })}
        </ul>
        {rows.length > count && <button type="button" className="amgi-btn amgi-btn-secondary"
          onClick={() => setCount(count + 10)}>{copy['record.more']}</button>}
      </div>}
      {editing && <SessionEdit session={editing} books={books} day={day} save={save} close={() => setEditing(undefined)} />}
      {removing && <DeleteSheet title={copy['session.deleteTitle']} name={sessionName(removing)} body={copy['session.deleteBody']}
        remove={() => save({ session: removedSession(removing) })} close={() => setRemoving(undefined)} />}
    </>
  );
}
