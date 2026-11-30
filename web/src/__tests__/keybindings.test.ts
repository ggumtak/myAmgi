import { describe, expect, it } from 'vitest';

import {
  DEFAULT_BINDINGS,
  KEY_BINDINGS_PREF,
  STUDY_ACTION_IDS,
  assignKey,
  buildKeyIndex,
  countBoundKeys,
  eventToToken,
  flagFromToken,
  hasVolumeBinding,
  isDefaultBindings,
  isValidToken,
  removeKey,
  reservedTokenReason,
  resetToDefaults,
  resolveBindings,
  tokenLabel,
  type KeyEventLike,
  type StudyActionId,
} from '../keybindings';

const defaultIndex = buildKeyIndex(resolveBindings({}));

function actionFor(ev: KeyEventLike): StudyActionId | undefined {
  const token = eventToToken(ev);
  return token ? defaultIndex.get(token) : undefined;
}

describe('eventToToken', () => {
  it('maps the reviewer keys of the old hard-coded handler', () => {
    const cases: Array<[KeyEventLike, StudyActionId | undefined]> = [
      [{ key: ' ' }, 'showOrGood'],
      [{ key: 'Spacebar' }, 'showOrGood'],
      [{ key: 'Enter' }, 'showOrGood'],
      [{ key: 'Enter', source: 'shell' }, 'showOrGood'],
      [{ key: 'dpad_center', source: 'shell' }, 'showOrGood'],
      [{ key: 'VolumeDown', source: 'shell' }, 'showOrGood'],
      [{ key: 'AudioVolumeDown' }, 'showOrGood'],
      [{ key: 'keycode_volume_down', source: 'shell' }, 'showOrGood'],
      [{ key: 'PageDown' }, 'showOrGood'],
      [{ key: 'ArrowRight', source: 'shell' }, 'showOrGood'],
      [{ key: 'dpad_right', source: 'shell' }, 'showOrGood'],
      [{ key: 'MediaTrackNext', source: 'shell' }, 'showOrGood'],
      [{ key: 'MediaPlayPause', source: 'shell' }, 'showOrGood'],
      [{ key: 'VolumeUp', source: 'shell' }, 'showOrAgain'],
      [{ key: 'AudioVolumeUp' }, 'showOrAgain'],
      [{ key: 'PageUp' }, 'showOrAgain'],
      [{ key: 'ArrowLeft', source: 'shell' }, 'showOrAgain'],
      [{ key: 'dpad_left', source: 'shell' }, 'showOrAgain'],
      [{ key: 'MediaTrackPrevious', source: 'shell' }, 'showOrAgain'],
      [{ key: '1' }, 'again'],
      [{ key: '2' }, 'hard'],
      [{ key: '3' }, 'good'],
      [{ key: '4' }, 'easy'],
      [{ key: 'u' }, 'undo'],
      [{ key: 'z', ctrl: true }, 'undo'],
      [{ key: 'z', meta: true }, 'undo'],
      [{ key: 'Z', ctrl: true, shift: true }, 'redo'],
      [{ key: 'y', ctrl: true }, 'redo'],
      [{ key: 'r' }, 'replayAudio'],
      [{ key: 'MediaStop', source: 'shell' }, 'stopAudio'],
      [{ key: 'e' }, 'editNote'],
      [{ key: '*', shift: true }, 'mark'],
      [{ key: '-' }, 'buryCard'],
      [{ key: '=' }, 'buryNote'],
      [{ key: '@', shift: true }, 'suspendCard'],
      [{ key: '!', shift: true }, 'suspendNote'],
      [{ key: 'b' }, 'whiteboard'],
      [{ key: '?', shift: true }, 'help'],
      [{ key: 'q' }, 'hanjaOpen'],
      [{ key: 'KeyQ', source: 'shell' }, 'hanjaOpen'],
      [{ key: 'w' }, 'hanjaNext'],
      [{ key: 'KeyW', source: 'shell' }, 'hanjaNext'],
      [{ key: 'W', shift: true }, 'hanjaPrev'],
      [{ key: 'KeyW', shift: true, source: 'shell' }, 'hanjaPrev'],
    ];
    for (const [ev, expected] of cases) {
      expect(actionFor(ev), JSON.stringify(ev)).toBe(expected);
    }
  });

  it('scrolls with vertical keyboard and remote arrows', () => {
    expect(eventToToken({ key: 'ArrowRight' })).toBe('ArrowRight');
    expect(eventToToken({ key: 'ArrowLeft', source: 'keyboard' })).toBe('ArrowLeft');
    expect(actionFor({ key: 'ArrowRight' })).toBeUndefined();
    expect(actionFor({ key: 'ArrowLeft' })).toBeUndefined();
    expect(actionFor({ key: 'ArrowUp', source: 'shell' })).toBe('scrollUp');
    expect(actionFor({ key: 'ArrowDown' })).toBe('scrollDown');
    expect(eventToToken({ key: 'ArrowUp', source: 'shell' })).toBe('DpadUp');
    expect(eventToToken({ key: 'dpad_down', source: 'shell' })).toBe('DpadDown');
  });

  it('uses the physical letter for a Korean IME layout', () => {
    expect(eventToToken({ key: 'ㅂ', code: 'KeyQ' })).toBe('q');
    expect(eventToToken({ key: 'ㅈ', code: 'KeyW' })).toBe('w');
    expect(eventToToken({ key: 'ㅉ', code: 'KeyW', shift: true })).toBe('Shift+w');
    expect(eventToToken({ key: 'ㅋ', code: 'KeyZ', ctrl: true })).toBe('Ctrl+z');
    expect(eventToToken({ key: 'Process', code: 'KeyE' })).toBe('e');
    expect(actionFor({ key: 'ㄷ', code: 'KeyE' })).toBe('editNote');
  });

  it('records Shift only where the key value does not encode it', () => {
    expect(eventToToken({ key: 'A', shift: true })).toBe('Shift+a');
    expect(eventToToken({ key: 'A' })).toBe('a'); // Caps Lock
    expect(eventToToken({ key: '?', shift: true })).toBe('?');
    expect(eventToToken({ key: '*', shift: true })).toBe('*');
    expect(eventToToken({ key: 'Enter', shift: true })).toBe('Shift+Enter');
    expect(eventToToken({ key: ' ', shift: true })).toBe('Shift+Space');
    expect(eventToToken({ key: 'F5', shift: true, ctrl: true })).toBe('Ctrl+Shift+F5');
    expect(eventToToken({ key: '1', ctrl: true })).toBe('Ctrl+1');
  });

  it('ignores lone modifiers', () => {
    for (const key of ['Shift', 'Control', 'Meta', 'Alt', 'AltGraph', 'CapsLock']) {
      expect(eventToToken({ key, shift: true, ctrl: true })).toBeNull();
    }
    expect(eventToToken({ key: '' })).toBeNull();
  });

  it('normalises named keys', () => {
    expect(eventToToken({ key: 'Esc' })).toBe('Escape');
    expect(eventToToken({ key: 'Del' })).toBe('Delete');
    expect(eventToToken({ key: 'f12' })).toBe('F12');
    expect(eventToToken({ key: 'Backspace' })).toBe('Backspace');
    expect(eventToToken({ key: 'Digit7', source: 'shell' })).toBe('7');
  });
});

describe('reserved tokens', () => {
  it('rejects Tab, Escape and the flag shortcuts', () => {
    expect(reservedTokenReason('Tab')).toBeTruthy();
    expect(reservedTokenReason('Shift+Tab')).toBeTruthy();
    expect(reservedTokenReason('Escape')).toBeTruthy();
    expect(reservedTokenReason('Ctrl+3')).toBeTruthy();
    expect(reservedTokenReason('Ctrl+8')).toBeNull();
    expect(reservedTokenReason('3')).toBeNull();
    expect(flagFromToken('Ctrl+0')).toBe(0);
    expect(flagFromToken('Ctrl+7')).toBe(7);
    expect(flagFromToken('Ctrl+Shift+1')).toBeNull();
    expect(isValidToken('Tab')).toBe(false);
    expect(isValidToken('Shift')).toBe(false);
    expect(isValidToken('a b')).toBe(false);
    expect(isValidToken('Shift+Ctrl+z')).toBe(false);
    expect(isValidToken('Ctrl+Shift+z')).toBe(true);
    expect(isValidToken('Ctrl++')).toBe(true);
  });
});

describe('resolveBindings', () => {
  it('returns the defaults for empty prefs', () => {
    const b = resolveBindings({});
    expect(isDefaultBindings(b)).toBe(true);
    for (const id of STUDY_ACTION_IDS) expect(b[id]).toEqual([...DEFAULT_BINDINGS[id]]);
    expect(countBoundKeys(b)).toBe(37);
    expect(hasVolumeBinding(b)).toBe(true);
  });

  it('falls back per action for missing or garbage entries', () => {
    const b = resolveBindings({
      [KEY_BINDINGS_PREF]: {
        again: ['j'],
        good: 'nope',
        easy: [1, 2],
        hard: [],
        bogus: ['x'],
      },
    });
    expect(b.again).toEqual(['j']);
    expect(b.good).toEqual(['3']);
    expect(b.easy).toEqual(['4']);
    expect(b.hard).toEqual([]);
    expect(b.undo).toEqual(['u', 'Ctrl+z']);
    expect(Object.keys(b)).not.toContain('bogus');

    for (const garbage of [null, 'x', 42, ['a'], true]) {
      expect(isDefaultBindings(resolveBindings({ [KEY_BINDINGS_PREF]: garbage }))).toBe(true);
    }
    expect(isDefaultBindings(resolveBindings(null))).toBe(true);
  });

  it('drops invalid and duplicate tokens; stored keys win over defaults', () => {
    const b = resolveBindings({
      [KEY_BINDINGS_PREF]: {
        again: ['1', 'Tab', 'Ctrl+2', '', 'Space'],
        hard: ['1', 'k'],
      },
    });
    expect(b.again).toEqual(['1', 'Space']);
    expect(b.hard).toEqual(['k']);
    // showOrGood is not stored: its default Space stays with `again`.
    expect(b.showOrGood).toEqual(['Enter', 'VolumeDown', 'PageDown', 'DpadRight', 'MediaTrackNext', 'MediaPlayPause']);
    expect(buildKeyIndex(b).get('Space')).toBe('again');
  });
});

describe('assignKey / removeKey', () => {
  it('moves a key from its previous owner', () => {
    const start = resetToDefaults();
    const { bindings, movedFrom } = assignKey(start, 'easy', '3');
    expect(movedFrom).toBe('good');
    expect(bindings.easy).toEqual(['4', '3']);
    expect(bindings.good).toEqual([]);
    expect(buildKeyIndex(bindings).get('3')).toBe('easy');
    // The input is not mutated.
    expect(start.good).toEqual(['3']);
  });

  it('adds a new key without movedFrom and ignores repeats and invalid tokens', () => {
    const start = resetToDefaults();
    const added = assignKey(start, 'showOrGood', 'j');
    expect(added.movedFrom).toBeUndefined();
    expect(added.bindings.showOrGood).toContain('j');
    expect(assignKey(added.bindings, 'showOrGood', 'j').bindings).toBe(added.bindings);
    expect(assignKey(start, 'again', 'Tab').bindings).toBe(start);
    expect(assignKey(start, 'again', 'Ctrl+1').bindings).toBe(start);
  });

  it('removes a key', () => {
    const start = resetToDefaults();
    const next = removeKey(start, 'undo', 'u');
    expect(next.undo).toEqual(['Ctrl+z']);
    expect(removeKey(next, 'undo', 'u')).toBe(next);
    expect(isDefaultBindings(next)).toBe(false);
  });
});

describe('tokenLabel', () => {
  it('formats keys in Korean', () => {
    expect(tokenLabel('Space')).toBe('스페이스');
    expect(tokenLabel('Enter')).toBe('엔터');
    expect(tokenLabel('Backspace')).toBe('백스페이스');
    expect(tokenLabel('ArrowLeft')).toBe('←');
    expect(tokenLabel('ArrowDown')).toBe('↓');
    expect(tokenLabel('DpadRight')).toBe('리모컨 →');
    expect(tokenLabel('DpadUp')).toBe('리모컨 ↑');
    expect(tokenLabel('VolumeUp')).toBe('볼륨 +');
    expect(tokenLabel('VolumeDown')).toBe('볼륨 −');
    expect(tokenLabel('PageUp')).toBe('Page Up');
    expect(tokenLabel('PageDown')).toBe('Page Down');
    expect(tokenLabel('MediaPlayPause')).toBe('재생/일시정지');
    expect(tokenLabel('MediaTrackNext')).toBe('다음 곡');
    expect(tokenLabel('MediaTrackPrevious')).toBe('이전 곡');
    expect(tokenLabel('MediaStop')).toBe('정지');
    expect(tokenLabel('q')).toBe('Q');
    expect(tokenLabel('Shift+w')).toBe('Shift + W');
    expect(tokenLabel('Ctrl+Shift+z')).toBe('Ctrl + Shift + Z');
    expect(tokenLabel('Ctrl+y')).toBe('Ctrl + Y');
    expect(tokenLabel('?')).toBe('?');
    expect(tokenLabel('1')).toBe('1');
    expect(tokenLabel('F5')).toBe('F5');
  });
});
