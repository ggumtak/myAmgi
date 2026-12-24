import { startedRows } from '../../anki/noteFields';
import type { HostPrefs } from '../../host';
import { levelsThrough, words } from '../scope';
import type { Level } from '../settings';
import { drillRows, readDrillLog, type DrillLog } from './drillLog';
import { roundSize, studiedVerb, type DrillRow, type StudiedVerb } from './questions';

export interface DrillSource { log: DrillLog; verbs: StudiedVerb[] }

export async function loadDrill(level: Level, signal?: AbortSignal): Promise<DrillSource> {
  const [log, rows] = await Promise.all([readDrillLog(signal),
    startedRows(words, '어휘', levelsThrough(level), ['Word', 'Reading', 'Meaning', 'PartOfSpeech', 'ConjugationDetails'], 'PartOfSpeech', '동사', signal)]);
  return { log, verbs: rows.flatMap(({ id, fields }) => studiedVerb(id, fields) ?? []) };
}

export const answeredOn = (rows: readonly DrillRow[], day: string) => rows.filter(row => row.day === day);

export const drillTodo = ({ log, verbs }: DrillSource, prefs: HostPrefs, day: string) =>
  verbs.length >= roundSize && answeredOn(drillRows(log, prefs), day).length < roundSize;
