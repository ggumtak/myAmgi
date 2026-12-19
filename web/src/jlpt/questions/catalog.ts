import { questionReader, questionSource } from '../../anki/questionNotes';
import { searchNotes } from '../../anki/search';
import { levelsThrough, questions } from '../scope';
import type { Level } from '../settings';
import { candidates, shuffle } from './logic';
import { parseQuestion, type Question } from './parser';
import { readLog } from './storage';
import { questionTypes, type Attempt, type QuestionType } from './types';

function query(levels: Level[], types: readonly QuestionType[]) {
  const levelsQuery = levels.map(l => 'JLPT:' + l).join(' or ');
  const typesQuery = types.map(t => 'QuestionType:' + t).join(' or ');
  return `"note:${questions}" (${levelsQuery}) (${typesQuery})`;
}

export async function loadQuestions(target: Level) {
  const source = await questionSource(questions);
  if (!source) return null;
  const [log, ids] = await Promise.all([
    readLog(source.collection), searchNotes(query(levelsThrough(target), questionTypes)),
  ]);
  return { log, mid: source.mid, ids, excluded: new Set<number>() };
}

export type QuestionData = NonNullable<Awaited<ReturnType<typeof loadQuestions>>>;

// Fetch fields only on start, in bounded batches. A malformed item cannot take a scored slot.
export async function buildSet(data: QuestionData, levels: Level[], type: QuestionType | 'mixed',
  count: number, attempts: readonly Attempt[], signal?: AbortSignal) {
  const types = type === 'mixed' ? questionTypes : [type];
  const ids = candidates(await searchNotes(query(levels, types)), attempts);
  const selected: Question[] = [];
  let excluded = 0;
  const read = await questionReader(data.mid);
  const batch = 32;
  for (let offset = 0; offset < ids.length && selected.length < count; offset += batch) {
    signal?.throwIfAborted();
    const chunk = ids.slice(offset, offset + batch);
    const notes = await read(chunk);
    for (const id of chunk) {
      const question = parseQuestion(id, notes.get(id) ?? {});
      if (!question || !levels.includes(question.level) || !types.includes(question.type)) {
        data.excluded.add(id);
        excluded++;
      } else if (selected.length < count) selected.push({ ...question, choices: shuffle(question.choices) });
    }
  }
  return { selected, excluded };
}
