import { configByPrefix, setConfigJson } from '../../anki/config';
import { collectionStamp } from '../../anki/noteFields';
import type { HostPrefs } from '../../host';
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
let writes = Promise.resolve();
function enqueue<T>(work: () => Promise<T>) {
  const result = writes.then(work);
  writes = result.then(() => {}, () => {});
  return result;
}

async function publish(log: DrillLog, { writer, rows }: Journal, dirty: () => void) {
  if (JSON.stringify(log.parts.get(writer)) === JSON.stringify(rows)) return;
  // The collection can be replaced while a screen is open. Its answers belong to the old one.
  if (await collectionStamp() !== log.stamp) return;
  await setConfigJson(prefix + writer, rows);
  log.parts.set(writer, rows);
  dirty();
}

/** Keeps the answer on this device, then in the collection. Rejects only when the device could not keep it. */
export function saveDrill(log: DrillLog, row: DrillRow, device: DrillDevice) {
  if (waiting.stamp !== log.stamp) Object.assign(waiting, { stamp: log.stamp, rows: [] });
  waiting.rows.push([row.at, Number(row.day.replaceAll('-', '')), row.form, row.id, row.correct ? 1 : 0]);
  return enqueue(async () => {
    const journal = local(log, await device.read()) ?? { stamp: log.stamp, writer: writerId(), rows: [] };
    const taken = [...held(log)];
    const next = { ...journal, rows: union(log.parts.get(journal.writer), journal.rows, taken) };
    if (!await device.write({ [pref]: next })) throw Error('Local write failed');
    waiting.rows = waiting.rows.filter(r => !taken.includes(r));
    // The copy above is published again when the log is next read.
    await publish(log, next, device.dirty).catch(() => {});
  });
}

/** Puts back what a sync replaced. */
export function repairDrill(log: DrillLog, device: DrillDevice) {
  return enqueue(async () => {
    const journal = local(log, await device.read());
    if (journal) await publish(log, { ...journal, rows: union(log.parts.get(journal.writer), journal.rows) }, device.dirty);
  });
}
