import assert from 'node:assert/strict';
import root from '../src/anki/generated/anki-json.js';

export const pro = { flavor: 'pro', profileProtocol: 2 };

// Inspect the wire requests, including lazy screens. The plain streak reads a
// bounded window and the JLPT progress tab can read a scoped all-time graph.
export function watchStudyOnly(page) {
  const graph = root.lookupType('anki.stats.GraphsRequest');
  let info = 0, profiles = 0, allTime = 0, gameAssets = 0;
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/api/host/info')) info++;
    if (path.includes('/api/host/profile.')) profiles++;
    if (/\/friends\/|\/(?:ProGame|HatchFriends|StudyBuddy)-|\.glb(?:\.pack)?$/i.test(path)) gameAssets++;
    if (path.endsWith('/_anki/graphs')) {
      const { search, days } = graph.decode(request.postDataBuffer() ?? new Uint8Array());
      if (!search && days === 0) allTime++;
    }
  });
  return phase => {
    assert.ok(info > 0, phase);
    assert.deepEqual({ profiles, allTime, gameAssets }, { profiles: 0, allTime: 0, gameAssets: 0 }, phase);
  };
}
