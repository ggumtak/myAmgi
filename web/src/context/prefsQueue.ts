import { host, type HostPrefs } from '../host';

// Old profile values travel with offline transfers. Never send them back in a settings patch.
const reserved = (key: string) => /^(?:room|friends)\.|^study\.(?:soundEffects|haptics)$/.test(key);

// prefs.get and prefs.set both return the whole file. Keep the native values
// out of React state and derived patches without reading or mutating them.
function screenPrefs(prefs: HostPrefs): HostPrefs {
  const keys = Object.keys(prefs);
  if (!keys.some(reserved)) return prefs;
  return Object.fromEntries(keys.filter(key => !reserved(key)).map(key => [key, prefs[key]]));
}

const snapshot = (value: unknown): value is HostPrefs =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function apply(prefs: HostPrefs, patches: HostPrefs[]) {
  if (!patches.length) return prefs;
  const next = { ...prefs };
  for (const patch of patches) {
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete next[key];
      else next[key] = value;
    }
  }
  return next;
}

// Only confirmed values may feed a read-modify-write. The UI also sees
// queued user edits, including deletions, until their own response arrives.
export function createPrefsQueue(publish: (prefs: HostPrefs, ready?: boolean) => void,
  report: (error: unknown) => void) {
  let confirmed: HostPrefs | undefined;
  let ready: boolean | undefined;
  let revision = 0;
  let retrying: Promise<void> | undefined;
  let tail = Promise.resolve();
  const pending: HostPrefs[] = [];
  const show = () => publish(apply(confirmed ?? {}, pending), ready);

  function accept(prefs: HostPrefs) {
    revision++;
    confirmed = screenPrefs(prefs);
    ready = true;
    show();
  }

  function hydrate(prefs: HostPrefs | null) {
    if (confirmed) return; // A successful write already returned a newer snapshot.
    if (snapshot(prefs)) accept(prefs);
    else {
      ready = false;
      show();
    }
  }

  function retryPrefs() {
    if (ready !== false) return Promise.resolve();
    return retrying ??= host.prefsGet().catch(() => null).then(hydrate)
      .finally(() => { retrying = undefined; });
  }

  function enqueue(work: () => Promise<boolean>) {
    const run = tail.then(work);
    tail = run.then(() => undefined, () => undefined);
    return run;
  }

  async function setPrefs(patch: HostPrefs) {
    if (Object.keys(patch).some(reserved)) return false;
    pending.push(patch);
    show();
    return enqueue(async () => {
      let updated: HostPrefs;
      try {
        updated = await host.prefsSet(patch);
        if (!snapshot(updated)) throw new Error();
      } finally {
        pending.shift();
      }
      accept(updated);
      return true;
    }).catch(async error => {
      report(error);
      // Recovery must neither block later writes nor undo one that completed
      // while prefs.get was in flight. A later user write returns all prefs.
      const before = revision;
      const fresh = pending.length ? null : await host.prefsGet().catch(() => null);
      if (before !== revision) return false;
      if (snapshot(fresh)) accept(fresh);
      else {
        if (!pending.length) ready ??= false;
        show();
      }
      return false;
    });
  }

  function patchPrefsFromLatest(make: (prefs: HostPrefs) => HostPrefs) {
    return enqueue(async () => {
      if (!confirmed) return false;
      const patch = make(confirmed);
      const keys = Object.keys(patch);
      if (!keys.length) return true;
      if (keys.some(reserved)) return false;
      // prefs.set also returns updates made by the host since our last read.
      const updated = await host.prefsSet(patch);
      if (!snapshot(updated)) return false;
      accept(updated);
      return true;
    }).catch(() => false);
  }

  return { hydrate, retryPrefs, setPrefs, patchPrefsFromLatest };
}
