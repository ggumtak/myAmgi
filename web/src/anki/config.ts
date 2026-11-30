import anki from './generated';
import { decodeJsonBytes, encodeJsonBytes, rpc } from './rpc';

/**
 * A JSON value stored in the collection config under `key`, or `undefined` when the key has
 * never been set. Read through the whole config (a few KB) rather than `getConfigJson`: the
 * backend answers a missing key with an error, and the host logs every failed RPC in the error
 * log the owner copies ("데이터베이스가 일관적이지 않습니다 … No such value"), which a first
 * launch must not leave behind.
 */
export async function getConfigJson<T = unknown>(key: string): Promise<T | undefined> {
  const res = await rpc('getAllConfig', anki.generic.Empty, anki.generic.Json, {});
  const all = decodeJsonBytes<Record<string, unknown> | null>(res.json);
  return all && key in all ? (all[key] as T) : undefined;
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
