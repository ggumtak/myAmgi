import { describe, expect, it } from 'vitest';

import * as anki from '../../anki';
import { fieldWarning, formatRecordingDuration, resolveInitialAddDeckId } from './NoteEditorView';
import { applyEdits, sameNote } from './noteEdits';
import { isFieldHtmlEmpty, stripColorFromHtml } from './RichFieldInput';

describe('RichFieldInput helpers', () => {
  it('treats trailing <br>, empty wrappers, and nbsp as empty while keeping text or media', () => {
    expect(isFieldHtmlEmpty('')).toBe(true);
    expect(isFieldHtmlEmpty('   ')).toBe(true);
    expect(isFieldHtmlEmpty('<br>')).toBe(true);
    expect(isFieldHtmlEmpty('<div><br></div>')).toBe(true);
    expect(isFieldHtmlEmpty('<p>&nbsp;</p>')).toBe(true);
    expect(isFieldHtmlEmpty('\u200B\uFEFF')).toBe(true);

    expect(isFieldHtmlEmpty('hello')).toBe(false);
    expect(isFieldHtmlEmpty('<b>가나다</b>')).toBe(false);
    expect(isFieldHtmlEmpty('<img src="a.png">')).toBe(false);
    expect(isFieldHtmlEmpty('[sound:clip.mp3]')).toBe(false);
    expect(isFieldHtmlEmpty('<hr>')).toBe(false);
  });

  it('strips inline text color without removing bold, italic, underline, or background color', () => {
    expect(stripColorFromHtml('<font color="#E04848"><b>강조</b></font>')).toBe('<b>강조</b>');
    expect(
      stripColorFromHtml('<span style="color: rgb(224, 72, 72); font-weight: bold;">단어</span>')
    ).toBe('<span style="font-weight: bold">단어</span>');
    expect(
      stripColorFromHtml('<span style="color: #2585E8"><i>기울임</i></span>')
    ).toBe('<i>기울임</i>');
    expect(
      stripColorFromHtml(
        '<span style="background-color: yellow; color: red"><u>밑줄</u></span>'
      )
    ).toBe('<span style="background-color: yellow"><u>밑줄</u></span>');
    expect(stripColorFromHtml('<span class="keep" style="color: blue">텍스트</span>')).toBe(
      '<span class="keep">텍스트</span>'
    );
  });
});

describe('NoteEditorView helpers', () => {
  it('respects addingDefaultsToCurrentDeck over editor.lastDeckId unless explicit route deck is set', () => {
    const decks = [1, 10, 20];

    // Explicit route deck (?deck=20) always wins
    expect(
      resolveInitialAddDeckId({
        defaultDeckId: 20,
        addingDefaultsToCurrentDeck: true,
        backendDefaultDeckId: 10,
        lastDeckId: 1,
        availableDeckIds: decks,
      })
    ).toBe(20);

    // When addingDefaultsToCurrentDeck is ON, Anki's current/default deck wins over lastDeckId
    expect(
      resolveInitialAddDeckId({
        addingDefaultsToCurrentDeck: true,
        backendDefaultDeckId: 10,
        lastDeckId: 20,
        availableDeckIds: decks,
      })
    ).toBe(10);

    // When addingDefaultsToCurrentDeck is OFF, prefs['editor.lastDeckId'] is preferred
    expect(
      resolveInitialAddDeckId({
        addingDefaultsToCurrentDeck: false,
        backendDefaultDeckId: 10,
        lastDeckId: 20,
        availableDeckIds: decks,
      })
    ).toBe(20);

    // Falls back gracefully when lastDeckId was deleted
    expect(
      resolveInitialAddDeckId({
        addingDefaultsToCurrentDeck: false,
        backendDefaultDeckId: 10,
        lastDeckId: 999,
        availableDeckIds: decks,
      })
    ).toBe(10);
  });

  it('formats voice recording durations as M:SS', () => {
    expect(formatRecordingDuration(0)).toBe('0:00');
    expect(formatRecordingDuration(-5)).toBe('0:00');
    expect(formatRecordingDuration(7)).toBe('0:07');
    expect(formatRecordingDuration(60)).toBe('1:00');
    expect(formatRecordingDuration(65.9)).toBe('1:05');
  });
});

describe('sameNote', () => {
  it('knows a note the engine has stored', () => {
    const sent = { notetypeId: 1, fields: ['\u1100\u1161', 'b'], tags: ['Verb', 'a'] };
    expect(sameNote(sent, { id: 5, notetypeId: 1, fields: ['가', 'b'], tags: ['a', 'verb'] })).toBe(true);
    expect(sameNote(sent, { ...sent, fields: ['가', 'c'] })).toBe(false);
    expect(sameNote(sent, { ...sent, tags: ['a'] })).toBe(false);
  });
});

describe('applyEdits', () => {
  const note = (fields: string[], tags: string[], notetypeId = 1) => ({ id: 1, notetypeId, fields, tags });
  const opened = note(['a', 'b', 'c'], ['x', 'y']);

  it('keeps stored fields and tags that were not edited here', () => {
    const edited = note(['a2', 'b', 'c2'], ['x', 'mine']);
    const stored = { ...note(['a', 'B', 'C'], ['x', 'y', 'theirs']), usn: 7 };
    expect(applyEdits(opened, edited, stored)).toEqual({ ...stored, fields: ['a2', 'B', 'c2'], tags: ['x', 'theirs', 'mine'] });
  });
  it('does not bring back a tag removed elsewhere or mix two note types', () => {
    expect(applyEdits(opened, opened, note(['a', 'b', 'c'], ['y'])).tags).toEqual(['y']);
    const edited = note(['a2', 'b', 'c'], ['x']);
    expect(applyEdits(opened, edited, note(['1', '2', '3'], [], 2))).toBe(edited);
    expect(applyEdits(opened, edited, note(['a', 'b'], []))).toBe(edited);
  });
  it('takes back an edit that an earlier attempt may have stored', () => {
    const first = note(['a2', 'b', 'c'], ['x', 'typo']);
    const stored = note(['a2', 'PC', 'c'], ['x', 'typo', 'theirs']);
    const back = { fields: ['a', 'PC', 'c'], tags: ['x', 'theirs', 'y'] };
    expect(applyEdits(opened, opened, stored, [first])).toMatchObject(back);
    // The engine stored the tag in the letter case it knew.
    expect(applyEdits(opened, opened, note(['a2', 'PC', 'c'], ['x', 'Typo', 'theirs']), [first])).toMatchObject(back);
    // The attempt to take it back may have failed as well.
    expect(applyEdits(opened, opened, stored, [first, opened])).toMatchObject(back);
  });
});

describe('first field notice', () => {
  it('does not call a blank form a mistake until it was cleared or saved', () => {
    expect(fieldWarning(anki.NoteFieldsState.EMPTY, false)).toBeNull();
    expect(fieldWarning(anki.NoteFieldsState.EMPTY, true)).not.toBeNull();
    expect(fieldWarning(anki.NoteFieldsState.DUPLICATE, false)?.canSearchDupes).toBe(true);
  });
});
