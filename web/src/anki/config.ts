import anki from './generated';
import { AnkiError, decodeJsonBytes, encodeJsonBytes, rpc } from './rpc';

// Discover device-specific keys in one RPC. Only retain the caller's namespace.
export async function configByPrefix(prefix: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const result = await rpc('getAllConfig', anki.generic.Empty, anki.generic.Json, {}, signal);
  const values = decodeJsonBytes<Record<string, unknown>>(result.json);
  return Object.fromEntries(Object.entries(values).filter(([key]) => key.startsWith(prefix)));
}

export async function getConfigJson(key: string, signal?: AbortSignal): Promise<unknown> {
  try {
    const result = await rpc('getConfigJson', anki.generic.String, anki.generic.Json, { val: key }, signal);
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
