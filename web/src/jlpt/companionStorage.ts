import { configByPrefix, setConfigJson } from '../anki/config';
import { collectionStamp } from '../anki/noteFields';
import type { HostPrefs } from '../host';
import { inRange, live, safeLink, timerSession, validMock, validPair, type Book, type Mock, type Session, type Timer } from './companion';
import { writerId } from './questions/storage';
import { validDate } from './settings';

export type Domain = 'practice' | 'mock';
export interface Records { books: Book[]; sessions: Session[]; mocks: Mock[] }
type Change = { book?: Book; session?: Session; mock?: Mock };
interface Journal { writer: string; stamp: string; records: Records }
const prefix = (domain: Domain) => 'myamgi.jlpt.' + domain + '1.';
const pref = (domain: Domain) => 'jlpt.' + domain + '.v1';
const timerKey = 'jlpt.timer.v1';
const id = (s: string) => typeof s === 'string' && /^[a-f0-9]{24}$/.test(s);
const skill = (s: string) => s === 'reading' || s === 'listening';
const stampOk = (n: number) => Number.isSafeInteger(n) && n > 0;

export function timerPatch(stamp: string, timer?: Timer) {
  return { [timerKey]: timer ? { stamp, ...timer } : null };
}

export function activeTimer(stamp: string, prefs: HostPrefs): Timer | undefined {
  const t = prefs[timerKey] as Timer & { stamp: string } | undefined;
  if (t?.stamp === stamp && skill(t.skill) && stampOk(t.start) && (!t.end || stampOk(t.end))) return t;
}

function validBook(b: Book) {
  return skill(b.skill) && typeof b.title === 'string' && b.title.trim() && b.title.length <= 100
    && (b.archived === undefined || typeof b.archived === 'boolean') && inRange(b.unit, 0, 2) && inRange(b.total, 1, 9999) && inRange(b.current, 1, b.total + 1)
    && validDate(b.deadline) && typeof b.link === 'string' && b.link.length <= 1024 && (!b.link || safeLink(b.link));
}
function validSession(s: Session) {
  return skill(s.skill) && validDate(s.day) && inRange(s.minutes, 1, 1440)
    && (s.correct === undefined && s.total === undefined || validPair(s.correct, s.total))
    && Array.isArray(s.reasons) && s.reasons.length <= 2 && s.reasons.every(r => inRange(r, 0, 4));
}

function sorted<T extends { id: string; at: number }>(rows: T[]) {
  return rows.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

// The last edit of each row wins by `at`, whichever device wrote it.
export function union(parts: Records[]): Records {
  const latest = <T extends { id: string; at: number }>(rows: T[]) =>
    sorted([...new Map(sorted(rows).map(row => [row.id, row])).values()]);
  return { books: latest(parts.flatMap(p => p.books)), sessions: latest(parts.flatMap(p => p.sessions)),
    mocks: latest(parts.flatMap(p => p.mocks)) };
}

function clean(input: unknown, domain: Domain): Records {
  const r = input as Partial<Records> | undefined;
  const take = <T extends { id: string; at: number }>(rows: T[] | undefined, count: number, valid: (row: T) => unknown) =>
    Array.isArray(rows) ? rows.slice(-count).filter(x => x && id(x.id) && stampOk(x.at) && valid(x)) : [];
  return {
    books: domain === 'practice' ? take(r?.books, 32, validBook) : [],
    sessions: domain === 'practice' ? take(r?.sessions, 1024, validSession) : [],
    mocks: domain === 'mock' ? take(r?.mocks, 128, validMock) : [],
  };
}

export async function readRecords(domain: Domain, signal?: AbortSignal, knownStamp?: string, config?: Record<string, unknown>) {
  const start = prefix(domain);
  const [stamp, values] = await Promise.all([knownStamp ?? collectionStamp(signal), config ?? configByPrefix(start, signal)]);
  const parts = new Map<string, Records>();
  for (const [key, value] of Object.entries(values)) {
    if (!key.startsWith(start)) continue;
    const writer = key.slice(start.length);
    if (id(writer)) parts.set(writer, clean(value, domain));
  }
  return { domain, stamp, parts, restored: false };
}
export type Store = Awaited<ReturnType<typeof readRecords>>;

function local(store: Store, prefs: HostPrefs) {
  const journal = prefs[pref(store.domain)] as Journal | undefined;
  return journal?.stamp === store.stamp && id(journal.writer) ? journal : undefined;
}
function own(store: Store, journal: Journal) {
  return union([store.parts.get(journal.writer) ?? union([]), clean(journal.records, store.domain)]);
}
function everything(store: Store, journal?: Journal) {
  const all = new Map(store.parts);
  if (journal) all.set(journal.writer, own(store, journal));
  return union([...all.keys()].sort().map(k => all.get(k)!));
}
export function records(store: Store, prefs: HostPrefs): Records {
  const { books, sessions, mocks } = everything(store, local(store, prefs));
  return { books: books.filter(live.book), sessions: sessions.filter(live.dated), mocks: mocks.filter(live.dated) };
}

// Serialize repair and saves so a stale repair cannot overwrite a new log.
let writes = Promise.resolve();
function enqueue<T>(work: () => Promise<T>) {
  const pending = writes.then(work);
  writes = pending.then(() => {}, () => {});
  return pending;
}

interface Device {
  read: () => Promise<HostPrefs>;
  write: (patch: HostPrefs) => Promise<boolean>;
  dirty: () => void;
}
async function publish(store: Store, journal: Journal, device: Device) {
  const { writer, records } = journal;
  if (store.parts.has(writer) && JSON.stringify(union([store.parts.get(writer)!]), ordered)
    === JSON.stringify(records, ordered)) return true;
  try {
    await setConfigJson(prefix(store.domain) + writer, records);
    store.parts.set(writer, records);
    device.dirty();
    return true;
  } catch { return false; }
}

function ordered(_: string, value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value;
}

export function repair(store: Store, device: Device, signal?: AbortSignal) {
  return enqueue(async () => {
    signal?.throwIfAborted();
    const journal = local(store, await device.read());
    signal?.throwIfAborted();
    if (!journal) return 'ready';
    const before = store.parts.get(journal.writer);
    const ok = await publish(store, { ...journal, records: clean(own(store, journal), store.domain) }, device);
    if (ok && store.parts.get(journal.writer) !== before) store.restored = true;
    return !ok ? 'failed' : store.restored ? 'restored' : 'ready';
  });
}

export function saveRecord(store: Store, change: Change, device: Device) {
  return enqueue(async () => {
    const { domain, stamp } = store;
    const prefs = await device.read();
    const journal = local(store, prefs) ?? { writer: writerId(), stamp, records: union([]) };
    const before = everything(store, journal);
    // A correction must beat every copy of its row, whichever device wrote it. The smallest
    // step keeps two mocks from one day in the order they were taken.
    const stamped = <T extends { id: string; at: number }>(rows: T[], row?: T) => {
      const prior = row && rows.find(r => r.id === row.id);
      return !row ? [] : [prior ? { ...row, at: Math.max(row.at, prior.at + 1) } : row];
    };
    const added = { books: stamped(before.books, change.book), sessions: stamped(before.sessions, change.session),
      mocks: stamped(before.mocks, change.mock) };
    // Only its own session ends the timer. Correcting an old one, or adding one by hand, must not
    // discard a running clock.
    const running = activeTimer(stamp, prefs);
    const finished = running && change.session?.id === timerSession(running);
    const next = clean(union([own(store, journal), added]), domain);
    for (const key of ['books', 'sessions', 'mocks'] as const) {
      if (added[key].length && !next[key].some(r => r.id === added[key][0].id)) throw new Error('Invalid record');
    }
    const updated = { ...journal, records: next };
    const patch = { [pref(domain)]: updated, ...(finished && timerPatch(stamp)) };
    if (!await device.write(patch)) throw new Error('Local write failed');
    return publish(store, updated, device);
  });
}
