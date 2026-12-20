import type { HostPrefs } from '../host';
import { studyDayKey } from '../components/decks/deckListLogic';

export type HomeScope = { collectionId: string; studyDay: string; revision: string };
export type Counts = { newCount: number; learnCount: number; reviewCount: number };
export type Answers = { answerCount: number; answerMillis: number };
export type HomeSnapshot = HomeScope & {
  schema: 1;
  generatedAt: number;
  data: { scheduled: number; rows: Record<string, Counts>; rolloverHour: number; today?: Answers };
};

export const HOME_CACHE = 'home.cache.v1';
export const MAX_ROWS = 256;
let generation = 0;
export const homeGeneration = () => generation;
export function invalidateHome() { generation++; }

// Only the existing JLPT identity query supplies crt and mod/usn. Neither
// host paths nor a UI version can identify a collection.
export function homeScope(crt: string, modUsn: string, studyDay: string, version: number, plan: number): HomeScope | undefined {
  if (!decimal(crt) || !/^\d+\/-?\d+$/.test(modUsn)) return;
  return { collectionId: crt, studyDay, revision: [modUsn, version, plan, generation].join('/') };
}

const decimal = (v: unknown) => typeof v === 'string' && /^[1-9]\d{0,18}$/.test(v);
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const record = (v: unknown): v is HostPrefs => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (v: unknown, ...keys: string[]): v is HostPrefs =>
  record(v) && keys.length === Object.keys(v).length && keys.every(k => Object.hasOwn(v, k));

export function readHome(prefs: HostPrefs, scope: HomeScope): HomeSnapshot | undefined {
  const value = prefs[HOME_CACHE];
  if (!exact(value, 'schema', 'collectionId', 'studyDay', 'revision', 'generatedAt', 'data') ||
      value.schema !== 1 || !decimal(scope.collectionId) || typeof scope.revision !== 'string' || !scope.revision ||
      value.collectionId !== scope.collectionId || value.revision !== scope.revision ||
      value.studyDay !== scope.studyDay) return;
  const { generatedAt, data } = value;
  if (!record(data) || !exact(data, 'scheduled', 'rows', 'rolloverHour', ...('today' in data ? ['today'] : []))) return;
  const { scheduled, rows, rolloverHour, today } = data;
  const now = Date.now();
  if (!count(scheduled) || !count(rolloverHour) || rolloverHour > 23 ||
      !count(generatedAt) || !generatedAt || generatedAt > now ||
      studyDayKey(new Date(generatedAt), rolloverHour) !== scope.studyDay ||
      studyDayKey(new Date(now), rolloverHour) !== scope.studyDay) return;
  if ('today' in data && (!exact(today, 'answerCount', 'answerMillis') ||
      !count(today.answerCount) || !count(today.answerMillis))) return;
  if (!record(rows) || Object.keys(rows).length > MAX_ROWS) return;
  for (const [id, row] of Object.entries(rows)) {
    if (!decimal(id) || !exact(row, 'newCount', 'learnCount', 'reviewCount') ||
        !count(row.newCount) || !count(row.learnCount) || !count(row.reviewCount)) return;
  }
  return value as HomeSnapshot;
}

export function homePatch(value: HomeSnapshot): HostPrefs {
  const rows = Object.fromEntries(Object.entries(value.data.rows).slice(0, MAX_ROWS));
  const patch = { [HOME_CACHE]: { ...value, data: { ...value.data, rows } } };
  return readHome(patch, value) ? patch : {};
}

// Execute inside the host prefs queue. The caller also cancels pending
// writes on unmount or supersession. A new timestamp alone is not a change.
export function homeWrite(value: HomeSnapshot, signal: AbortSignal) {
  const issued = generation;
  return (latest: HostPrefs): HostPrefs => {
    if (issued !== generation || signal.aborted) return {};
    const prior = readHome(latest, value);
    if (prior && prior.generatedAt > value.generatedAt) return {};
    const patch = homePatch(value);
    const next = readHome(patch, value);
    if (!next || (prior && sameData(prior.data, next.data))) return {};
    return patch;
  };
}

// The host can reorder object fields when it serializes preferences.
function sameData(a: HomeSnapshot['data'], b: HomeSnapshot['data']) {
  return a.scheduled === b.scheduled && a.rolloverHour === b.rolloverHour &&
    a.today?.answerCount === b.today?.answerCount && a.today?.answerMillis === b.today?.answerMillis &&
    Object.keys(a.rows).length === Object.keys(b.rows).length && Object.entries(a.rows).every(([id, row]) => {
      const other = b.rows[id];
      return other && row.newCount === other.newCount && row.learnCount === other.learnCount &&
        row.reviewCount === other.reviewCount;
    });
}
