import { configByPrefix, setConfigJson } from '../anki/config';
import { collectionStamp } from '../anki/noteFields';
import type { HostPrefs } from '../host';
import { inRange, safeLink, validMock, validPair, type Book, type Mock, type Session, type Timer } from './companion';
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
    && inRange(b.unit, 0, 2) && inRange(b.total, 1, 9999) && inRange(b.current, 1, b.total + 1)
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

// Last metadata edit wins, but simultaneous completions of the same unit count only once.
export function union(parts: Records[]): Records {
  const books = new Map<string, Book>();
  for (const b of sorted(parts.flatMap(p => p.books))) {
    const current = Math.max(books.get(b.id)?.current ?? 1, b.current);
    books.set(b.id, { ...b, current, total: Math.max(current - 1, b.total) });
  }
  const unique = <T extends Session | Mock>(items: T[]) => sorted([...new Map(items.map(x => [x.id, x])).values()]);
  return { books: sorted([...books.values()]), sessions: unique(parts.flatMap(p => p.sessions)),
    mocks: unique(parts.flatMap(p => p.mocks)) };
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

export async function readRecords(domain: Domain, signal?: AbortSignal, knownStamp?: string) {
  const start = prefix(domain);
  const [stamp, values] = await Promise.all([knownStamp ?? collectionStamp(signal), configByPrefix(start, signal)]);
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
export function records(store: Store, prefs: HostPrefs) {
  const all = new Map(store.parts);
  const journal = local(store, prefs);
  if (journal) all.set(journal.writer, own(store, journal));
  return union([...all.keys()].sort().map(k => all.get(k)!));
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
    const journal = local(store, await device.read()) ?? { writer: writerId(), stamp, records: union([]) };
    const added = { books: change.book ? [change.book] : [], sessions: change.session ? [change.session] : [],
      mocks: change.mock ? [change.mock] : [] };
    const next = clean(union([own(store, journal), added]), domain);
    for (const key of ['books', 'sessions', 'mocks'] as const) {
      if (added[key].length && !next[key].some(r => r.id === added[key][0].id)) throw new Error('Invalid record');
    }
    const updated = { ...journal, records: next };
    const patch = { [pref(domain)]: updated, ...(change.session && timerPatch(stamp)) };
    if (!await device.write(patch)) throw new Error('Local write failed');
    return publish(store, updated, device);
  });
}
