import * as anki from '../../anki';
import type { HostInfo } from '../../host';

export interface NextDueDeck {
  deckId: number;
  name: string;
  fullName: string;
  dueCount: number;
}

const SOUND_TAG_REGEX = /\[sound:[^\]]*\]/gi;
const ANKI_PLAY_TAG_REGEX = /\[anki:play:([qa]):(\d+)\]/gi;

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Keep inline replay buttons aligned with the same recordings used by autoplay and replay. */
export function studyAudio(side: anki.ExtractAvTagsResponse, recordedAudioOnly: boolean) {
  if (!recordedAudioOnly || !side.avTags.some(tag => tag.tts)) return side;
  const avTags: anki.ExtractAvTagsResponse['avTags'] = [];
  const indices = side.avTags.map(tag => tag.soundOrVideo ? avTags.push(tag) - 1 : -1);
  const text = side.text.replace(ANKI_PLAY_TAG_REGEX, (_, face, index) => {
    const next = indices[Number(index)];
    return next >= 0 ? `[anki:play:${face}:${next}]` : '';
  });
  if (!avTags.length && !text.replace(/<[^>]*>|&nbsp;/gi, '').trim()) {
    const fallback = side.text.replace(ANKI_PLAY_TAG_REGEX, (_, _face, index) =>
      escapeHtml(side.avTags[Number(index)]?.tts?.fieldText ?? ''));
    return { text: fallback, avTags };
  }
  return { text, avTags };
}

/** A rendered card side can hold sound or speech tags that need `extractAvTags`. */
export const HAS_AV_TAG = /\[(?:sound:|anki:tts|anki:play)/i;

/** This reviewer only scans the spare copy for img[src] and MathJax.
 * HTML can turn <image> into <img>. Keep even unclosed math openers.
 * An unknown engine keeps the entire copy, just like the actual answer. */
export function answerPreload(html: string, info?: Pick<HostInfo, 'backendVersion' | 'engineSource'> | null) {
  if (info?.backendVersion !== 'Anki 26.09.4 (anki-backend 0.1.77)' ||
      info.engineSource !== 'https://github.com/ggumtak/myAmgi/releases/tag/engine-v1-428375b53e9f') return html;
  return /<(?:img|image)|\\[[(]/i.test(html) ? html : '';
}

// contentReady follows the reviewer's queued DOM update. Give the browser
// one paint before extra engine work, even when the frame won the race.
export function afterFirstQuestion(start: () => void) {
  let frame: number | undefined;
  let done = false;
  function cancel() {
    done = true;
    if (frame !== undefined) cancelAnimationFrame(frame);
    clearTimeout(fallback);
  }
  function run() {
    if (done) return;
    cancel();
    start();
  }
  // A missing frame message or suspended animation must not starve the queue.
  const fallback = setTimeout(run, 1000);
  function shown() {
    if (done || frame !== undefined) return;
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(run); });
  }
  return { shown, cancel };
}

export function concatTemplateNodes(
  nodes: anki.RenderCardResponse['questionNodes'] | undefined
): string {
  if (!nodes || nodes.length === 0) return '';
  return nodes
    .map((n) => n.text ?? n.replacement?.currentText ?? '')
    .join('');
}

/** Turns the engine's play markers into the tap-to-play buttons the card frame reports. */
export function replacePlayTags(html: string, hidePlayButtons: boolean): string {
  if (!html) return '';
  return html.replace(/\[anki:play:(q|a):(\d+)\]/g, (_full, side: string, idx: string) => {
    if (hidePlayButtons) return '';
    return `<a class="replay-button soundLink tappable" href="#" data-myamgi-sound="${side}:${idx}" aria-label="오디오 재생"><svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="28"/><path d="M26 20 L46 32 L26 44 Z"/></svg></a>`;
  });
}

/** Strips Anki `[sound:...]` and `[anki:play:...]` tags before comparing typed answers. */
export function stripSoundTags(text: string): string {
  if (!text) return '';
  return text.replace(SOUND_TAG_REGEX, '').replace(ANKI_PLAY_TAG_REGEX, '');
}

/** Whether a consecutive pass count hits a celebratory milestone (5, 10, 20, 30, 50, ...). */
export function isComboMilestone(combo: number): boolean {
  if (combo < 5) return false;
  if (combo === 5 || combo === 10 || combo === 20 || combo === 30) return true;
  if (combo >= 50 && combo % 25 === 0) return true;
  return false;
}

/** Parses an Anki interval label (Korean or English) into approximate days. */
export function parseIntervalDays(label: string | undefined): number {
  if (!label) return 0;
  const s = label.trim().toLowerCase();
  const match = s.match(
    /(\d+(?:\.\d+)?)\s*(년|개월|달|주|일|years?|yrs?|y|months?|mos?|mo|weeks?|wks?|w|days?|d)(?![a-z가-힣])/
  );
  if (!match) return 0;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return 0;
  const unit = match[2];
  if (unit === '년' || unit.startsWith('y')) return value * 365;
  if (unit === '개월' || unit === '달' || unit.startsWith('mo')) {
    return value * 30;
  }
  if (unit === '주' || unit.startsWith('w')) return value * 7;
  return value;
}

/** Extracts scheduled review days from an Anki SchedulingState if it is a review state. */
export function extractScheduledDays(
  state: anki.SchedulingState | null | undefined
): number | null {
  if (!state) return null;
  const normalDays = state.normal?.review?.scheduledDays;
  if (typeof normalDays === 'number' && Number.isFinite(normalDays) && normalDays > 0) {
    return normalDays;
  }
  const filteredDays = state.filtered?.rescheduling?.originalState?.review?.scheduledDays;
  if (typeof filteredDays === 'number' && Number.isFinite(filteredDays) && filteredDays > 0) {
    return filteredDays;
  }
  return null;
}

/**
 * True when grading a card GOOD or EASY graduates it across Anki's 21-day mature threshold
 * (previously young/learning/new < 21d, next interval >= 21d).
 */
export function isMatureGraduation(
  states: anki.SchedulingStates | null | undefined,
  rating: anki.Rating,
  intervalLabel?: string
): boolean {
  if (rating !== anki.Rating.GOOD && rating !== anki.Rating.EASY) return false;
  const prevDays = extractScheduledDays(states?.current) ?? 0;
  if (prevDays >= 21) return false;

  const nextState = rating === anki.Rating.EASY ? states?.easy : states?.good;
  const nextDays = extractScheduledDays(nextState) ?? parseIntervalDays(intervalLabel);
  return nextDays >= 21;
}

type DeckNodeLike = {
  deckId?: number | { toNumber?: () => number } | null;
  name?: string | null;
  level?: number | null;
  newCount?: number | null;
  learnCount?: number | null;
  reviewCount?: number | null;
  totalInDeck?: number | null;
  totalIncludingChildren?: number | null;
  children?: DeckNodeLike[] | null;
};

function nodeDueCount(node: DeckNodeLike): number {
  return (node.newCount ?? 0) + (node.learnCount ?? 0) + (node.reviewCount ?? 0);
}

/** Returns total cards (including subdecks) for `deckId`, or null if not found in tree. */
export function findDeckTotalCards(
  root: DeckNodeLike | null | undefined,
  deckId: number
): number | null {
  if (!root) return null;
  const stack: DeckNodeLike[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const id = anki.toNumber(node.deckId);
    if (id === deckId && id > 0) {
      return Math.max(node.totalIncludingChildren ?? 0, node.totalInDeck ?? 0);
    }
    if (node.children) {
      for (const child of node.children) {
        stack.push(child);
      }
    }
  }
  return null;
}

/**
 * Finds the best next deck with remaining due cards from an Anki `deckTree()`,
 * skipping `excludeDeckId` and its parent container decks (preferring leaf/deepest decks with due cards).
 */
export function findNextDueDeck(
  root: DeckNodeLike | null | undefined,
  excludeDeckId: number
): NextDueDeck | null {
  if (!root) return null;

  // Identify ancestors of excludeDeckId so we don't recommend a parent container of the deck just finished.
  const ancestors = new Set<number>();
  const findAncestors = (node: DeckNodeLike, path: number[]): boolean => {
    const id = anki.toNumber(node.deckId);
    if (id === excludeDeckId && id > 0) {
      for (const p of path) ancestors.add(p);
      return true;
    }
    const nextPath = id > 0 ? [...path, id] : path;
    for (const child of node.children ?? []) {
      if (findAncestors(child, nextPath)) return true;
    }
    return false;
  };
  findAncestors(root, []);

  const candidates: Array<NextDueDeck & { hasDueChild: boolean }> = [];
  const walk = (node: DeckNodeLike) => {
    const id = anki.toNumber(node.deckId);
    const due = nodeDueCount(node);
    const children = node.children ?? [];
    const hasDueChild = children.some((c) => nodeDueCount(c) > 0);
    if (id > 0 && id !== excludeDeckId && !ancestors.has(id) && due > 0) {
      const fullName = node.name ?? '';
      const shortName = fullName.split('::').pop() || fullName || '다음 덱';
      candidates.push({
        deckId: id,
        name: shortName,
        fullName,
        dueCount: due,
        hasDueChild,
      });
    }
    for (const child of children) {
      walk(child);
    }
  };
  walk(root);

  if (candidates.length === 0) return null;
  const preferred = candidates.find((c) => !c.hasDueChild) ?? candidates[0];
  return {
    deckId: preferred.deckId,
    name: preferred.name,
    fullName: preferred.fullName,
    dueCount: preferred.dueCount,
  };
}

/** Calm estimated remaining study time (`약 N분`) once rolling pace is available. */
export function formatEstimatedRemainingKo(
  avgMsPerCard: number,
  remainingCount: number
): string | null {
  if (!Number.isFinite(avgMsPerCard) || avgMsPerCard <= 0) return null;
  if (!Number.isFinite(remainingCount) || remainingCount <= 0) return null;
  const totalSecs = Math.round((avgMsPerCard / 1000) * remainingCount);
  if (totalSecs < 90) return '약 1분';
  const mins = Math.round(totalSecs / 60);
  if (mins < 60) return `약 ${mins}분`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `약 ${hours}시간 ${remMins}분` : `약 ${hours}시간`;
}

/** Use completed seconds just like the card timer, even near a minute boundary. */
export function formatAvgSecsKo(avgMs: number): string {
  if (!Number.isFinite(avgMs) || avgMs <= 0) return '0초';
  const secs = Math.floor(avgMs / 1000);
  if (secs < 60) return `${secs}초`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem > 0 ? `${mins}분 ${rem}초` : `${mins}분`;
}

/** Live countdown label for `secsUntilNextLearn`. */
export function formatCountdownKo(secs: number): string {
  const s = Math.max(0, Math.round(secs));
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60);
  const remS = s % 60;
  if (m < 10) return remS > 0 ? `${m}분 ${remS}초` : `${m}분`;
  if (m < 60) return `${m}분`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h}시간 ${remM}분` : `${h}시간`;
}

export function completionTitle(empty: boolean, studied: boolean, waiting: boolean, moreDecks: boolean) {
  if (empty) return '아직 카드가 없어요';
  if (waiting) return '잠깐 쉬어 가요';
  if (!studied) return '지금 복습할 카드가 없어요';
  return moreDecks ? '이 덱 학습 완료!' : '오늘 학습 완료!';
}

/** The engine's own messages are Korean. A lost connection throws the browser's English TypeError. */
export const studyErrorText = (err: unknown, fallback: string) =>
  err instanceof Error && !(err instanceof TypeError) && err.message ? err.message : fallback;
