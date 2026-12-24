import Long from 'long';
import { sentenceHtml } from './sentenceHtml';
import { grammarFixture } from './grammarFixture';
import * as anki from '../anki';
import { vocabularyTypes } from '../jlpt/questions/types';

// Keep the engine's original int64 even in synthetic collections.
async function type(name: string, fields: string[], templates: string[]) {
  const existing = (await anki.getNotetypeNames()).find(t => t.name === name);
  if (existing) {
    if (!Long.isLong(existing.id)) throw new Error('Expected a Long notetype id');
    return existing.id;
  }
  const result = await anki.addNotetype({
    name, config: { kind: anki.NotetypeKind.KIND_NORMAL },
    fields: fields.map(name => ({ name, config: {} })),
    templates: templates.map((name, i) => ({
      name, config: {
        qFormat: i === 1 ? '{{Optional}}' : `{{${fields[0]}}} #${i}`,
        aFormat: '{{FrontSide}}<hr id=answer>test',
      },
    })),
  });
  if (!Long.isLong(result.id)) throw new Error('Expected a Long notetype id');
  return result.id;
}

function fixtureNoteId({ noteId }: anki.AddNoteResponse) {
  if (!Long.isLong(noteId) || noteId.isNegative() || noteId.greaterThan(Number.MAX_SAFE_INTEGER)) {
    throw new Error('Expected a safe synthetic note id');
  }
  return noteId.toNumber();
}

function wordType() {
  return type('JLPT MAX덱 어휘', ['Word', 'JLPT', 'Optional', 'Reading', 'Meaning', 'WordAudioFile', 'ExamplesRendered', 'KanjiDetails'],
    ['어휘', '어휘(가나 보조)', '음성', '어휘(한국어→일본어)']);
}

const grammarFields = ['Item', 'Level', 'IsBasic', 'UnitID', 'FrontHTML', 'BackHTML',
  'IsGrammarForm', 'IsSentenceArrangement', 'IsPassageBlank'];
const grammarType = () => type('JLPT MAX덱 문법', grammarFields, ['Test']);

export async function seedGrammar() {
  const notetypeId = await grammarType();
  const deckId = await anki.createSimpleDeck('Test::Grammar');
  async function add(fields: Record<string, string>) {
    await anki.addNote({ notetypeId, fields: grammarFields.map(f => f === 'Item' ? fields.UnitID : fields[f] ?? '') }, deckId);
  }
  for (let n = 1; n <= 5; n++) {
    await add({ UnitID: 'basic-gr-n3-test' + n, Level: 'N3', IsBasic: '1', BackHTML: '<section>TEST BASIC ' + n + '</section>' });
    await add(grammarFixture('passage', n));
  }
  await add(grammarFixture('form'));
  await add(grammarFixture('arrangement'));
}

export async function seedJlpt() {
  const words = await wordType();
  const grammar = await grammarType();
  const questions = await questionType();
  const decks = {
    base: await anki.createSimpleDeck('Test::어휘::N5'),
    extra: await anki.createSimpleDeck('Test::어휘::N5::Extra'),
    renamed: await anki.createSimpleDeck('Renamed'),
    upper: await anki.createSimpleDeck('Test::어휘::N2'),
    grammar: await anki.createSimpleDeck('Test::문법::N5'),
    grammar4: await anki.createSimpleDeck('Moved'),
    practice: await anki.createSimpleDeck('Test::종합 실전::문법::N3::Test'),
    question: await anki.createSimpleDeck('Test::종합 실전::어휘::N3::Test'),
    audio: await anki.createSimpleDeck('Test::Audio'),
    reverse: await anki.createSimpleDeck('Test::Reverse'),
  };
  async function add(notetypeId: Long, deckId: number, fields: string[], tags: string[]) {
    await anki.addNote({ notetypeId, fields: notetypeId === grammar ? [...fields, '', '', '', '', '', '']
      : notetypeId === words ? [...fields, '', '', '', ''] : fields, tags }, deckId);
  }
  await add(words, decks.base, ['W1', 'N5', '', ''], ['jlpt::N5']);
  await add(words, decks.extra, ['W2', '', '', ''], []);
  await add(words, decks.renamed, ['W3', 'N4', '', ''], ['jlpt::N4']);
  await add(words, decks.upper, ['W4', 'N2', '', ''], ['jlpt::N2']);
  const vocabulary = '"note:JLPT MAX덱 어휘"';
  await anki.setDeck(await anki.searchCards(vocabulary + ' card:3'), decks.audio);
  await anki.setDeck(await anki.searchCards(vocabulary + ' card:4'), decks.reverse);
  await add(grammar, decks.grammar, ['G1', 'N5', ''], []);
  await add(grammar, decks.grammar4, ['G2', 'N4', '1'], ['N4', 'grammar::basic']);
  await add(grammar, decks.practice, ['P1', 'N3', ''], ['N3', 'grammar::grammar_form']);
  await add(questions, decks.question, questionFields.map((_, i) => ['P2', 'N3', 'test'][i] ?? ''), ['jlpt::N3', 'question::test']);
  return decks;
}

export async function seedKanji() {
  const vocabulary = await wordType();
  const basic = await type('JLPT 기초한자', ['Front', 'Back', 'Stroke', 'Sort'], ['Test']);
  const book = await type('Japanese 일본어 상용한자 무작정 따라하기',
    ['Unit', 'Expression', 'Meaning', 'Kanji Theme', 'Stroke'], ['Test']);
  const a = await anki.createSimpleDeck('Synthetic::A');
  const b = await anki.createSimpleDeck('Synthetic::B');
  const w = await anki.createSimpleDeck('Synthetic::W');
  const glyphs = Array.from({ length: 7 }, (_, i) => String.fromCodePoint(0x5000 + i));
  for (const index of [0, 1, 2]) {
    await anki.addNote({ notetypeId: basic, fields: [glyphs[index], 'B', '', String(index)], tags: [] }, a);
  }
  for (const index of [0, 3, 4, 5]) {
    await anki.addNote({ notetypeId: book, fields: [String(index), glyphs[index], '', '', ''], tags: [] }, b);
  }
  const words = [glyphs[0] + 'A', glyphs[0] + 'B', glyphs[0] + 'C',
    `<ruby>${glyphs[0]}<rt>${glyphs[5]}</rt></ruby>${glyphs[3]}${glyphs[6]}`, glyphs[4] + 'D'];
  const ids: number[] = [];
  for (const [i, value] of words.entries()) {
    const level = ['N3', 'N3', 'N4', 'N3', 'N2'][i];
    const result = await anki.addNote({ notetypeId: vocabulary,
      fields: [value, level, '', 'R' + i, '', '', '', ''], tags: ['jlpt::' + level] }, w);
    ids.push(fixtureNoteId(result));
  }
  return { basic: a, book: b, vocabulary: w, ids, glyphs };
}

export function exampleHtml(glyph: string) {
  return '<section><section class="test audio-scope"><div lang="ja"><ruby><rb>' + glyph +
    '</rb><rt>テスト</rt></ruby> ABC.</div><div lang="ja" class="_jba">PITCH</div>' +
    '<audio src="test-sentence.wav"></audio><div class="_j4h">문장 예시</div></section></section>';
}

export async function seedEar() {
  const notetypeId = await wordType();
  const deck = await anki.createSimpleDeck('Synthetic::Ear');
  const glyph = String.fromCodePoint(0x5000);
  const ids: number[] = [];
  for (let i = 0; i < 13; i++) {
    const word = glyph + (i === 1 ? String.fromCodePoint(0x5001) : 'あ'.repeat(i));
    const fields = [word, i === 12 ? 'N2' : 'N3', '', 'てすと' + 'あ'.repeat(i), '연습 예시 ' + i,
      '<audio src="test-word.wav"></audio>', exampleHtml(glyph),
      i === 1 ? '' : '<article data-kanji-character="' + glyph + '"></article>'];
    const added = await anki.addNote({ notetypeId, tags: ['jlpt::' + fields[1]], fields }, deck);
    ids.push(fixtureNoteId(added));
  }
  const cids = await anki.searchCards('deck:Synthetic::Ear card:어휘');
  const cards = await Promise.all(cids.map(id => anki.getCard(id)));
  await anki.updateCards(cards.filter(c => c.noteId?.toString() !== String(ids[11]))
    .map(c => ({ ...c, ctype: 2, queue: 2, interval: 10, due: 3 })));
  return { glyph, ids };
}

const verbs = `飲む のむ 마시다 5단동사·타동사 飲みます 飲まない 飲んで 飲んだ
食べる たべる 먹다 1단동사·타동사 食べます 食べない 食べて 食べた
読む よむ 읽다 5단동사·타동사 読みます 読まない 読んで 読んだ
書く かく 쓰다 5단동사·타동사 書きます 書かない 書いて 書いた
買う かう 사다 5단동사·타동사 買います 買わない 買って 買った
待つ まつ 기다리다 5단동사·타동사 待ちます 待たない 待って 待った
話す はなす 이야기하다 5단동사·타동사 話します 話さない 話して 話した
行く いく 가다 5단동사·자동사 行きます 行かない 行って 行った
帰る かえる 돌아가다 5단동사·자동사 帰ります 帰らない 帰って 帰った
座る すわる 앉다 5단동사·자동사 座ります 座らない 座って 座った
来る くる 오다 カ변동사·자동사 来ます 来ない 来て 来た
する する 하다 サ변동사·타동사 します しない して した`.split('\n').map(line => line.split(' '));

/** Twelve started verbs with the part of speech and form table of the real deck, and one not started. */
const particleExamples: Record<string, string> = {
  座る: sentenceHtml('[椅子|いす]{に}[座|すわ]る。', '의자에 앉다.'),
  行く: sentenceHtml('[妹|いもうと]は[毎朝|まいあさ]バスに[乗|の]って[町|まち]のはずれにある[大|おお]きな[学校|がっこう]{に}[行|い]く。',
    '여동생은 매일 아침 버스를 타고 마을 변두리에 있는 큰 학교에 간다.'),
  帰る: sentenceHtml('バス{で}[帰|かえ]る。', '버스로 돌아가다.'),
  買う: sentenceHtml('パン{を}[買|か]った。', '빵을 샀다.'),
  話す: sentenceHtml('[先生|せんせい]{に}[相談|そうだん]した。', '선생님께 상담했다.'),
  来る: sentenceHtml('[雨|あめ]{が}[降|ふ]る。', '비가 내리다.'),
  泳ぐ: sentenceHtml('[友達|ともだち]{に}[会|あ]った。', '친구를 만났다.'),
};

export async function seedVerbs() {
  const notetypeId = await type('JLPT MAX덱 어휘', ['Word', 'JLPT', 'Reading', 'Meaning', 'PartOfSpeech', 'ConjugationDetails', 'ExamplesRendered'], ['어휘']);
  const deck = await anki.createSimpleDeck('Synthetic::Verbs');
  const add = async ([word, reading, meaning, kind, ...forms]: string[]) => fixtureNoteId(await anki.addNote({ notetypeId, tags: ['jlpt::N5'],
    fields: [word, 'N5', reading, meaning, kind, ['ます', 'ない', 'て', 'た'].map((label, i) =>
      `<div><span>${label}형</span><span lang="ja">${forms[i]}</span></div>`).join(''), particleExamples[word] ?? ''] }, deck));
  const ids: number[] = [];
  for (const verb of verbs) ids.push(await add(verb));
  const cards = await Promise.all((await anki.searchCards('deck:Synthetic::Verbs')).map(id => anki.getCard(id)));
  await anki.updateCards(cards.map(c => ({ ...c, ctype: 2, queue: 2, interval: 10, due: 3 })));
  // A suspended word was set aside on purpose.
  const suspended = await add(['降りる', 'おりる', '내리다', '1단동사·자동사', '降ります', '降りない', '降りて', '降りた']);
  await anki.updateCards((await Promise.all((await anki.searchCards('nid:' + suspended)).map(id => anki.getCard(id)))).map(c => ({ ...c, ctype: 2, queue: -1, interval: 10, due: 3 })));
  const unseen = await add(['泳ぐ', 'およぐ', '헤엄치다', '5단동사·자동사', '泳ぎます', '泳がない', '泳いで', '泳いだ']);
  return { deck, notetypeId, ids, unseen, suspended };
}

/** Two notes of types that have no field for a reading. The second has none of the usual names at all. */
export async function seedPlain() {
  const deck = await anki.createSimpleDeck('Synthetic::Plain');
  const types = [await type('Synthetic kanji', ['Unit', 'Expression'], ['Test']), await type('Synthetic plain', ['A', 'B'], ['Test'])];
  for (const [i, notetypeId] of types.entries()) await anki.addNote({ notetypeId, fields: ['1' + i, 'x' + i], tags: [] }, deck);
  return { deck, types };
}

const questionFields = ['SortKey', 'JLPT', 'QuestionType', 'QuestionLabel', 'Instruction', 'PromptJP',
  'PromptKO', 'ChoicesHTML', 'AnswerJP', 'AnswerKO', 'ExplanationHTML', 'AnswerAudio', 'PromptRuby',
  'PromptKORuby', 'ChoicesRubyHTML', 'AnswerRuby', 'AnswerKORuby', 'ExplanationRubyHTML', 'QuestionV2', 'MediaIntentsV2'];

function questionType() {
  return type('JLPT MAX덱 어휘문제', questionFields, ['Test']);
}

export async function seedQuestions(count = 12) {
  const notetypeId = await questionType();
  const deckId = await anki.createSimpleDeck('Synthetic::Moved');
  const ids: number[] = [];
  // A moved deck without tags exercises field-only identification. Add one
  // ambiguous key, one non-choice N5 item and one lower-level choice item.
  for (let i = 0; i < count + 3; i++) {
    const labels = ['ア', 'イ', 'ウ', 'エ'];
    const key = i % 4;
    const unit = 'TEST-' + (i + 1);
    const ruby = (s: string) => `<ruby><rb>仮${s}</rb><rt>テスト${s}</rt></ruby>`;
    const options = (side: 'front' | 'back') => {
      const back = side === 'back';
      return `<ol class="_jcd" data-review-shuffle="choices" data-shuffle-unit-id="${unit}" data-shuffle-side="${side}">`
        + labels.map((label, j) => {
          const correct = back && (i === count || j === key);
          return `<li class="_jc7${correct ? ' is-correct' : ''}" data-choice-id="choice-${j}">`
            + `<span class="_jca"><span class="_jcb">${'①②③④'[j]}</span></span>`
            + `<span class="_jc8"><span class="_jc9" lang="ja">${back ? ruby(label) : '仮' + label}</span>`
            + (back ? `<span class="_jcc" lang="ko">보기 ${label}</span>` : '') + '</span></li>';
        }).join('') + '</ol>';
    };
    const noChoices = i === count + 1;
    const fields: Record<string, string> = {
      SortKey: unit, JLPT: i > count ? 'N5' : 'N3',
      QuestionType: noChoices ? 'date_reading' : vocabularyTypes[i % vocabularyTypes.length],
      Instruction: '표시된 자리에 들어갈 보기를 고르세요.',
      PromptJP: `テスト ${i + 1} · <span class="_jcg">仮Ａ</span>（<span class="_jc2">　</span>）仮Ｂ`,
      PromptRuby: `テスト ${i + 1} · ${ruby('Ａ')}（　）仮Ｂ`, PromptKORuby: '연습용 문항 ' + (i + 1),
      ChoicesHTML: noChoices ? '' : options('front'), ChoicesRubyHTML: noChoices ? '' : options('back'),
      AnswerRuby: ruby(labels[key]), AnswerKORuby: '정답 예시 ' + labels[key],
      AnswerAudio: '<audio class="_j1i" preload="none" src="synthetic.wav"></audio>',
      ExplanationRubyHTML: '<div>보기별 해설</div><ol class="_j1h">' + labels.map((label, j) =>
        `<li class="_j1e" data-choice-id="choice-${j}">연습용 해설 ${label}</li>`).join('') + '</ol>',
    };
    const result = await anki.addNote({ notetypeId, tags: [], fields: questionFields.map(f => fields[f] ?? '\u2063') }, deckId);
    ids.push(fixtureNoteId(result));
  }
  return ids;
}
