/**
 * Reviewer key bindings: which keyboard / remote key runs which study action.
 *
 * Pure module (no React, no DOM). Stored in host prefs under `study.keyBindings` as a full
 * map `{ [actionId]: string[] }` of key tokens. Missing or invalid entries fall back to the
 * defaults per action, so actions added later get their default keys.
 *
 * Token format: optional `Ctrl+` then `Shift+` then the key name.
 * - Ctrl = ctrlKey or metaKey.
 * - Shift is recorded only for keys whose `key` value does not already encode it: letters
 *   (stored lowercase), digits and named keys. Printable symbols (`?`, `*`, `!`, …) are
 *   stored as the produced character without `Shift+`.
 * - Key names: `a`–`z`, `0`–`9`, `Space`, `Enter`, `Backspace`, `ArrowLeft/Right/Up/Down`
 *   (keyboard arrows), `DpadLeft/Right/Up/Down` (Android shell D-pad), `VolumeUp`,
 *   `VolumeDown`, `PageUp`, `PageDown`, `MediaPlayPause`, `MediaTrackNext`,
 *   `MediaTrackPrevious`, `MediaStop`, `F1`–`F12`, `Home`, `End`, `Delete`; other printable
 *   characters as-is. `Tab` (focus) and `Escape` (close) are not bindable; `Ctrl+0`–`Ctrl+7`
 *   are the fixed flag shortcuts.
 */

export const KEY_BINDINGS_PREF = 'study.keyBindings';

export type StudyActionId =
  | 'showOrGood'
  | 'showOrAgain'
  | 'again'
  | 'hard'
  | 'good'
  | 'easy'
  | 'undo'
  | 'redo'
  | 'scrollUp'
  | 'scrollDown'
  | 'replayAudio'
  | 'stopAudio'
  | 'editNote'
  | 'mark'
  | 'buryCard'
  | 'buryNote'
  | 'suspendCard'
  | 'suspendNote'
  | 'whiteboard'
  | 'help'
  | 'pomodoro'
  | 'hanjaOpen'
  | 'hanjaNext'
  | 'hanjaPrev';

export type KeyBindings = Record<StudyActionId, string[]>;

export interface StudyActionGroup {
  id: 'grade' | 'card' | 'other';
  label: string;
  actions: StudyActionId[];
}

export const STUDY_ACTION_GROUPS: readonly StudyActionGroup[] = [
  {
    id: 'grade',
    label: '채점',
    actions: ['showOrGood', 'showOrAgain', 'again', 'hard', 'good', 'easy'],
  },
  {
    id: 'card',
    label: '카드',
    actions: [
      'scrollUp',
      'scrollDown',
      'undo',
      'redo',
      'replayAudio',
      'stopAudio',
      'editNote',
      'mark',
      'buryCard',
      'buryNote',
      'suspendCard',
      'suspendNote',
    ],
  },
  {
    id: 'other',
    label: '기타',
    actions: ['whiteboard', 'help', 'pomodoro', 'hanjaOpen', 'hanjaNext', 'hanjaPrev'],
  },
];

/** Every action, in display order. */
export const STUDY_ACTION_IDS: readonly StudyActionId[] = STUDY_ACTION_GROUPS.flatMap(
  (g) => g.actions
);

/** Short Korean label (toasts, sheet titles). */
export const STUDY_ACTION_LABELS: Record<StudyActionId, string> = {
  showOrGood: '정답 보기 → 알맞음',
  showOrAgain: '정답 보기 → 다시',
  again: '다시',
  hard: '어려움',
  good: '알맞음',
  easy: '쉬움',
  scrollUp: '카드 위로 스크롤',
  scrollDown: '카드 아래로 스크롤',
  undo: '되돌리기',
  redo: '다시 실행',
  replayAudio: '소리 다시 듣기',
  stopAudio: '소리 멈추기',
  editNote: '노트 편집',
  mark: '표시',
  buryCard: '카드 숨기기',
  buryNote: '노트 숨기기',
  suspendCard: '카드 일시 중지',
  suspendNote: '노트 일시 중지',
  whiteboard: '필기장',
  help: '단축키 안내',
  pomodoro: '뽀모도로 켜기/끄기',
  hanjaOpen: '한자 조회',
  hanjaNext: '다음 한자',
  hanjaPrev: '이전 한자',
};

/**
 * Label with the two-button reviewer's names, for lists (settings rows, help sheet).
 * In two-button mode `again` = 모름 and `good` (and `hard`) = 암기 완료; `easy` does nothing.
 */
export function studyActionFullLabel(id: StudyActionId): string {
  if (id === 'again') return '다시 (모름)';
  if (id === 'good') return '알맞음 (암기 완료)';
  return STUDY_ACTION_LABELS[id];
}

export const DEFAULT_BINDINGS: Readonly<Record<StudyActionId, readonly string[]>> = {
  showOrGood: [
    'Space',
    'Enter',
    'VolumeDown',
    'PageDown',
    'DpadRight',
    'MediaTrackNext',
    'MediaPlayPause',
  ],
  showOrAgain: ['VolumeUp', 'PageUp', 'DpadLeft', 'MediaTrackPrevious'],
  again: ['1'],
  hard: ['2'],
  good: ['3'],
  easy: ['4'],
  scrollUp: ['ArrowUp', 'DpadUp'],
  scrollDown: ['ArrowDown', 'DpadDown'],
  undo: ['u', 'Ctrl+z'],
  redo: ['Ctrl+Shift+z', 'Ctrl+y'],
  replayAudio: ['r'],
  stopAudio: ['MediaStop'],
  editNote: ['e'],
  mark: ['*'],
  buryCard: ['-'],
  buryNote: ['='],
  suspendCard: ['@'],
  suspendNote: ['!'],
  whiteboard: ['b'],
  help: ['?'],
  pomodoro: ['p'],
  hanjaOpen: ['q'],
  hanjaNext: ['w'],
  hanjaPrev: ['Shift+w'],
};

/** Keys the Android shell can forward (offered as tappable chips in the capture sheet). */
export const SPECIAL_KEY_TOKENS: readonly string[] = [
  'VolumeUp',
  'VolumeDown',
  'PageUp',
  'PageDown',
  'DpadLeft',
  'DpadRight',
  'DpadUp',
  'DpadDown',
  'MediaPlayPause',
  'MediaTrackNext',
  'MediaTrackPrevious',
  'MediaStop',
];

export const VOLUME_KEY_TOKENS: readonly string[] = ['VolumeUp', 'VolumeDown'];

/* --------------------------------------------------------------------------
 * Event → token
 * ------------------------------------------------------------------------ */

export interface KeyEventLike {
  key: string;
  code?: string;
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
  /** `shell` = Android key event (D-pad arrows become `Dpad*`). */
  source?: 'keyboard' | 'shell';
}

const MODIFIER_KEY_NAMES = new Set([
  'shift',
  'control',
  'ctrl',
  'meta',
  'alt',
  'altgraph',
  'capslock',
  'os',
  'super',
  'hyper',
  'fn',
  'fnlock',
  'numlock',
  'scrolllock',
  'symbol',
  'symbollock',
]);

/** True for a lone modifier press (Shift, Control, Meta, Alt, …). */
export function isModifierKey(key: string): boolean {
  return MODIFIER_KEY_NAMES.has(key.trim().toLowerCase());
}

const NAMED_ALIASES: Record<string, string> = {
  enter: 'Enter',
  return: 'Enter',
  dpad_center: 'Enter',
  dpadcenter: 'Enter',
  backspace: 'Backspace',
  tab: 'Tab',
  escape: 'Escape',
  esc: 'Escape',
  delete: 'Delete',
  del: 'Delete',
  forward_del: 'Delete',
  home: 'Home',
  move_home: 'Home',
  end: 'End',
  move_end: 'End',
  volumedown: 'VolumeDown',
  volume_down: 'VolumeDown',
  audiovolumedown: 'VolumeDown',
  volumeup: 'VolumeUp',
  volume_up: 'VolumeUp',
  audiovolumeup: 'VolumeUp',
  pagedown: 'PageDown',
  page_down: 'PageDown',
  pageup: 'PageUp',
  page_up: 'PageUp',
  dpad_left: 'DpadLeft',
  dpadleft: 'DpadLeft',
  dpad_right: 'DpadRight',
  dpadright: 'DpadRight',
  dpad_up: 'DpadUp',
  dpadup: 'DpadUp',
  dpad_down: 'DpadDown',
  dpaddown: 'DpadDown',
  mediaplaypause: 'MediaPlayPause',
  media_play_pause: 'MediaPlayPause',
  mediatracknext: 'MediaTrackNext',
  media_next: 'MediaTrackNext',
  mediatrackprevious: 'MediaTrackPrevious',
  media_previous: 'MediaTrackPrevious',
  mediastop: 'MediaStop',
  media_stop: 'MediaStop',
};

const ARROWS: Record<string, string> = {
  arrowleft: 'Left',
  left: 'Left',
  arrowright: 'Right',
  right: 'Right',
  arrowup: 'Up',
  up: 'Up',
  arrowdown: 'Down',
  down: 'Down',
};

/** Base key name (without modifiers) for an event, or null for modifiers / nothing. */
function baseKeyName(keyRaw: string, code: string, source: KeyEventLike['source']): string | null {
  // Space before trimming: `' '.trim()` is empty.
  if (keyRaw === ' ' || keyRaw === ' ') return 'Space';
  const key = keyRaw.trim();
  const codeLetter = /^Key([A-Z])$/.exec(code);

  if (!key) return codeLetter ? codeLetter[1].toLowerCase() : null;

  let lower = key.toLowerCase();
  if (lower.startsWith('keycode_')) lower = lower.slice('keycode_'.length);
  if (lower === 'spacebar' || lower === 'space') return 'Space';
  if (isModifierKey(lower)) return null;

  const arrow = ARROWS[lower];
  if (arrow) return source === 'shell' ? `Dpad${arrow}` : `Arrow${arrow}`;

  const named = NAMED_ALIASES[lower];
  if (named) return named;

  const fkey = /^f([1-9]|1[0-2])$/.exec(lower);
  if (fkey) return `F${fkey[1]}`;

  // Shell / code spellings: KeyQ, Digit1.
  const keyLetter = /^key([a-z])$/.exec(lower);
  if (keyLetter) return keyLetter[1];
  const keyDigit = /^digit([0-9])$/.exec(lower);
  if (keyDigit) return keyDigit[1];

  // IME placeholders: use the physical key for letters.
  if (lower === 'process' || lower === 'unidentified' || lower === 'dead') {
    return codeLetter ? codeLetter[1].toLowerCase() : null;
  }

  const chars = Array.from(key);
  if (chars.length === 1) {
    const ch = chars[0];
    if (/^[a-zA-Z]$/.test(ch)) return ch.toLowerCase();
    if (/^[0-9]$/.test(ch)) return ch;
    // A non-Latin letter (Korean IME layout: `ㅂ` on KeyQ) → the physical letter.
    if (codeLetter && /\p{L}/u.test(ch) && !/^[\u0000-\u007f]$/.test(ch)) {
      return codeLetter[1].toLowerCase();
    }
    return ch;
  }

  // A composed multi-character value from an IME on a letter key.
  if (codeLetter && /\p{L}/u.test(key) && !/^[A-Za-z0-9]+$/.test(key)) {
    return codeLetter[1].toLowerCase();
  }

  // Any other named key (Insert, ContextMenu, …): keep its name.
  return key;
}

/** True when `Shift+` is part of the token for this base key (letters, digits, named keys). */
function shiftCounts(base: string): boolean {
  if (/^[a-z0-9]$/.test(base)) return true;
  return Array.from(base).length > 1;
}

/** Token for a key event, or null for a lone modifier / empty key. */
export function eventToToken(ev: KeyEventLike): string | null {
  const base = baseKeyName(ev.key ?? '', ev.code ?? '', ev.source);
  if (!base) return null;
  let token = '';
  if (ev.ctrl || ev.meta) token += 'Ctrl+';
  if (ev.shift && shiftCounts(base)) token += 'Shift+';
  return token + base;
}

/* --------------------------------------------------------------------------
 * Validation
 * ------------------------------------------------------------------------ */

function splitToken(token: string): { ctrl: boolean; shift: boolean; base: string } {
  let rest = token;
  let ctrl = false;
  let shift = false;
  if (rest.startsWith('Ctrl+') && rest.length > 'Ctrl+'.length) {
    ctrl = true;
    rest = rest.slice('Ctrl+'.length);
  }
  if (rest.startsWith('Shift+') && rest.length > 'Shift+'.length) {
    shift = true;
    rest = rest.slice('Shift+'.length);
  }
  return { ctrl, shift, base: rest };
}

/** The fixed flag shortcuts (Ctrl+0 … Ctrl+7). */
export function flagFromToken(token: string): number | null {
  const m = /^Ctrl\+([0-7])$/.exec(token);
  return m ? Number(m[1]) : null;
}

/**
 * Why a token cannot be bound (Korean, short), or null when it can.
 * Tab moves focus, Escape closes, Ctrl+0–7 are the flag shortcuts.
 */
export function reservedTokenReason(token: string): string | null {
  const { base } = splitToken(token);
  if (base === 'Tab') return 'Tab 키는 화면 이동에 쓰여서 지정할 수 없어요.';
  if (base === 'Escape') return 'Esc 키는 닫기에 쓰여서 지정할 수 없어요.';
  if (flagFromToken(token) !== null) return 'Ctrl + 0~7은 깃발 단축키로 고정되어 있어요.';
  return null;
}

/** A well-formed, bindable token. */
export function isValidToken(token: unknown): token is string {
  if (typeof token !== 'string') return false;
  if (token.length === 0 || token.length > 40) return false;
  if (/\s/.test(token)) return false;
  const { base } = splitToken(token);
  if (!base || isModifierKey(base)) return false;
  if (base.startsWith('Ctrl+') || base.startsWith('Shift+')) return false;
  return reservedTokenReason(token) === null;
}

/* --------------------------------------------------------------------------
 * Bindings
 * ------------------------------------------------------------------------ */

export function resetToDefaults(): KeyBindings {
  const out = {} as KeyBindings;
  for (const id of STUDY_ACTION_IDS) out[id] = [...DEFAULT_BINDINGS[id]];
  return out;
}

/**
 * Bindings from host prefs. Each stored action entry that is a string array is used (invalid
 * and duplicate tokens dropped); anything else falls back to that action's defaults. A
 * default key the user already put on another (stored) action stays there.
 */
export function resolveBindings(prefs: Record<string, unknown> | null | undefined): KeyBindings {
  const raw = prefs?.[KEY_BINDINGS_PREF];
  const stored =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;

  const out = {} as KeyBindings;
  const used = new Set<string>();
  const defaulted: StudyActionId[] = [];

  for (const id of STUDY_ACTION_IDS) {
    const entry = stored ? stored[id] : undefined;
    if (Array.isArray(entry) && entry.every((t) => typeof t === 'string')) {
      const list: string[] = [];
      for (const t of entry as string[]) {
        if (!isValidToken(t) || used.has(t)) continue;
        used.add(t);
        list.push(t);
      }
      out[id] = list;
    } else {
      defaulted.push(id);
    }
  }
  for (const id of defaulted) {
    const list: string[] = [];
    for (const t of DEFAULT_BINDINGS[id]) {
      if (used.has(t)) continue;
      used.add(t);
      list.push(t);
    }
    out[id] = list;
  }
  return out;
}

/** token → action. */
export function buildKeyIndex(bindings: KeyBindings): Map<string, StudyActionId> {
  const index = new Map<string, StudyActionId>();
  for (const id of STUDY_ACTION_IDS) {
    for (const t of bindings[id] ?? []) {
      if (!index.has(t)) index.set(t, id);
    }
  }
  return index;
}

/** The action a token is bound to, if any. */
export function ownerOf(bindings: KeyBindings, token: string): StudyActionId | undefined {
  for (const id of STUDY_ACTION_IDS) {
    if ((bindings[id] ?? []).includes(token)) return id;
  }
  return undefined;
}

/**
 * Adds `token` to `actionId`. A token belongs to at most one action: it is removed from its
 * previous owner, reported as `movedFrom`. Invalid tokens leave the bindings unchanged.
 */
export function assignKey(
  bindings: KeyBindings,
  actionId: StudyActionId,
  token: string
): { bindings: KeyBindings; movedFrom?: StudyActionId } {
  if (!isValidToken(token)) return { bindings };
  const prevOwner = ownerOf(bindings, token);
  if (prevOwner === actionId) return { bindings };
  const next = { ...bindings };
  if (prevOwner) next[prevOwner] = next[prevOwner].filter((t) => t !== token);
  next[actionId] = [...(next[actionId] ?? []), token];
  return prevOwner ? { bindings: next, movedFrom: prevOwner } : { bindings: next };
}

export function removeKey(
  bindings: KeyBindings,
  actionId: StudyActionId,
  token: string
): KeyBindings {
  const list = bindings[actionId] ?? [];
  if (!list.includes(token)) return bindings;
  return { ...bindings, [actionId]: list.filter((t) => t !== token) };
}

/** True when the bindings equal the defaults. */
export function isDefaultBindings(bindings: KeyBindings): boolean {
  return STUDY_ACTION_IDS.every((id) => {
    const a = bindings[id] ?? [];
    const b = DEFAULT_BINDINGS[id];
    return a.length === b.length && a.every((t, i) => t === b[i]);
  });
}

/** Number of bound keys. */
export function countBoundKeys(bindings: KeyBindings): number {
  return STUDY_ACTION_IDS.reduce((sum, id) => sum + (bindings[id]?.length ?? 0), 0);
}

/** True when any volume key is bound. */
export function hasVolumeBinding(bindings: KeyBindings): boolean {
  return STUDY_ACTION_IDS.some((id) =>
    (bindings[id] ?? []).some((t) => VOLUME_KEY_TOKENS.includes(t))
  );
}

/* --------------------------------------------------------------------------
 * Labels
 * ------------------------------------------------------------------------ */

const BASE_LABELS: Record<string, string> = {
  Space: '스페이스',
  Enter: '엔터',
  Backspace: '백스페이스',
  Tab: 'Tab',
  Escape: 'Esc',
  Delete: 'Delete',
  Home: 'Home',
  End: 'End',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  DpadLeft: '리모컨 ←',
  DpadRight: '리모컨 →',
  DpadUp: '리모컨 ↑',
  DpadDown: '리모컨 ↓',
  VolumeUp: '볼륨 +',
  VolumeDown: '볼륨 −',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  MediaPlayPause: '재생/일시정지',
  MediaTrackNext: '다음 곡',
  MediaTrackPrevious: '이전 곡',
  MediaStop: '정지',
};

/** Korean display label: `Space` → "스페이스", `Ctrl+Shift+z` → "Ctrl + Shift + Z". */
export function tokenLabel(token: string): string {
  const { ctrl, shift, base } = splitToken(token);
  const baseLabel =
    BASE_LABELS[base] ?? (/^[a-z]$/.test(base) ? base.toUpperCase() : base);
  const parts: string[] = [];
  if (ctrl) parts.push('Ctrl');
  if (shift) parts.push('Shift');
  parts.push(baseLabel);
  return parts.join(' + ');
}

/**
 * `study.volumeKeys`: the volume buttons answer cards. Default on for the e-ink (Comet)
 * build, off elsewhere (same rule as the reviewer).
 */
export function resolveVolumeKeysEnabled(
  prefs: Record<string, unknown>,
  info?: { eink?: boolean } | null
): boolean {
  const raw = prefs['study.volumeKeys'];
  return typeof raw === 'boolean' ? raw : Boolean(info?.eink);
}
