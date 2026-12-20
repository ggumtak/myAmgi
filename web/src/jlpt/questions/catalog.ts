import { questionIndex, questionReader, questionSource } from '../../anki/noteFields';
import { grammar, levelsThrough, questions } from '../scope';
import { optionalDeadline } from '../optionalRead';
import type { Level } from '../settings';
import { shuffle } from './logic';
import { parseGrammar, parseQuestion, type Question } from './parser';
import { grammarIndex, ordered, reserve, vocabIndex, type Block, type Path } from './selection';
import { readLog } from './storage';
import { vocabularyTypes, type Attempt, type QuestionType } from './types';

export async function loadQuestions(target: Level, signal?: AbortSignal, journal = readLog) {
  // Preserve the exact collection identity used by existing v1 journals.
  const source = await questionSource(questions, signal) ?? await questionSource(grammar, signal);
  if (!source) return null;
  const [log, [vocab, rules]] = await Promise.all([
    journal(source.collection, signal),
    Promise.allSettled([
      questionIndex(questions, ['JLPT', 'QuestionType'], signal).then(vocabIndex),
      questionIndex(grammar, ['Level', 'UnitID', 'IsBasic', 'IsGrammarForm', 'IsSentenceArrangement', 'IsPassageBlank'], signal)
        .then(grammarIndex),
    ]),
  ]);
  if (vocab.status === 'rejected' && rules.status === 'rejected') throw new Error('No question index');
  signal?.throwIfAborted();
  const levels = levelsThrough(target);
  const blocks = reserve([...(vocab.status === 'fulfilled' ? vocab.value : []),
    ...(rules.status === 'fulfilled' ? rules.value.blocks : [])].filter(b => levels.includes(b.level)));
  const partial = rules.status === 'rejected' || vocab.status === 'rejected';
  return { log, blocks, partial, basics: rules.status === 'fulfilled' ? rules.value.basics : new Map<number, number>(),
    ids: blocks.flatMap(b => b.ids), excluded: new Set<number>() };
}

export type QuestionData = NonNullable<Awaited<ReturnType<typeof loadQuestions>>>;

export function completeBlock(block: Block, items: (Question | null)[]) {
  const parsed = items.filter((q): q is Question => !!q && q.level === block.level && q.type === block.type);
  if (parsed.length !== block.ids.length) return [];
  if (block.passage) {
    parsed.sort((a, b) => a.blank! - b.blank!);
    if (parsed.some((q, i) => q.passage !== block.passage || q.blank !== i + 1 || q.blankCount !== parsed.length)) return [];
  }
  return parsed;
}

// Read small batches on demand. Invalid or incomplete passages are excluded as a unit.
export async function buildSet(data: QuestionData, levels: Level[], type: QuestionType | 'mixed',
  count: number, attempts: readonly Attempt[], signal?: AbortSignal, path: Path = 'custom', day = '') {
  signal?.throwIfAborted();
  const pool = data.blocks.filter(b => levels.includes(b.level) && (type === 'mixed' || b.type === type)
    && !b.ids.some(id => data.excluded.has(id)));
  const queue = ordered(pool, attempts, path, day);
  return optionalDeadline(s => readSet(data, queue, count, s), signal);
}

async function readSet(data: QuestionData, queue: Block[], count: number, signal: AbortSignal) {
  const selected: Question[] = [];
  let excluded = 0;
  const readers = new Map<string, Awaited<ReturnType<typeof questionReader>>>();
  for (let i = 0; i < queue.length && selected.length < count; i += 16) {
    signal.throwIfAborted();
    const batch = queue.slice(i, i + 16);
    const name = (b: Block) => vocabularyTypes.some(t => t === b.type) ? questions : grammar;
    const fields = new Map<number, Record<string, string>>();
    await Promise.all([...new Set(batch.map(name))].map(async source => {
      const read = readers.get(source) ?? await questionReader(source, signal);
      signal.throwIfAborted();
      readers.set(source, read);
      const ids = batch.filter(b => name(b) === source && b.ids.length <= 5).flatMap(b => b.ids);
      if (ids.length) for (const [id, note] of await read(ids)) fields.set(id, note);
    }));
    // The catalog is shared with later attempts. A late read must not change it.
    signal.throwIfAborted();
    for (const b of batch) {
      if (selected.length >= count) break;
      const group = completeBlock(b, b.ids.map(id => {
        const note = fields.get(id);
        if (!note) return null;
        return name(b) === questions ? parseQuestion(id, note) : parseGrammar(id, b.level, b.type, note, b.passage);
      }));
      if (!group.length) {
        for (const id of b.ids) data.excluded.add(id);
        excluded += b.ids.length;
      }
      for (const q of group) selected.push({ ...q, basicId: data.basics.get(q.noteId), choices: shuffle(q.choices) });
    }
  }
  return { selected, excluded };
}
