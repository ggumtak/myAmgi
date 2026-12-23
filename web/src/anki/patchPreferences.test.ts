import { expect, it, vi } from 'vitest';
import { host } from '../host';
import { patchPreferences } from './patchPreferences';

const engine = vi.hoisted(() => ({ prefs: {} as Record<string, any>, fail: false }));
vi.mock('./tools', () => ({
  getPreferences: async () => structuredClone(engine.prefs),
  setPreferences: async (next: Record<string, any>) => {
    await new Promise(r => setTimeout(r, 5));
    if (engine.fail) throw Error('refused');
    engine.prefs = structuredClone(next);
  },
}));

it('keeps everything stored since the screen was read, and every quick change', async () => {
  engine.prefs = { scheduling: { rollover: 4, learnAheadSecs: 1200 }, reviewing: { showIntervalsOnButtons: true } };
  await patchPreferences('scheduling', { learnAheadSecs: 3600 });
  // A restore replaces the collection.
  engine.prefs = { scheduling: { rollover: 6, learnAheadSecs: 600 }, reviewing: { showIntervalsOnButtons: false }, editing: { pasteStripsFormatting: true } };
  void patchPreferences('reviewing', { showRemainingDueCounts: false });
  await patchPreferences('scheduling', { dayLearnFirst: true });
  expect(engine.prefs).toEqual({
    scheduling: { rollover: 6, learnAheadSecs: 600, dayLearnFirst: true },
    reviewing: { showIntervalsOnButtons: false, showRemainingDueCounts: false },
    editing: { pasteStripsFormatting: true },
  });
});

it('never carries an old value into a collection that is being restored', async () => {
  engine.prefs = { scheduling: { rollover: 4 }, reviewing: {} };
  const before = patchPreferences('reviewing', { showIntervalsOnButtons: true });
  vi.stubGlobal('fetch', async () => {
    expect(engine.prefs.reviewing).toEqual({ showIntervalsOnButtons: true });
    await new Promise(r => setTimeout(r, 5));
    engine.prefs = { scheduling: { rollover: 6 }, reviewing: { showIntervalsOnButtons: false } };
    return new Response('{}');
  });
  const restore = host.backupRestore('a.colpkg');
  const during = patchPreferences('reviewing', { showRemainingDueCounts: false });
  await Promise.all([before, restore, during]);
  expect(engine.prefs).toEqual({ scheduling: { rollover: 6 }, reviewing: { showIntervalsOnButtons: false, showRemainingDueCounts: false } });
});

it('reports a refused change and still takes the next one', async () => {
  engine.prefs = { scheduling: { rollover: 4 } };
  engine.fail = true;
  await expect(patchPreferences('scheduling', { rollover: 5 })).rejects.toThrow('refused');
  engine.fail = false;
  await patchPreferences('scheduling', { learnAheadSecs: 0 });
  expect(engine.prefs).toEqual({ scheduling: { rollover: 4, learnAheadSecs: 0 } });
});
