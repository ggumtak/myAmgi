import type { HostPrefs } from '../host';
import { records, readRecords } from './companionStorage';
import { dailyQuestions } from './dailyExtras';
import { questionSlot } from './questions/logic';
import { allAttempts } from './questions/storage';
import { bookMinutes, type Level } from './settings';

// Daily tasks still open once the cards are done, judged like the rows on Today. Read only at
// the end of a session. A failed read leaves its shortcut out, and 오늘의 JLPT로 leads to both.
export async function nextSteps(level: Level, day: string, prefs: HostPrefs, signal: AbortSignal) {
  const [questions, practice] = await Promise.allSettled([dailyQuestions(level, signal), readRecords('practice', signal)]);
  const preview = questions.status === 'fulfilled' ? questions.value : null;
  return {
    questions: !!preview?.available && !questionSlot(allAttempts(preview.log, prefs), day).done,
    practice: practice.status === 'fulfilled' && !bookMinutes(prefs, day)
      && !records(practice.value, prefs).sessions.some(s => s.day === day && s.minutes > 0),
  };
}
