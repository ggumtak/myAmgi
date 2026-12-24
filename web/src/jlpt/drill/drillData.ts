import { startedRows } from '../../anki/noteFields';
import type { HostPrefs } from '../../host';
import { levelsThrough, words } from '../scope';
import type { Level } from '../settings';
import { drillRows, readDrillLog, type DrillLog } from './drillLog';
import { roundSize, studiedVerb, type DrillRow, type StudiedVerb } from './questions';

export interface DrillSource { log: DrillLog; verbs: StudiedVerb[] }

// The form tables are long, and a verb started a few minutes ago can wait for the next round.
const keepFor = 30 * 60_000;
let last: { key: string; at: number; verbs: StudiedVerb[] } | undefined;

export async function loadDrill(level: Level, signal?: AbortSignal): Promise<DrillSource> {
  const log = await readDrillLog(signal);
  const key = log.stamp + '/' + level;
  if (last?.key !== key || Date.now() - last.at > keepFor || last.verbs.length < roundSize) {
    const rows = await startedRows(words, '어휘', levelsThrough(level), ['Word', 'Reading', 'Meaning', 'PartOfSpeech', 'ConjugationDetails'], 'PartOfSpeech', '동사', signal);
    last = { key, at: Date.now(), verbs: rows.flatMap(({ id, fields }) => studiedVerb(id, fields) ?? []) };
  }
  return { log, verbs: last.verbs };
}

export const answeredOn = (rows: readonly DrillRow[], day: string) => rows.filter(row => row.day === day);

export const drillTodo = ({ log, verbs }: DrillSource, prefs: HostPrefs, day: string) =>
  verbs.length >= roundSize && answeredOn(drillRows(log, prefs), day).length < roundSize;
