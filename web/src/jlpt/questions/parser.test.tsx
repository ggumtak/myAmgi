import { renderToStaticMarkup as html } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseQuestion } from './parser';
import { vocabularyTypes } from './types';

const ruby = '<ruby><rb>A</rb><rt>R</rt></ruby>';
const option = (n: number, back = false) => (
  `<li class="_jc7${back && n === 1 ? ' is-correct' : ''}" data-choice-id="choice-${n}">` +
    '<span class="_jca"><span class="_jcb">①</span></span>' +
    `<span class="_jc8"><span class="_jc9" lang="ja">${back ? ruby : 'A'}${n}</span>` +
    (back ? `<span class="_jcc" lang="ko">가${n}</span>` : '') + '</span></li>'
);
const list = (back: boolean, ids: number[]) =>
  `<ol data-review-shuffle="choices" data-shuffle-unit-id="fixture" data-shuffle-side="${back ? 'back' : 'front'}">` +
  ids.map(id => option(id, back)).join('') + '</ol>';
const note = {
  JLPT: 'N4', QuestionType: 'usage', Instruction: 'TEST',
  PromptJP: 'P<span class="_jc2">_</span>', PromptRuby: ruby, PromptKORuby: '가',
  ChoicesHTML: list(false, [2, 0, 1, 3]), ChoicesRubyHTML: list(true, [3, 1, 2, 0]),
  AnswerRuby: ruby, AnswerKORuby: '나', AnswerAudio: '<audio preload="none" src="test-42.mp3"></audio>',
  ExplanationRubyHTML: '<div>GENERAL</div><ol>' + [1, 3, 0, 2].map(id =>
    `<li data-choice-id="choice-${id}"><span><span>①</span></span>E${id}</li>`).join('') + '</ol>',
};
const parse = (patch: Partial<typeof note> = {}) => parseQuestion(42, { ...note, ...patch });

describe('vocabulary note parser', () => {
  it('pairs by id after front, back and explanation lists have been shuffled independently', () => {
    const q = parse()!;
    expect(q).toMatchObject({ noteId: 42, level: 'N4', type: 'usage', correctId: 'choice-1', audio: 'test-42.mp3' });
    expect(html(q.prompt)).toContain('class="jlpt-q-blank"');
    expect(html(q.promptRuby)).toBe(ruby);
    expect(html(q.promptKo)).toBe('가');
    expect(html(q.answerRuby)).toBe(ruby);
    expect(html(q.answerKo)).toBe('나');
    expect(html(q.explanation)).toBe('GENERAL');
    expect(q.choices.map(c => html(c.front))).toEqual(['A2', 'A0', 'A1', 'A3']);
    for (const c of q.choices) {
      const index = c.id.slice(-1);
      expect(html(c.ruby)).toBe(ruby + index);
      expect(html(c.ko)).toBe('가' + index);
      expect(html(c.explanation)).toBe('E' + index);
    }
  });

  it('accepts the six choice types and a valid pair, without optional explanation fields', () => {
    for (const QuestionType of vocabularyTypes) {
      const q = parseQuestion(1, { QuestionType, JLPT: 'N5', PromptJP: 'P',
        ChoicesHTML: list(false, [0, 1]), ChoicesRubyHTML: list(true, [1, 0]) });
      expect(q?.correctId).toBe('choice-1');
      expect(q?.choices[0].explanation).toBeNull();
    }
    for (const QuestionType of ['counter_reading', 'date_reading', 'month_reading', 'weekday_reading', '']) {
      expect(parse({ QuestionType })).toBeNull();
    }
  });

  it('preserves the width of an intentionally empty prompt blank', () => {
    for (const space of ['', '　', '&nbsp;']) {
      const q = parse({ PromptJP: 'A<span class="_jc2">' + space + '</span>B' });
      expect(html(q!.prompt)).toContain('class="jlpt-q-blank"');
    }
  });

  it('quarantines ambiguous keys, duplicate ids, unsupported levels and incomplete markup', () => {
    const raw = note.ChoicesRubyHTML;
    for (const ChoicesRubyHTML of [
      raw.replace(' is-correct', ''), raw.replace('class="_jc7"', 'class="_jc7 is-correct"'),
      raw.replace('choice-1', 'choice-5'), raw.replace('choice-1', 'choice-2'),
      raw.replace('data-choice-id="choice-1"', ''), raw.replace('choice-1', 'invalid id'),
      raw.replace('choice-1"', 'choice-1" DATA-CHOICE-ID="choice-2"'), raw.replace('</li>', ''),
      raw.replace('</li>', '<li class="is-correct" data-choice-id="other">X</li></li>'),
      raw + raw, raw + '<li data-choice-id="x" class="is-correct">X</li>', '', '\u2063',
    ]) expect(parse({ ChoicesRubyHTML })).toBeNull();
    expect(parse({ ChoicesHTML: list(false, [1]), ChoicesRubyHTML: list(true, [1]) })).toBeNull();
    expect(parse({ ChoicesHTML: list(false, [1, 3, 3, 2]) })).toBeNull();
    expect(parse({ ChoicesHTML: note.ChoicesHTML.replace('A2', '\u2063') })).toBeNull();
    expect(parse({ PromptJP: '\u2063' })).toBeNull();
    expect(parse({ JLPT: 'N0' })).toBeNull();
  });

  it('treats invisible placeholders as empty and never bases grading on answer text', () => {
    const q = parse({ AnswerRuby: '\u2063', PromptKORuby: '&#8291;', AnswerAudio: '\u2063',
      ExplanationRubyHTML: ' &#x2063; ', AnswerKORuby: 'A0' })!;
    expect(q.correctId).toBe('choice-1');
    expect(q.promptKo).toBeNull();
    expect(q.explanation).toBeNull();
    expect(q.answerRuby).toBeNull();
    expect(q.audio).toBeUndefined();
  });

  it('rejects a back list from a different unit even if the ids look the same', () => {
    const other = note.ChoicesRubyHTML.replace('unit-id="fixture"', 'unit-id="other"');
    expect(parse({ ChoicesRubyHTML: other })).toBeNull();
    const q = parse({ ExplanationRubyHTML: note.ExplanationRubyHTML.replace('<ol>', '<ol data-shuffle-unit-id="other">') });
    expect(q?.explanation).toBeNull();
    expect(q?.choices[0].explanation).toBeNull();
  });

  it('drops readings, numbering and translations from the front, even in a long choice', () => {
    const mixed = '<span class="_jcg">' + ruby + '</span><span lang="ko">가</span><span class="_jcc">H</span>';
    const q = parse({ PromptJP: mixed, ChoicesHTML: note.ChoicesHTML.replace('A2', mixed) })!;
    expect(html(q.prompt)).toBe('<span class="jlpt-q-target">A</span>');
    expect(html(q.choices[0].front)).toBe(html(q.prompt));
  });

  it('constructs only allowed elements and own classes, including after entity decoding', () => {
    const hostile = '<script>BAD</script><svg onload="BAD"><span>BAD</span></svg><img src="BAD">' +
      '<iframe src="BAD"></iframe><style>BAD</style><a href="BAD">BAD</a>' +
      '<span title=">" class="foreign _jch" onclick="BAD" style="color:red">&lt;x&gt; &amp; &#65;</span>';
    const q = parse({ PromptJP: hostile, ExplanationRubyHTML: hostile })!;
    const expected = '<span class="jlpt-q-emphasis">&lt;x&gt; &amp; A</span>';
    expect(html(q.prompt)).toBe(expected);
    expect(html(q.explanation)).toBe(expected);
    expect(parse({ PromptJP: '<span>'.repeat(40) + 'X' + '</span>'.repeat(40) })).toBeNull();
  });

  it('allows one local recording name and rejects URLs, paths, active formats and multiple sources', () => {
    for (const src of ['https://example.org/b.mp3', '//host/a.mp3', '../a.mp3', 'x\\a.mp3',
      'a&#47;b.mp3', '%2e%2e%2fx.mp3', 'data:text/plain,abc.mp3', 'javascript:bad.mp3', 'a.svg', 'a.mp3?x']) {
      expect(parse({ AnswerAudio: `<audio src="${src}"></audio>` })?.audio).toBeUndefined();
    }
    expect(parse({ AnswerAudio: note.AnswerAudio + note.AnswerAudio })?.audio).toBeUndefined();
  });
});
