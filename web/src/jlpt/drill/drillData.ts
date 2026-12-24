import { startedIds, startedRows, wordRows } from '../../anki/noteFields';
import type { HostPrefs } from '../../host';
import { levelsThrough, words } from '../scope';
import type { Level } from '../settings';
import { drillRows, readDrillLog, type DrillLog } from './drillLog';
import { firstUse, particleQuestions, roundSize, studiedVerb, type DrillRow, type ParticleQuestion, type StudiedVerb } from './questions';

export interface DrillSource { log: DrillLog; verbs: StudiedVerb[]; sentences: ParticleQuestion[] }

// The form tables are long, and a verb started a few minutes ago can wait for the next round.
const keepFor = 30 * 60_000;
let last: { key: string; at: number; verbs: StudiedVerb[]; sentences: ParticleQuestion[] } | undefined;
// About one word in three has a sentence with a question. This is enough for five rounds.
const sample = 60;

export async function loadDrill(level: Level, signal?: AbortSignal): Promise<DrillSource> {
  const log = await readDrillLog(signal);
  const key = log.stamp + '/' + level;
  if (last?.key !== key || Date.now() - last.at > keepFor || last.verbs.length < roundSize) {
    const levels = levelsThrough(level);
    const rows = await startedRows(words, '어휘', levels, ['Word', 'Reading', 'Meaning', 'PartOfSpeech', 'ConjugationDetails'], 'PartOfSpeech', '동사', signal);
    // The words whose particle was missed come along.
    const missed = drillRows(log, {}).slice(-60).filter(row => !row.correct && row.form >= firstUse).map(row => row.id);
    const verbs = rows.flatMap(({ id, fields }) => studiedVerb(id, fields) ?? []);
    const ids = verbs.length < roundSize ? [] : [...new Set([...missed, ...await startedIds(words, '어휘', sample, signal)])];
    const notes = ids.length ? await wordRows(words, '어휘', levels, { ids }, signal) : [];
    last = { key, at: Date.now(), verbs, sentences: notes.flatMap(({ id, fields }) => particleQuestions(id, fields.ExamplesRendered)) };
  }
  return { log, verbs: last.verbs, sentences: last.sentences };
}

export const answeredOn = (rows: readonly DrillRow[], day: string) => rows.filter(row => row.day === day);

export const drillTodo = ({ log, verbs }: DrillSource, prefs: HostPrefs, day: string) =>
  verbs.length >= roundSize && answeredOn(drillRows(log, prefs), day).length < roundSize;
