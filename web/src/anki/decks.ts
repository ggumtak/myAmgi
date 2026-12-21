import anki from './generated';
import { studyRead } from './readScheduler';
import { rpc, toNumber } from './rpc';
import type { AnkiTypes } from './generated';

export type Deck = AnkiTypes.decks.Deck;
export type DeckTreeNode = AnkiTypes.decks.DeckTreeNode;
export type DeckNameId = AnkiTypes.decks.DeckNameId.$Properties;
export type FilteredDeckForUpdate = AnkiTypes.decks.FilteredDeckForUpdate;
export type DeckConfigsForUpdate = AnkiTypes.deck_config.DeckConfigsForUpdate;
export type DeckConfig = AnkiTypes.deck_config.DeckConfig;
export type UpdateDeckConfigsRequest = AnkiTypes.deck_config.UpdateDeckConfigsRequest;
export type CongratsInfoResponse = AnkiTypes.scheduler.CongratsInfoResponse;
export type ComputeFsrsParamsResponse = AnkiTypes.scheduler.ComputeFsrsParamsResponse;

export const SetDeckCollapsedScope = anki.decks.SetDeckCollapsedRequest.Scope;
export const UpdateDeckConfigsMode = anki.deck_config.UpdateDeckConfigsMode;
export const FilteredSearchOrder = anki.decks.Deck.Filtered.SearchTerm.Order;

export async function deckTree(nowSecs = Math.floor(Date.now() / 1000), signal?: AbortSignal): Promise<DeckTreeNode> {
  return rpc('deckTree', anki.decks.DeckTreeRequest, anki.decks.DeckTreeNode, {
    now: nowSecs,
  }, signal);
}

export async function getDeckNames(
  skipEmptyDefault = false,
  includeFiltered = true,
  signal?: AbortSignal
): Promise<DeckNameId[]> {
  const res = await rpc(
    'getDeckNames',
    anki.decks.GetDeckNamesRequest,
    anki.decks.DeckNames,
    { skipEmptyDefault, includeFiltered }, signal
  );
  return res.entries ?? [];
}

export async function getDeck(did: number, signal?: AbortSignal): Promise<Deck> {
  return rpc('getDeck', anki.decks.DeckId, anki.decks.Deck, { did }, signal);
}

export async function newDeck(): Promise<Deck> {
  return rpc('newDeck', anki.generic.Empty, anki.decks.Deck, {});
}

export async function addDeck(
  deck: AnkiTypes.decks.Deck.$Properties
): Promise<AnkiTypes.collection.OpChangesWithId> {
  return rpc('addDeck', anki.decks.Deck, anki.collection.OpChangesWithId, deck);
}

export async function createSimpleDeck(name: string, configId = 1): Promise<number> {
  const res = await addDeck({
    name: name.trim(),
    common: {},
    normal: { configId },
  });
  return toNumber(res.id);
}

export async function updateDeck(
  deck: AnkiTypes.decks.Deck.$Properties
): Promise<AnkiTypes.collection.OpChanges> {
  return rpc('updateDeck', anki.decks.Deck, anki.collection.OpChanges, deck);
}

export async function renameDeck(
  deckId: number,
  newName: string
): Promise<AnkiTypes.collection.OpChanges> {
  return rpc('renameDeck', anki.decks.RenameDeckRequest, anki.collection.OpChanges, {
    deckId,
    newName: newName.trim(),
  });
}

export async function removeDecks(
  dids: number[]
): Promise<AnkiTypes.collection.OpChangesWithCount> {
  return rpc('removeDecks', anki.decks.DeckIds, anki.collection.OpChangesWithCount, {
    dids,
  });
}

export async function reparentDecks(
  deckIds: number[],
  newParent: number
): Promise<AnkiTypes.collection.OpChangesWithCount> {
  return rpc(
    'reparentDecks',
    anki.decks.ReparentDecksRequest,
    anki.collection.OpChangesWithCount,
    { deckIds, newParent }
  );
}

export async function setDeckCollapsed(
  deckId: number,
  collapsed: boolean,
  scope: AnkiTypes.decks.SetDeckCollapsedRequest.Scope = anki.decks.SetDeckCollapsedRequest.Scope
    .REVIEWER
): Promise<AnkiTypes.collection.OpChanges> {
  return rpc(
    'setDeckCollapsed',
    anki.decks.SetDeckCollapsedRequest,
    anki.collection.OpChanges,
    { deckId, collapsed, scope }
  );
}

export async function getCurrentDeck(signal?: AbortSignal): Promise<Deck> {
  return rpc('getCurrentDeck', anki.generic.Empty, anki.decks.Deck, {}, signal);
}

/**
 * Id of the session deck that `customStudy` just built: the backend selects the new
 * filtered deck as the current deck. Returns null when the current deck is not filtered
 * (e.g. the request only raised today's limits).
 */
export async function customStudySessionDeckId(): Promise<number | null> {
  try {
    const cur = await getCurrentDeck();
    if (cur.filtered) return toNumber(cur.id);
  } catch {
    // Treat as unknown
  }
  return null;
}

/**
 * Ids (of `deckIds`) whose own or subdecks' cards were answered today, from the per-deck
 * "studied today" counters the scheduler keeps (`Deck.common`). Answering updates the
 * home deck and its parents. The backend exposes no day index, so "today" is the latest
 * `lastDayStudied` among decks with studied counts; call only when something was answered
 * today (e.g. `graphs().today.answerCount > 0`), otherwise that is an earlier day.
 */
export async function decksStudiedToday(deckIds: number[]): Promise<Set<number>> {
  const decks = await Promise.all(deckIds.map((id) => getDeck(id).catch(() => null)));
  let today = -1;
  const studied: Array<{ id: number; day: number }> = [];
  decks.forEach((deck, i) => {
    const c = deck?.common;
    if (!c) return;
    const count = (c.newStudied ?? 0) + (c.reviewStudied ?? 0) + (c.learningStudied ?? 0);
    if (count <= 0) return;
    const day = c.lastDayStudied ?? 0;
    studied.push({ id: deckIds[i], day });
    if (day > today) today = day;
  });
  return new Set(studied.filter((s) => s.day === today).map((s) => s.id));
}

const MAX_TRACKED_SELECT_DECK_STEPS = 32;
const selectDeckSteps = new Set<number>();
let selectDeckUndoLabel: string | null = null;
const KNOWN_SELECT_DECK_LABELS = new Set(['덱 선택', 'Select Deck']);

function recordSelectDeckStep(step: number | null | undefined, label: string | null | undefined): void {
  if (typeof step === 'number' && step > 0) {
    selectDeckSteps.add(step);
    if (selectDeckSteps.size > MAX_TRACKED_SELECT_DECK_STEPS) {
      const oldest = selectDeckSteps.values().next().value;
      if (oldest !== undefined) selectDeckSteps.delete(oldest);
    }
  }
  if (label) {
    selectDeckUndoLabel = label;
  }
}

/**
 * Whether `status` points at a `setCurrentDeck` ("덱 선택" / "Select Deck") entry.
 * Undoing deck selection inside the reviewer immediately causes `getStudyDeck(deckId)`
 * to re-select the same deck, producing a confusing no-op undo loop.
 */
export function isSelectDeckUndoStatus(
  status: { undo?: string | null; lastStep?: number | null } | null | undefined
): boolean {
  const label = status?.undo?.trim();
  if (!label) return false;
  if (typeof status?.lastStep === 'number' && selectDeckSteps.has(status.lastStep)) {
    return true;
  }
  if (selectDeckUndoLabel && label === selectDeckUndoLabel) {
    return true;
  }
  return KNOWN_SELECT_DECK_LABELS.has(label);
}

export async function setCurrentDeck(did: number): Promise<AnkiTypes.collection.OpChanges> {
  return rpc('setCurrentDeck', anki.decks.DeckId, anki.collection.OpChanges, { did });
}

// Re-selecting even the same deck advances Anki's history counter and discards redo.
export async function getStudyDeck(deckId: number): Promise<Deck> {
  const current = await studyRead('getCurrentDeck', getCurrentDeck);
  if (toNumber(current.id) === deckId) return current;
  await setCurrentDeck(deckId);
  const [deck, status] = await Promise.all([
    studyRead('getDeck', () => getDeck(deckId)),
    studyRead('getUndoStatus', () => rpc('getUndoStatus', anki.generic.Empty, anki.collection.UndoStatus, {})).catch(() => null),
  ]);
  if (status?.undo) {
    recordSelectDeckStep(status.lastStep, status.undo);
  }
  return deck;
}

export async function congratsInfo(signal?: AbortSignal): Promise<CongratsInfoResponse> {
  return rpc(
    'congratsInfo',
    anki.generic.Empty,
    anki.scheduler.CongratsInfoResponse,
    {},
    signal
  );
}

/** Anki can return 86400 (one day) even when there is no pending learning card. */
export function nextLearnSeconds(
  info: Pick<CongratsInfoResponse, 'learnRemaining' | 'secsUntilNextLearn'> | null
): number {
  if (!info || info.learnRemaining <= 0) return 0;
  const seconds = info.secsUntilNextLearn;
  return seconds > 0 && seconds < 86400 ? seconds : 0;
}

export async function studiedToday(): Promise<string> {
  const res = await rpc('studiedToday', anki.generic.Empty, anki.generic.String, {});
  return res.val ?? '';
}

export async function getDeckConfigsForUpdate(did: number): Promise<DeckConfigsForUpdate> {
  return rpc(
    'getDeckConfigsForUpdate',
    anki.decks.DeckId,
    anki.deck_config.DeckConfigsForUpdate,
    { did }
  );
}

export async function updateDeckConfigs(
  req: AnkiTypes.deck_config.UpdateDeckConfigsRequest.$Properties
): Promise<AnkiTypes.collection.OpChanges> {
  return rpc(
    'updateDeckConfigs',
    anki.deck_config.UpdateDeckConfigsRequest,
    anki.collection.OpChanges,
    req
  );
}

export async function getOrCreateFilteredDeck(did: number): Promise<FilteredDeckForUpdate> {
  return rpc(
    'getOrCreateFilteredDeck',
    anki.decks.DeckId,
    anki.decks.FilteredDeckForUpdate,
    { did }
  );
}

export async function addOrUpdateFilteredDeck(
  deck: AnkiTypes.decks.FilteredDeckForUpdate.$Properties
): Promise<AnkiTypes.collection.OpChangesWithId> {
  return rpc(
    'addOrUpdateFilteredDeck',
    anki.decks.FilteredDeckForUpdate,
    anki.collection.OpChangesWithId,
    deck
  );
}

export async function emptyFilteredDeck(did: number): Promise<AnkiTypes.collection.OpChanges> {
  return rpc('emptyFilteredDeck', anki.decks.DeckId, anki.collection.OpChanges, { did });
}

export async function rebuildFilteredDeck(
  did: number
): Promise<AnkiTypes.collection.OpChangesWithCount> {
  return rpc(
    'rebuildFilteredDeck',
    anki.decks.DeckId,
    anki.collection.OpChangesWithCount,
    { did }
  );
}

export async function computeFsrsWeights(
  params: AnkiTypes.scheduler.ComputeFsrsParamsRequest.$Properties
): Promise<ComputeFsrsParamsResponse> {
  return rpc(
    'computeFsrsParams',
    anki.scheduler.ComputeFsrsParamsRequest,
    anki.scheduler.ComputeFsrsParamsResponse,
    params
  );
}

export const computeFsrsParams = computeFsrsWeights;

export async function computeOptimalRetention(
  params: AnkiTypes.scheduler.SimulateFsrsReviewRequest.$Properties
): Promise<number> {
  const res = await rpc(
    'computeOptimalRetention',
    anki.scheduler.SimulateFsrsReviewRequest,
    anki.scheduler.ComputeOptimalRetentionResponse,
    params
  );
  return res.optimalRetention ?? 0.9;
}
