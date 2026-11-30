import anki from './generated';
import { AnkiError, decodeJsonBytes, encodeJsonBytes, rpc } from './rpc';

/**
 * A JSON value stored in the collection config under `key`, or `undefined` when the key has
 * never been set. The backend answers a missing key with an error whose text names it ("No
 * such value"); any other failure is rethrown so a caller never mistakes "could not read" for
 * "nothing there".
 */
export async function getConfigJson<T = unknown>(key: string): Promise<T | undefined> {
  try {
    const res = await rpc('getConfigJson', anki.generic.String, anki.generic.Json, { val: key });
    return decodeJsonBytes<T>(res.json);
  } catch (err) {
    if (err instanceof AnkiError && /no such value/i.test(err.message)) return undefined;
    throw err;
  }
}

/**
 * Stores a JSON value in the collection config, so it travels with the AnkiWeb sync.
 * Not undoable, and measured on the 26.09 backend: the review undo history survives the
 * write, but a pending redo is dropped. `setConfigJsonNoUndo` is not used because it clears
 * the whole undo history.
 */
export async function setConfigJson(key: string, value: unknown): Promise<void> {
  await rpc('setConfigJson', anki.config.SetConfigJsonRequest, anki.collection.OpChanges, {
    key,
    valueJson: encodeJsonBytes(value),
    undoable: false,
  });
}
