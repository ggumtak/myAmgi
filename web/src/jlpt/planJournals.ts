import { configByPrefix } from '../anki/config';
import { readRecords } from './companionStorage';
import { dailyQuestions } from './dailyExtras';
import { optionalRead } from './optionalRead';
import { loadQuestions } from './questions/catalog';
import { planLog } from './questions/storage';
import type { Level } from './settings';

// One config snapshot per plan, requested only outside Home. Keep only the
// parsed journals. Repairs and saves still read their durable sources afresh.
export function planJournals(stamp: string, level: Level) {
  return optionalRead(async signal => {
    const config = await configByPrefix('myamgi.jlpt.', signal);
    signal.throwIfAborted();
    const [practice, mock] = await Promise.all([
      readRecords('practice', signal, stamp, config),
      readRecords('mock', signal, stamp, config),
    ]);
    const journal = planLog(stamp, config);
    return {
      practice, mock,
      questions: optionalRead(s => loadQuestions(level, s, journal)),
      dailyQuestions: optionalRead(s => dailyQuestions(level, s, journal)),
    };
  });
}
