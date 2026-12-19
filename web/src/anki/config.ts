import anki from './generated';
import { AnkiError, decodeJsonBytes, encodeJsonBytes, rpc } from './rpc';

export async function getConfigJson(key: string): Promise<unknown> {
  try {
    const result = await rpc('getConfigJson', anki.generic.String, anki.generic.Json, { val: key });
    return decodeJsonBytes(result.json);
  } catch (error) {
    // Anki reports an unset key as an error with a localized prefix.
    if (error instanceof AnkiError && error.message.endsWith(`No such value: '${key}'`)) return null;
    throw error;
  }
}

export async function setConfigJson(key: string, value: unknown): Promise<void> {
  await rpc('setConfigJson', anki.config.SetConfigJsonRequest, anki.collection.OpChanges, {
    key, valueJson: encodeJsonBytes(value), undoable: false,
  });
}
