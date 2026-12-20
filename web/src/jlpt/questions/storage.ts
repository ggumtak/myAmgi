import { configByPrefix, getConfigJson, setConfigJson } from '../../anki/config';
import type { HostPrefs } from '../../host';
import { LEVELS, validDate } from '../settings';
import { isChoiceId, questionTypes, reasons, type Attempt } from './types';

const prefix = 'myamgi.jlpt.q1.';
export const journalKey = 'jlpt.attempts.v1';
export const maxPerMonth = 1024;
const writerPattern = /^[a-f0-9]{24}$/;
const slotPattern = /^(0[1-9]|1[012])$/;

// Keep tuple indices and the order of question types and reasons stable for v1.
type Row = [number, number, number, number, number, string | null, number, number, number?, number?];
interface Journal {
  collection: string;
  writer: string;
  months: Record<string, Row[]>;
}
export interface AttemptLog {
  restored?: boolean;
  collection: string;
  shards: Record<string, Row[]>;
}

function pack(a: Attempt): Row {
  const flags = Number(a.mode === 'exam') + 2 * Number(a.correct) + 4 * Number(a.unknown);
  const row: Row = [a.at, Number(a.day.replaceAll('-', '')), a.noteId, questionTypes.indexOf(a.type),
    Number(a.level[1]), a.choice, flags, a.ms];
  if (a.reason || a.finished !== undefined) row.push(a.reason ? reasons.indexOf(a.reason) : -1);
  if (a.finished !== undefined) row.push(a.finished);
  return row;
}

function unpack(value: unknown): Attempt | null {
  if (!Array.isArray(value) || value.length < 8 || value.length > 10) return null;
  const [at, date, noteId, type, level, choice, flags, ms, reason = -1, finished] = value;
  if (![at, date, noteId, type, level, flags, ms, reason].every(Number.isSafeInteger)
    || at < 1 || noteId < 1 || ms < 0 || !questionTypes[type] || level < 1 || level > 5
    || flags < 0 || flags > 5 || (flags >= 4 ? choice !== null : !isChoiceId(choice))
    || (reason !== -1 && (!reasons[reason] || flags & 2))
    || (finished !== undefined && (!(flags & 1) || !Number.isInteger(finished) || finished < 0 || finished > 100))) return null;
  const day = String(date).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
  if (!validDate(day)) return null;
  return {
    at, day, noteId, type: questionTypes[type], level: LEVELS[5 - level], choice, ms,
    mode: flags & 1 ? 'exam' : 'practice', correct: !!(flags & 2), unknown: !!(flags & 4),
    ...(reason !== -1 && { reason: reasons[reason] }),
    ...(finished !== undefined && { finished }),
  };
}

function rows(value: unknown, slot: string): Row[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-maxPerMonth).filter(row => unpack(row)?.day.slice(5, 7) === slot);
}

// One writer per installation, twelve rotating month slots. Local edits to a reason
// replace the same event. Equal timestamps on different installations remain distinct.
function merge(...parts: Row[][]) {
  const unique = new Map<number, Row>();
  let year = 0;
  for (const row of parts.flat()) {
    year = Math.max(year, Math.floor(row[1] / 10000));
    unique.set(row[0], row);
  }
  return [...unique.values()].filter(row => Math.floor(row[1] / 10000) === year)
    .sort((a, b) => a[0] - b[0]).slice(-maxPerMonth);
}

function questionShards(values: Record<string, unknown>) {
  const shards: Record<string, Row[]> = {};
  for (const [key, value] of Object.entries(values)) {
    if (!key.startsWith(prefix)) continue;
    const suffix = key.slice(prefix.length);
    const [writer, slot, extra] = suffix.split('.');
    if (extra === undefined && writerPattern.test(writer) && slotPattern.test(slot)) {
      shards[suffix] = rows(value, slot);
    }
  }
  return shards;
}

export async function readLog(collection: string, signal?: AbortSignal): Promise<AttemptLog> {
  return { collection, shards: questionShards(await configByPrefix(prefix, signal)) };
}

// Preview and runner share the same mutable log, including any successful repair.
// The v1 identity is the collection stamp followed by its exact note type id.
export function planLog(stamp: string, values: Record<string, unknown>): typeof readLog {
  const shards = questionShards(values);
  let log: AttemptLog | undefined;
  return async collection => {
    if (!collection.startsWith(stamp + '/') || (log && log.collection !== collection))
      throw Error('Question source changed');
    return log ??= { collection, shards };
  };
}

function localLog(log: AttemptLog, prefs: HostPrefs) {
  const local = prefs[journalKey] as Journal | undefined;
  if (local?.collection !== log.collection || !writerPattern.test(local.writer)
    || !local.months || typeof local.months !== 'object') return;
  return local;
}

function mergedShards(log: AttemptLog, prefs: HostPrefs) {
  const shards = { ...log.shards };
  const local = localLog(log, prefs);
  if (local) {
    for (const [slot, value] of Object.entries(local.months)) {
      if (!slotPattern.test(slot)) continue;
      const suffix = local.writer + '.' + slot;
      shards[suffix] = merge(shards[suffix] ?? [], rows(value, slot));
    }
  }
  return shards;
}

export function allAttempts(log: AttemptLog, prefs: HostPrefs): Attempt[] {
  const shards = mergedShards(log, prefs);
  // Stable tie-breaker for simultaneous answers, regardless of config insertion order.
  return Object.keys(shards).sort().flatMap(key => merge(shards[key]).map(row => unpack(row)!))
    .sort((a, b) => a.at - b.at);
}

export function writerId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join('');
}

let writes: Promise<void> = Promise.resolve();
function enqueue<T>(work: () => Promise<T>) {
  const result = writes.then(work);
  writes = result.then(() => {}, () => {});
  return result;
}

// A sync can replace all of Anki's config. React prefs are optimistic, so
// only restore from the durable local journal, even if the runner unmounted.
export function repairLog(log: AttemptLog, prefs: HostPrefs, readPrefs: () => Promise<HostPrefs>, dirty: () => void) {
  return enqueue(async () => {
    if (!localLog(log, prefs)) return false;
    const saved = localLog(log, await readPrefs());
    if (!saved) return false;
    for (const slot of Object.keys(saved.months).filter(slot => slotPattern.test(slot))) {
      const part = rows(saved.months[slot], slot);
      if (!part.length) continue;
      const suffix = saved.writer + '.' + slot;
      if (JSON.stringify(part) === JSON.stringify(log.shards[suffix])) continue;
      const key = prefix + suffix;
      const remote = await getConfigJson(key);
      const combined = merge(rows(remote, slot), part);
      if (JSON.stringify(combined) !== JSON.stringify(remote)) {
        await setConfigJson(key, combined);
        dirty();
        log.restored = true;
      }
      log.shards[suffix] = combined;
    }
    return true;
  });
}

export function storeAttempt(log: AttemptLog, readPrefs: () => Promise<HostPrefs>, attempt: Attempt,
  setPrefs: (patch: HostPrefs) => Promise<boolean>, dirty: () => void) {
  return enqueue(async () => {
    const journal = localLog(log, await readPrefs()) ?? { collection: log.collection, writer: writerId(), months: {} };
    const slot = attempt.day.slice(5, 7);
    const suffix = journal.writer + '.' + slot;
    const part = merge(log.shards[suffix] ?? [], rows(journal.months[slot], slot), [pack(attempt)]);
    const updated = { ...journal, months: { ...journal.months, [slot]: part } };
    if (!await setPrefs({ [journalKey]: updated })) throw new Error('풀이 기록을 저장하지 못했어요.');
    try {
      await setConfigJson(prefix + suffix, part);
      log.shards[suffix] = part;
      dirty();
      return true;
    } catch {
      // A later snapshot can re-publish the local journal after a failed RPC.
      return false;
    }
  });
}
