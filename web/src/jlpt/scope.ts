import { getNotetypeNames } from '../anki/notetypes';
import { searchNotes } from '../anki/search';
import { LEVELS, type Level } from './constants';

export const words = 'JLPT MAX덱 어휘';
export const grammar = 'JLPT MAX덱 문법';
export const questions = 'JLPT MAX덱 어휘문제';
const types = [words, grammar, questions];
const any = (terms: string[]) => '(' + terms.join(' or ') + ')';
export const allTypes = any(types.map(name => `"note:${name}"`));

export type Course = 'words' | 'grammar';
export interface Group {
  course: Course;
  level: Level;
  label: string;
  query: string;
}

export function levelsThrough(level: Level) {
  return LEVELS.slice(0, LEVELS.indexOf(level) + 1);
}

// A renamed deck can still carry a level tag. Grammar also uses bare N-level tags.
export function levelTerm(level: Level) {
  return any([`tag:jlpt::${level}`, `tag:${level}`, `deck:*::${level}`, `deck:${level}`]);
}

export const curriculum = {
  words: `"note:${words}" card:어휘`,
  grammar: `"note:${grammar}" (tag:grammar::basic or IsBasic:1 or (deck:*::문법::N_ -deck:*::종합*::문법 -tag:grammar::*))`,
};

export function groupsFor(target: Level, course: Course): Group[] {
  return levelsThrough(target).flatMap(level => {
    const group = { course, level, label: level, query: curriculum[course] + ' ' + levelTerm(level) };
    if (course !== 'words' || level !== 'N5') return [group];
    const extras = '(deck:*::N5::* or deck:N5::*)';
    return [
      { ...group, label: 'N5 기본', query: group.query + ' -' + extras },
      { ...group, label: 'N5 추가', query: group.query + ' ' + extras },
    ];
  });
}

export const kanjiTypes = { basic: 'JLPT 기초한자', book: 'Japanese 일본어 상용한자 무작정 따라하기' };

export function courseQuery(target: Level, course: Course) {
  return curriculum[course] + ' ' + any(levelsThrough(target).map(levelTerm));
}

export async function detectMaterial(signal?: AbortSignal) {
  const names = await getNotetypeNames(signal);
  if (!names.some(type => type.name && types.includes(type.name))) return false;
  const matching = any([allTypes + ' ' + any(LEVELS.map(levelTerm)), `"note:${questions}" JLPT:N_`]);
  return (await searchNotes(matching, undefined, signal)).length > 0;
}
