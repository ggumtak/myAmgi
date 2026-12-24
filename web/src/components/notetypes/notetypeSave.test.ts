import { afterEach, expect, it, vi } from 'vitest';
import { getNotetype, notetypeLong, updateNotetype } from '../../anki/notetypes';
import { ReadTimeoutError } from '../../anki/readDeadline';
import { isStoring } from '../../pendingOperations';
import { editorBack, readForSave, saveAndReadBack } from './notetypeSave';

vi.mock(import('../../anki/notetypes'), async original => ({
  ...await original(), getNotetype: vi.fn(), updateNotetype: vi.fn(),
}));
afterEach(() => { vi.resetAllMocks(); });

it('keeps an unconfirmed write on screen and restores the discard prompt after rejection', () => {
  const confirm = vi.fn();
  expect(editorBack(true, true, confirm)).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
  expect(editorBack(true, false, confirm)).toBe(true);
  expect(confirm).toHaveBeenCalledOnce();
  // A successful write can still be waiting for the read of its new ordinals.
  expect(editorBack(false, true, confirm)).toBe(false);
  expect(editorBack(false, false, confirm)).toBe(false);
  expect(confirm).toHaveBeenCalledOnce();
});

it('distinguishes an accepted edit from a failed readback and never resubmits a structural edit', async () => {
  const payload = { id: notetypeLong('9007199254740993'), fields: [{ name: 'Synthetic' }] };
  const accepted = vi.fn();
  vi.mocked(updateNotetype).mockResolvedValue({} as never);
  vi.mocked(getNotetype).mockRejectedValueOnce(Error('timeout'));
  const { signal } = new AbortController();
  expect(await saveAndReadBack(payload, accepted, signal)).toBeNull();
  expect(accepted).toHaveBeenCalledOnce();
  expect(getNotetype).toHaveBeenCalledExactlyOnceWith(payload.id, signal);
  expect(updateNotetype).toHaveBeenCalledExactlyOnceWith(payload);
});

it('leaves a rejected edit dirty and never issues a readback on failure', async () => {
  const payload = { id: notetypeLong('9007199254740995') };
  vi.mocked(updateNotetype).mockRejectedValueOnce(Error('invalid edit'));
  const accepted = vi.fn();
  await expect(saveAndReadBack(payload, accepted, new AbortController().signal)).rejects.toThrow('invalid edit');
  expect(accepted).not.toHaveBeenCalled();
  expect(getNotetype).not.toHaveBeenCalled();
});

it('leaving during a write cancels only the follow-up read', async () => {
  const controller = new AbortController();
  const payload = { id: notetypeLong('9007199254740993') };
  vi.mocked(updateNotetype).mockResolvedValue({} as never);
  const accepted = vi.fn();
  const pending = saveAndReadBack(payload, accepted, controller.signal);
  controller.abort();
  expect(await pending).toBeNull();
  expect(updateNotetype).toHaveBeenCalledExactlyOnceWith(payload);
  expect(accepted).toHaveBeenCalledOnce();
  expect(getNotetype).not.toHaveBeenCalled();
});

it('waits for a busy engine before a save, and stops at a real answer', async () => {
  const id = notetypeLong('9007199254740995');
  vi.mocked(getNotetype).mockRejectedValueOnce(new ReadTimeoutError()).mockResolvedValueOnce({ name: 'now' } as never);
  const read = readForSave(id);
  expect(isStoring()).toBe(true);
  expect(await read).toEqual({ name: 'now' });
  vi.mocked(getNotetype).mockRejectedValueOnce(Error('gone'));
  await expect(readForSave(id)).rejects.toThrow('gone');
});
