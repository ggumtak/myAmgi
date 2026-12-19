import { getNotetypeNames } from '../anki/notetypes';
import { searchNotes } from '../anki/search';
import type { ReviewKind } from './plan';
import { LEVELS, type Level } from './settings';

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

export function reviewGroups(target: Level, kind: ReviewKind) {
  const audio = 'card:음성';
  const reverse = 'card:*한국어*일본어*';
  const courses = `("note:${words}" or "note:${grammar}")`;
  const basic = `${curriculum.grammar} -${audio} -${reverse}`;
  if (kind === 'words' || kind === 'grammar') {
    return levelsThrough(target).map(level => ({
      level, query: (kind === 'words' ? curriculum.words : basic) + ' ' + levelTerm(level),
    }));
  }
  const levels = any(levelsThrough(target).map(levelTerm));
  const queries = {
    basic: `"note:${kanjiTypes.basic}"`,
    book: `"note:${kanjiTypes.book}"`,
    audio: `${courses} ${levels} ${audio}`,
    reverse: `${courses} ${levels} ${reverse}`,
    questions: `"note:${questions}" ` + any([levels, ...levelsThrough(target).map(l => 'JLPT:' + l)]),
    other: `${courses} ${levels} -(${curriculum.words}) -(${curriculum.grammar}) -${audio} -${reverse}`,
  };
  return [{ level: '', query: queries[kind] }];
}

export function courseQuery(target: Level, course: Course) {
  return curriculum[course] + ' ' + any(levelsThrough(target).map(levelTerm));
}

export async function detectMaterial() {
  const names = await getNotetypeNames();
  if (!names.some(type => type.name && types.includes(type.name))) return false;
  const matching = any([allTypes + ' ' + any(LEVELS.map(levelTerm)), `"note:${questions}" JLPT:N_`]);
  return (await searchNotes(matching)).length > 0;
}
