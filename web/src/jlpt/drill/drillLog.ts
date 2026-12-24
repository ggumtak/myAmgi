import { configByPrefix, setConfigJson } from '../../anki/config';
import { collectionStamp } from '../../anki/noteFields';
import type { HostPrefs } from '../../host';
import { onlyInMemory } from '../../pendingOperations';
import { writerId } from '../questions/storage';
import { validDate } from '../settings';
import type { DrillRow } from './questions';

/*
 * First answers, kept like the question log: every device writes only its own part of the synced
 * config and keeps a copy of it, because a sync can replace the whole config with another device's.
 */
const prefix = 'myamgi.jlpt.drill1.';
const pref = 'jlpt.drill.v1';
const limit = 600;
type Packed = [at: number, day: number, form: number, id: string, correct: 0 | 1];
interface Journal { stamp: string; writer: string; rows: Packed[] }
export interface DrillLog { stamp: string; parts: Map<string, Packed[]> }

const writerOk = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id);
const dateOf = (day: number) => String(day).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');

function valid(row: unknown): row is Packed {
  if (!Array.isArray(row) || row.length < 5) return false;
  const [at, day, form, id, correct] = row;
  return Number.isSafeInteger(at) && at > 0 && Number.isInteger(day) && validDate(dateOf(day)) && Number.isInteger(form) && form >= 0 && form < 256
    && typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id) && (correct === 0 || correct === 1);
}

function union(...parts: unknown[]): Packed[] {
  const rows = new Map<number, Packed>();
  for (const part of parts) if (Array.isArray(part)) for (const row of part) if (valid(row)) rows.set(row[0], row);
  return [...rows.values()].sort((a, b) => a[0] - b[0]).slice(-limit);
}

export async function readDrillLog(signal?: AbortSignal): Promise<DrillLog> {
  const [stamp, values] = await Promise.all([collectionStamp(signal), configByPrefix(prefix, signal)]);
  return { stamp, parts: new Map(Object.entries(values).map(([key, value]) => [key.slice(prefix.length), union(value)] as const)
    .filter(([writer]) => writerOk(writer))) };
}

function local(log: DrillLog, prefs: HostPrefs) {
  const journal = prefs[pref] as Journal | undefined;
  return journal?.stamp === log.stamp && writerOk(journal.writer) ? journal : undefined;
}

// Answers this device could not keep yet. The next one takes them along.
const waiting = { stamp: '', rows: [] as Packed[] };
onlyInMemory(() => waiting.rows.length > 0);
const held = (log: DrillLog) => waiting.stamp === log.stamp ? waiting.rows : [];

export function drillRows(log: DrillLog, prefs: HostPrefs): DrillRow[] {
  const journal = local(log, prefs);
  const all = new Map(log.parts);
  if (journal) all.set(journal.writer, union(all.get(journal.writer), journal.rows));
  return [...[...all.values()].flat(), ...held(log)].map(([at, day, form, id, correct]) => ({ at, day: dateOf(day), form, id, correct: !!correct }))
    .sort((a, b) => a.at - b.at).filter((row, i, rows) => !i || row.at !== rows[i - 1].at || row.id !== rows[i - 1].id);
}

export interface DrillDevice {
  read: () => Promise<HostPrefs>;
  write: (patch: HostPrefs) => Promise<boolean>;
  dirty: () => void;
}
function line() {
  let last = Promise.resolve();
  return <T>(work: () => Promise<T>) => {
    const result = last.then(work);
    last = result.then(() => {}, () => {});
    return result;
  };
}
// A sync holds the collection for the whole exchange. The copy on this device never waits for it.
const onDevice = line();
const inCollection = line();
let newest: Journal | undefined;

/** Answers given while the collection was busy go out together, as the newest copy. */
function publish(log: DrillLog, journal: Journal, dirty: () => void) {
  newest = journal;
  return inCollection(async () => { if (newest === journal) await put(log, journal, dirty); });
}

async function put(log: DrillLog, { writer, rows }: Journal, dirty: () => void) {
  if (JSON.stringify(log.parts.get(writer)) === JSON.stringify(rows)) return;
  // The collection can be replaced while a screen is open. Its answers belong to the old one.
  if (await collectionStamp() !== log.stamp) return;
  await setConfigJson(prefix + writer, rows);
  log.parts.set(writer, rows);
  dirty();
}

/** What the device holds, with the answers it could not keep before. */
async function keep(log: DrillLog, device: DrillDevice) {
  const taken = [...held(log)];
  const old = local(log, await device.read());
  if (!old && !taken.length) return;
  const journal = old ?? { stamp: log.stamp, writer: writerId(), rows: [] };
  const next = { ...journal, rows: union(log.parts.get(journal.writer), journal.rows, taken) };
  if (taken.length && !await device.write({ [pref]: next })) throw Error('Local write failed');
  waiting.rows = waiting.rows.filter(row => !taken.includes(row));
  return next;
}

/** Keeps the answer on this device, then in the collection. Rejects only when the device could not keep it. */
export function saveDrill(log: DrillLog, row: DrillRow, device: DrillDevice) {
  if (waiting.stamp !== log.stamp) Object.assign(waiting, { stamp: log.stamp, rows: [] });
  waiting.rows.push([row.at, Number(row.day.replaceAll('-', '')), row.form, row.id, row.correct ? 1 : 0]);
  return onDevice(async () => {
    const journal = await keep(log, device);
    // The copy is published again when the log is next read.
    if (journal) void publish(log, journal, device.dirty).catch(() => {});
  });
}

/** Puts back what a sync replaced, and what could not be kept. */
export async function repairDrill(log: DrillLog, device: DrillDevice) {
  const journal = await onDevice(() => keep(log, device));
  if (journal) await publish(log, journal, device.dirty);
}

/** For tests: everything handed over so far is stored. */
export const drillStored = () => onDevice(async () => {}).then(() => inCollection(async () => {}));
