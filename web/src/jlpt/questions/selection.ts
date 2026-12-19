import { LEVELS, type Level } from '../settings';
import { lastAnswers, shuffle, summarize } from './logic';
import { grammarTypes, practicePlan, questionTypes, vocabularyTypes, type Attempt, type QuestionType } from './types';

export { practicePlan } from './types';
export const dailyCount = practicePlan.focus + practicePlan.other + practicePlan.retry;
export type Path = 'daily' | 'retry' | 'custom' | 'exam';
export interface Block {
  ids: number[]; type: QuestionType; level: Level; passage?: string; reserved?: boolean;
}
export interface IndexRow { id: number; fields: Record<string, string>; tags: string }

export function accuracy(attempts: readonly Attempt[], levels: Level[]) {
  const first = new Map<string, Attempt>();
  for (const a of attempts) {
    if (!levels.includes(a.level)) continue;
    const key = a.noteId + '/' + a.day;
    if ((first.get(key)?.at ?? Infinity) > a.at) first.set(key, a);
  }
  const rows = [...first.values()].sort((a, b) => b.at - a.at);
  return questionTypes.map(type => {
    const stats = summarize(rows.filter(a => a.type === type).slice(0, practicePlan.window));
    return { type, ...stats, weak: stats.count >= practicePlan.min && stats.percent! < practicePlan.threshold };
  });
}

export function focusTypes(attempts: readonly Attempt[], levels: Level[]) {
  return accuracy(attempts, levels).filter(r => r.weak).sort((a, b) => a.percent! - b.percent!)
    .slice(0, 2).map(r => r.type);
}

const clean = (s = '') => s.replace(/[\u2063\u200b\ufeff]/g, '').trim();
export function grammarIndex(rows: IndexRow[]) {
  const points = new Map<string, number>();
  const links = new Map<number, string>();
  const blocks: Block[] = [];
  const groups = new Map<string, Block>();
  const kinds = ['basic', ...grammarTypes] as const;
  const flags = ['IsBasic', 'IsGrammarForm', 'IsSentenceArrangement', 'IsPassageBlank'];
  for (const { id, fields, tags } of rows) {
    const level = LEVELS.find(l => l === clean(fields.Level));
    const unit = clean(fields.UnitID);
    const match = /^(basic|form|arrangement|passage-blank-(passage-n[1-5]-[\w-]+))-(gr-n[1-5]-[\w-]+)$/.exec(unit);
    if (!level || !match || !match[3].startsWith('gr-' + level.toLowerCase() + '-')) continue;
    const marked = kinds.filter((k, i) => clean(fields[flags[i]]) === '1' || tags.split(/\s+/).includes('grammar::' + k));
    if (marked.length !== 1) continue;
    const type = marked[0];
    if (type === 'basic') {
      if (match[1] === 'basic') points.set(match[3], points.has(match[3]) ? 0 : id);
      continue;
    }
    if (type === 'passage_blank') {
      const passage = match[2];
      if (!passage?.startsWith('passage-' + level.toLowerCase() + '-')) continue;
      const group = groups.get(passage) ?? { ids: [] as number[], type, level, passage };
      group.ids.push(id);
      groups.set(passage, group);
    } else {
      if (match[1] !== (type === 'grammar_form' ? 'form' : 'arrangement')) continue;
      blocks.push({ ids: [id], type, level });
    }
    links.set(id, match[3]);
  }
  const basics = new Map<number, number>();
  for (const [id, key] of links) {
    const basic = points.get(key);
    if (basic) basics.set(id, basic);
  }
  return { blocks: [...blocks, ...groups.values()], basics };
}

export function vocabIndex(rows: IndexRow[]): Block[] {
  return rows.flatMap(({ id, fields }) => {
    const type = vocabularyTypes.find(t => t === clean(fields.QuestionType));
    const level = LEVELS.find(l => l === clean(fields.JLPT));
    return type && level ? [{ ids: [id], type, level }] : [];
  });
}

// Rank whole blocks by a stable text hash. A passage shares one reserve decision.
function rank(block: Block) {
  let hash = 0;
  for (const c of String(Math.min(...block.ids))) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return hash >>> 0;
}
export function reserve(blocks: Block[]) {
  const pools = new Map<string, Block[]>();
  for (const b of blocks) {
    const key = b.type + b.level;
    if (!pools.has(key)) pools.set(key, []);
    pools.get(key)!.push(b);
  }
  for (const pool of pools.values()) {
    pool.sort((a, b) => rank(a) - rank(b) || Math.min(...a.ids) - Math.min(...b.ids));
    const count = Math.round(pool.length * practicePlan.reserve);
    pool.forEach((b, i) => { b.reserved = i < count; });
  }
  return blocks;
}

export function pools(blocks: Block[], attempts: readonly Attempt[], path: Path | 'replay', day: string) {
  const last = lastAnswers(attempts);
  const fresh: Block[] = [];
  const missed: { block: Block; at: number }[] = [];
  const cutoff = Date.parse(day) - practicePlan.delay * 86400000;
  const active = new Set(blocks.filter(b => !b.reserved && b.ids.some(id => !last.has(id))).map(b => b.level + b.type));
  for (const block of blocks) {
    const answers = block.ids.flatMap(id => last.get(id) ?? []);
    if (path !== 'exam' && block.reserved && !answers.length && (path === 'custom' || active.has(block.level + block.type))) continue;
    if (block.passage && ![4, 5].includes(block.ids.length)) continue;
    const wrong = answers.filter(a => !a.correct);
    if (path === 'daily' && wrong.some(a => Date.parse(a.day) > cutoff)) continue;
    if (path !== 'retry' && path !== 'replay' && answers.length < block.ids.length && !wrong.length) fresh.push(block);
    else if (wrong.length) missed.push({ block, at: Math.min(...wrong.map(a => a.at)) });
  }
  return { fresh, missed };
}

export function ordered(blocks: Block[], attempts: readonly Attempt[], path: Path | 'replay', day: string) {
  const { fresh, missed } = pools(blocks, attempts, path, day);
  missed.sort((a, b) => a.at - b.at);
  if (path === 'replay') return missed.map(m => m.block);
  if (path === 'retry') {
    const oldest: Block[] = [];
    let room = dailyCount;
    for (const { block } of missed) {
      oldest.push(block);
      room -= block.ids.length;
      if (room <= 0) break;
    }
    return [...new Set(oldest.map(b => b.type))].flatMap(t => oldest.filter(b => b.type === t));
  }
  if (path === 'custom' || path === 'exam') return [...shuffle(fresh), ...missed.map(m => m.block)];

  const focus = focusTypes(attempts, [...new Set(blocks.map(b => b.level))]);
  const result: Block[] = [];
  const queues = new Map<QuestionType, Block[]>();
  for (const b of shuffle(fresh).sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level))) {
    if (!queues.has(b.type)) queues.set(b.type, []);
    queues.get(b.type)!.push(b);
  }
  function take(types: readonly QuestionType[], budget: number) {
    const start = budget;
    while (budget > 0) {
      const available = types.filter(t => queues.get(t)?.length);
      if (!available.length) break;
      const level = queues.get(available[0])![0].level;
      const lowest = available.reduce((l, t) => {
        const candidate = queues.get(t)![0].level;
        return LEVELS.indexOf(candidate) < LEVELS.indexOf(l) ? candidate : l;
      }, level);
      for (const t of available) {
        const queue = queues.get(t)!;
        if (queue[0].level !== lowest) continue;
        const b = queue.shift()!;
        result.push(b);
        budget -= b.ids.length;
        if (budget <= 0) break;
      }
    }
    return start - budget;
  }
  const spread = shuffle(questionTypes);
  const used = take(focus, practicePlan.focus);
  take(spread.filter(t => !focus.includes(t)), practicePlan.focus + practicePlan.other - used);
  let remaining = practicePlan.retry;
  for (const m of missed) {
    if (remaining <= 0) break;
    result.push(m.block);
    remaining -= m.block.ids.length;
  }
  take(spread, Number.MAX_SAFE_INTEGER);
  return result;
}
