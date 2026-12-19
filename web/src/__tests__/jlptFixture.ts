import * as anki from '../anki';

// Synthetic records for a temporary desktop host only.
async function type(name: string, fields: string[], templates: string[]) {
  const result = await anki.addNotetype({
    name, config: { kind: anki.NotetypeKind.KIND_NORMAL },
    fields: fields.map(name => ({ name, config: {} })),
    templates: templates.map((name, i) => ({
      name, config: {
        qFormat: i === 1 ? '{{Optional}}' : `{{Item}} #${i}`,
        aFormat: '{{FrontSide}}<hr id=answer>test',
      },
    })),
  });
  return anki.toNumber(result.id);
}

export async function seedJlpt() {
  const words = await type('JLPT MAX덱 어휘', ['Item', 'JLPT', 'Optional'],
    ['어휘', '어휘(가나 보조)', '음성', '어휘(한국어→일본어)']);
  const grammar = await type('JLPT MAX덱 문법', ['Item', 'Level', 'IsBasic'], ['Test']);
  const questions = await type('JLPT MAX덱 어휘문제', ['Item', 'Level'], ['Test']);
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
  async function add(notetypeId: number, deckId: number, fields: string[], tags: string[]) {
    await anki.addNote({ notetypeId, fields, tags }, deckId);
  }
  await add(words, decks.base, ['W1', 'N5', ''], ['jlpt::N5']);
  await add(words, decks.extra, ['W2', '', ''], []);
  await add(words, decks.renamed, ['W3', 'N4', ''], ['jlpt::N4']);
  await add(words, decks.upper, ['W4', 'N2', ''], ['jlpt::N2']);
  const vocabulary = '"note:JLPT MAX덱 어휘"';
  await anki.setDeck(await anki.searchCards(vocabulary + ' card:3'), decks.audio);
  await anki.setDeck(await anki.searchCards(vocabulary + ' card:4'), decks.reverse);
  await add(grammar, decks.grammar, ['G1', 'N5', ''], []);
  await add(grammar, decks.grammar4, ['G2', 'N4', '1'], ['N4', 'grammar::basic']);
  await add(grammar, decks.practice, ['P1', 'N3', ''], ['N3', 'grammar::grammar_form']);
  await add(questions, decks.question, ['P2', 'N3'], ['jlpt::N3', 'question::test']);
  return decks;
}
