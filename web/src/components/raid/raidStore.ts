import { useEffect, useState, useSyncExternalStore } from 'react';
import * as anki from '../../anki';
import { host, type HostInfo, type HostPrefs } from '../../host';
import { initialRaidState, type RaidState } from './raidRules';
import { mergeRaidStates, normalizeRaidState } from './raidState';

/**
 * Where the one raid record lives (spec §3, §7):
 * - the collection config key `myamgi.raid`, which rides the ordinary AnkiWeb sync to the
 *   owner's other devices;
 * - the host pref `raid.state`, this device's own copy, which survives a sync that brought
 *   another device's older record (the collection config is synced whole, last writer wins).
 * On load and after every collection change (a finished sync bumps it) the two are merged and
 * written back where they differ. Answering never waits on any of it.
 */

export const RAID_CONFIG_KEY = 'myamgi.raid';
export const RAID_STATE_PREF = 'raid.state';
export const RAID_ENABLED_PREF = 'raid.enabled';
export const RAID_SOUND_PREF = 'raid.sound';
export const RAID_MOTION_PREF = 'raid.motion';
/** The last job tier announced on `#/raid`. */
export const RAID_JOB_SEEN_PREF = 'raid.jobSeen';

/** While studying, at most one collection write per this long (spec §3). */
const STUDY_CONFIG_INTERVAL_MS = 20_000;
const IDLE_CONFIG_DELAY_MS = 800;
const PREFS_DELAY_MS = 1500;
const RETRY_MS = 20_000;

export interface RaidSnapshot {
  state: RaidState;
  /** Read from storage at least once; before that, nothing is shown or written. */
  ready: boolean;
}

let snap: RaidSnapshot = { state: initialRaidState(), ready: false };
const listeners = new Set<() => void>();

/** JSON of the collection value as last read or written here; undefined until first read. */
let configSeen: string | undefined;
let configDirty = false;
let prefsDirty = false;
let lastConfigWriteAt = 0;
let configTimer: number | undefined;
let prefsTimer: number | undefined;
let studying = 0;
let held = false;
// Reads and writes run one after another, so a merge never sees a write half done.
let chain: Promise<void> = Promise.resolve();

const serial = (task: () => Promise<void>) => {
  const run = chain.then(task, task);
  chain = run.catch(() => undefined);
  return run;
};

function publish(state: RaidState) {
  snap = { state, ready: true };
  for (const fn of Array.from(listeners)) fn();
}

export function getRaidSnapshot(): RaidSnapshot {
  return snap;
}

export function subscribeRaid(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useRaidSnapshot(): RaidSnapshot {
  return useSyncExternalStore(subscribeRaid, getRaidSnapshot);
}

/**
 * Reads both copies and merges. Once loaded, the in-memory record is this device's truth: the
 * pref copy is only read at the first load, and an unchanged collection value (the one written
 * here) is not merged again, so an undo that lowered a counter stays lowered.
 */
export function refreshRaidStorage(): Promise<void> {
  return serial(async () => {
    const [prefs, col] = await Promise.all([
      snap.ready ? Promise.resolve<HostPrefs | null>(null) : host.prefsGet().catch(() => null),
      anki.getConfigJson(RAID_CONFIG_KEY).then(
        (value) => ({ ok: true as const, value }),
        () => ({ ok: false as const })
      ),
    ]);
    // Without this device's copy, starting from zero could later overwrite it: wait instead.
    if (!snap.ready && !prefs) throw new Error('raid: host prefs unavailable');
    let state = snap.state;
    let mirrorJson = JSON.stringify(state);
    if (!snap.ready) {
      const mirror = prefs ? normalizeRaidState(prefs[RAID_STATE_PREF]) : null;
      state = mirror ?? initialRaidState();
      mirrorJson = mirror ? JSON.stringify(prefs?.[RAID_STATE_PREF]) : '';
    }
    if (col.ok) {
      const colJson = JSON.stringify(col.value ?? null);
      const fromCol = normalizeRaidState(col.value);
      if (fromCol && colJson !== configSeen) state = mergeRaidStates(state, fromCol);
      configSeen = colJson;
      if (JSON.stringify(state) !== colJson) configDirty = true;
    }
    if (JSON.stringify(state) !== mirrorJson) prefsDirty = true;
    if (!snap.ready || prefsDirty) publish(state);
    schedule();
  });
}

/** A new record from an answer, an undo, the forge or the skill screen. */
export function commitRaid(state: RaidState): void {
  if (!snap.ready) return;
  publish(state);
  configDirty = true;
  prefsDirty = true;
  schedule();
}

function schedule() {
  if (prefsDirty && prefsTimer === undefined) {
    prefsTimer = window.setTimeout(() => {
      prefsTimer = undefined;
      void writePrefs();
    }, PREFS_DELAY_MS);
  }
  if (configDirty && !held && configTimer === undefined) {
    const delay =
      studying > 0
        ? Math.max(IDLE_CONFIG_DELAY_MS, lastConfigWriteAt + STUDY_CONFIG_INTERVAL_MS - Date.now())
        : IDLE_CONFIG_DELAY_MS;
    configTimer = window.setTimeout(() => {
      configTimer = undefined;
      void writeConfig();
    }, delay);
  }
}

function writePrefs(): Promise<void> {
  return serial(async () => {
    if (!prefsDirty) return;
    prefsDirty = false;
    try {
      await host.prefsSet({ [RAID_STATE_PREF]: snap.state });
    } catch {
      prefsDirty = true;
      prefsTimer ??= window.setTimeout(() => {
        prefsTimer = undefined;
        void writePrefs();
      }, RETRY_MS);
    }
  });
}

function writeConfig(): Promise<void> {
  return serial(async () => {
    if (!configDirty || held || configSeen === undefined) return;
    const state = snap.state;
    const json = JSON.stringify(state);
    lastConfigWriteAt = Date.now();
    try {
      await anki.setConfigJson(RAID_CONFIG_KEY, state);
      configSeen = json;
      configDirty = JSON.stringify(snap.state) !== json;
    } catch {
      // Busy (a sync is running) or closed: the pref copy keeps the progress; try again later.
    }
    if (configDirty) schedule();
  });
}

/** Writes what is pending now: on leaving the reviewer and when the app is hidden. */
export function flushRaid(): Promise<void> {
  if (prefsTimer !== undefined) window.clearTimeout(prefsTimer);
  if (configTimer !== undefined) window.clearTimeout(configTimer);
  prefsTimer = configTimer = undefined;
  return Promise.all([writePrefs(), writeConfig()]).then(() => undefined);
}

/** The reviewer is open: collection writes slow to one per 20 s. */
export function setRaidStudying(on: boolean): void {
  studying = Math.max(0, studying + (on ? 1 : -1));
}

/**
 * Holds collection writes back. A config write drops Anki's pending redo (measured on the
 * 26.09 backend), so the reviewer holds them while its redo is available.
 */
export function setRaidHold(on: boolean): void {
  held = on;
  if (!on) schedule();
}

/** The `#/raid` section to open at next (a session-end link names one); read once. */
let pendingSection: string | null = null;
export const requestRaidSection = (id: string) => {
  pendingSection = id;
};
export const takeRaidSection = (): string | null => {
  const id = pendingSection;
  pendingSection = null;
  return id;
};

// --- Switches -------------------------------------------------------------------------------

export interface RaidSettings {
  enabled: boolean;
  sound: boolean;
  motion: boolean;
}

/**
 * The master switch: on for the phone/tablet build, off on e-ink and the Comet build. Off until
 * the host info has arrived (the prefs come with it): before that the switch is unknown, and
 * reading it as on wrote a raid record into a collection whose owner had turned the raid off.
 */
export function raidEnabled(prefs: HostPrefs, info: HostInfo | null): boolean {
  if (!info) return false;
  const v = prefs[RAID_ENABLED_PREF];
  return typeof v === 'boolean' ? v : !(info?.eink || info?.flavor === 'comet');
}

/**
 * The switches as Settings shows them. Sound: on, except on e-ink and under reduced motion, where
 * it is off unless turned on. Motion: on; the screens still never animate on e-ink or under
 * reduced motion.
 */
export function raidSettings(
  prefs: HostPrefs,
  info: HostInfo | null,
  eink: boolean,
  reducedMotion: boolean
): RaidSettings {
  const bool = (key: string) => (typeof prefs[key] === 'boolean' ? (prefs[key] as boolean) : undefined);
  return {
    enabled: raidEnabled(prefs, info),
    sound: bool(RAID_SOUND_PREF) ?? !(eink || reducedMotion),
    motion: bool(RAID_MOTION_PREF) ?? true,
  };
}

export function useReducedMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(query);
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

/**
 * Mounted once at the app root: loads and merges the record while the raid is on, again after
 * every collection change (a finished sync), and writes what is pending when the app is hidden.
 * With the raid off nothing is read or written.
 */
export function useRaidStorage(enabled: boolean, collectionVersion: number): void {
  useEffect(() => {
    if (!enabled) return;
    let retry: number | undefined;
    const load = () => {
      refreshRaidStorage().catch(() => {
        // First load without the host: try again shortly; later failures wait for the next change.
        if (!getRaidSnapshot().ready) retry = window.setTimeout(load, 5000);
      });
    };
    load();
    return () => window.clearTimeout(retry);
  }, [enabled, collectionVersion]);

  useEffect(() => {
    if (!enabled) return;
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flushRaid();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [enabled]);
}
