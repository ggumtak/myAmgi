import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DeckTreeNode } from '../anki/decks';
import type { HostPrefs } from '../host';
import { useApp } from '../context/AppContext';
import { useToast } from '../ui/Toast';
import { getHomeStreak, setHomeStreak, useHomeStreak } from '../ui/homeStreak';
import { readHomeStats, readHomeTree, shouldRefreshHome, todayStreak, type HomeLoad } from '../components/decks/homeReads';
import { useStudyRollover } from '../components/stats/useStudyRollover';
import { invalidatePlan, planRevision } from '../jlpt/availability';
import { HOME_PREF } from '../jlpt/constants';
import { snapshotExpiry } from '../jlpt/optionalRead';
import type { HomePlan } from '../jlpt/usePlan';
import { homeGeneration, homeScope, homeWrite, MAX_ROWS, readHome, type Answers, type Counts, type HomeScope } from './snapshot';

type Mode = 'initial' | 'user' | 'quiet';
type Display = {
  version: number;
  epoch: number;
  tree: DeckTreeNode;
  currentDeckId?: number | null;
  average?: number | null;
  scope?: HomeScope;
  today?: Answers;
  day?: string;
};
let deckListCache: Display | undefined;

export function afterPaint(start: () => void) {
  let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(start); });
  return () => cancelAnimationFrame(frame);
}

export async function homePlan(tree: DeckTreeNode, prefs: HostPrefs, signal: AbortSignal) {
  if (prefs[HOME_PREF] === false || !tree.children.some(d => d.totalIncludingChildren)) return null;
  const { prepareHomePlan } = await import('../jlpt/usePlan');
  signal.throwIfAborted();
  return prepareHomePlan(signal, prefs);
}

function summaries(tree: DeckTreeNode) {
  const rows: Record<string, Counts> = {};
  let left = MAX_ROWS;
  function visit(node: DeckTreeNode) {
    for (const child of node.children ?? []) {
      if (!left) return;
      rows[String(child.deckId)] = { newCount: child.newCount ?? 0, learnCount: child.learnCount ?? 0,
        reviewCount: child.reviewCount ?? 0 };
      left--;
      visit(child as DeckTreeNode);
    }
  }
  visit(tree);
  return rows;
}

export function useHomeData(collectionVersion: number, prefs: HostPrefs) {
  const { prefsHydrated, patchPrefsFromLatest, retryPrefs } = useApp();
  const { showToast } = useToast();
  const streak = todayStreak(useHomeStreak());
  const [display, setDisplay] = useState(() => {
    const cached = deckListCache;
    return cached?.version === collectionVersion && cached.epoch === homeGeneration() ? cached : undefined;
  });
  const current = display?.version === collectionVersion ? display : undefined;
  const [confirmed, setConfirmed] = useState<number>();
  const [active, setActive] = useState<AbortSignal>();
  const [error, setError] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const verifiedStats = useRef(false);
  const [statsFailed, setStatsFailed] = useState(false);
  const [statsPending, setStatsPending] = useState(false);
  const [prepared, setPrepared] = useState<HomePlan>();
  const [planFailed, setPlanFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [deadline, onDeadline] = useState(Infinity);
  const expire = useMemo(snapshotExpiry, [collectionVersion]);
  const controller = useRef<AbortController | undefined>(undefined);
  const stats = useRef<AbortController | undefined>(undefined);
  const frame = useRef<(() => void) | undefined>(undefined);
  const last = useRef<HomeLoad | undefined>(undefined);
  const toasted = useRef<string | undefined>(undefined);
  const latest = useRef(prefs);
  latest.current = prefs;

  const cancel = useCallback(() => {
    frame.current?.();
    controller.current?.abort();
    stats.current?.abort();
    last.current = undefined;
  }, []);

  const retryStats = useCallback(async () => {
    const owner = controller.current;
    if (!owner || owner.signal.aborted) return;
    stats.current?.abort();
    const request = stats.current = new AbortController();
    verifiedStats.current = false;
    setStatsFailed(false);
    setStatsPending(true);
    // Surface a fallback without changing the optional read's 8 s deadline.
    const timer = setTimeout(() => { if (!request.signal.aborted) setStatsFailed(true); }, 2000);
    try {
      const result = await readHomeStats(request.signal, deckListCache?.average ?? null);
      if (!result || request.signal.aborted || owner !== controller.current) return;
      setStatsPending(false);
      verifiedStats.current = !result.failed;
      setStatsFailed(result.failed);
      if (result.streak !== getHomeStreak()) setHomeStreak(result.streak);
      const entry = deckListCache;
      if (!entry || entry.version !== collectionVersion) return;
      const day = result.streak?.dayKey;
      const today = result.today ?? (entry.day === day ? entry.today : undefined);
      deckListCache = { ...entry, day, today, average: result.average };
      setDisplay(deckListCache);
    } finally {
      clearTimeout(timer);
    }
  }, [collectionVersion]);

  const reload = useCallback((mode: Mode = 'initial') => {
    cancel();
    if (document.hidden) return;
    const started = Date.now();
    last.current = { started };
    const owner = controller.current = new AbortController();
    const { signal } = owner;
    setStatsPending(false);
    setRefreshing(mode === 'user');
    setPrepared(undefined);
    setPlanFailed(false);
    onDeadline(Infinity);
    frame.current = afterPaint(() => {
      if (signal.aborted) return;
      const prior = deckListCache?.version === collectionVersion ? deckListCache : undefined;
      let hint = prior?.currentDeckId;
      let committed = false;
      const selection = (currentDeckId: number | null) => {
        hint = currentDeckId;
        if (!committed) return;
        if (!signal.aborted && deckListCache?.version === collectionVersion) {
          deckListCache = { ...deckListCache, currentDeckId };
          setDisplay(deckListCache);
        }
      };
      void readHomeTree(signal, selection, prior?.currentDeckId).then(tree => {
        if (signal.aborted) return;
        if (mode !== 'initial') invalidatePlan();
        committed = true;
        const previous = todayStreak(getHomeStreak());
        const reuse = previous && previous.dayKey === prior?.day;
        deckListCache = { version: collectionVersion, epoch: homeGeneration(), tree,
          currentDeckId: hint, average: reuse ? prior.average : null,
          day: previous?.dayKey, today: reuse ? prior.today : undefined };
        setDisplay(deckListCache);
        setConfirmed(collectionVersion);
        setActive(signal);
        setError(undefined);
        toasted.current = undefined;
        if (mode !== 'quiet' || !reuse || !verifiedStats.current)
          void retryStats();
      }).catch(err => {
        if (signal.aborted) return;
        owner.abort();
        const message = err instanceof Error ? err.message : '덱 목록을 불러오지 못했습니다.';
        setError(message);
        if (prior && toasted.current !== message) {
          toasted.current = message;
          showToast(`덱 목록을 새로 고치지 못했습니다: ${message}`, 'error');
        }
      }).finally(() => {
        if (controller.current !== owner || !last.current) return;
        last.current = { started, finished: Date.now() };
        setRefreshing(false);
      });
    });
  }, [cancel, collectionVersion, retryStats, showToast]);

  useEffect(() => {
    reload();
    return cancel;
  }, [reload, cancel]);
  const hour = prepared?.timingToday ? new Date(prepared.timingToday.start).getHours() : streak?.rolloverHour;
  const wake = useCallback(() => {
    if (document.hidden) {
      cancel();
      setActive(undefined);
      setPrepared(undefined);
    } else if (shouldRefreshHome(last.current, hour)) reload('quiet');
  }, [cancel, reload, hour]);
  useStudyRollover(hour, wake);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'F5') { e.preventDefault(); reload('user'); }
    };
    window.addEventListener('focus', wake);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('focus', wake);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('keydown', key);
    };
  }, [wake]);
  useEffect(() => active && !active.aborted
    ? expire(deadline + 100, () => reload('quiet'), 250) : undefined, [deadline, expire, active, reload]);

  const tree = current?.tree ?? null;
  const enabled = prefs[HOME_PREF] !== false && prefsHydrated;
  const fresh = active && !active.aborted && current?.epoch === homeGeneration();
  // A local disclosure edit changes the rendered tree, never the plan inputs.
  const [planTree, setPlanTree] = useState<DeckTreeNode>();
  useEffect(() => {
    if (!active || active.aborted || !enabled || !deckListCache) return;
    const root = deckListCache.tree;
    const own = new AbortController();
    const stop = () => own.abort();
    active.addEventListener('abort', stop);
    setPlanFailed(false);
    setPlanTree(root);
    void homePlan(root, latest.current, own.signal).then(plan => {
      if (!plan || own.signal.aborted) return;
      const scope = homeScope(plan.stamp, plan.revision, plan.day, collectionVersion, planRevision);
      if (deckListCache) {
        deckListCache = { ...deckListCache, scope };
        setDisplay(deckListCache);
      }
      setPrepared(plan);
    }).catch(() => { if (!own.signal.aborted) setPlanFailed(true); });
    return () => {
      active.removeEventListener('abort', stop);
      stop();
    };
  }, [active, enabled, collectionVersion, retry]);

  const scheduled = useMemo(() => tree?.children.reduce((n, d) =>
    n + (d.newCount ?? 0) + (d.learnCount ?? 0) + (d.reviewCount ?? 0), 0) ?? 0, [tree]);
  const scope = current?.scope;
  const cached = useMemo(() => scope && current?.epoch === homeGeneration() && readHome(prefs, scope) || undefined,
    [scope, current?.epoch, prefs]);
  const day = prepared?.day ?? streak?.dayKey ?? cached?.studyDay;
  const today = (current?.day === day ? current?.today : undefined) ?? cached?.data.today;
  useEffect(() => {
    if (!active || active.aborted || !tree || !scope || !prepared || !enabled || !fresh ||
        hour === undefined || statsPending || scope.studyDay !== day) return;
    const timer = setTimeout(() => {
      if (active.aborted || current?.epoch !== homeGeneration()) return;
      void patchPrefsFromLatest(homeWrite({ ...scope, schema: 1, generatedAt: Date.now(),
        data: { scheduled, rows: summaries(tree), rolloverHour: hour, ...(today && { today }) } }, active));
    }, 100);
    return () => clearTimeout(timer);
  }, [active, current?.epoch, tree, scope, prepared, enabled, fresh, day, hour, scheduled, statsPending, today, patchPrefsFromLatest]);

  const updateTree = useCallback((change: (tree: DeckTreeNode) => DeckTreeNode) => {
    if (deckListCache?.version !== collectionVersion) return;
    deckListCache = { ...deckListCache, tree: change(deckListCache.tree) };
    setDisplay(deckListCache);
  }, [collectionVersion]);

  return { tree, displayOnly: !!tree && confirmed !== collectionVersion, currentDeckId: current?.currentDeckId, day, streak, today, scheduled,
    pending: !tree && !error, error, reload, cancel, refreshing, statsFailed, statsPending, retryStats,
    avgMsPerCard: current?.average ?? null, updateTree, onDeadline, planTree,
    prepared: fresh && enabled ? prepared : undefined,
    planFailed: fresh && prefs[HOME_PREF] !== false && (prefsHydrated === false || planFailed),
    retryPlan: prefsHydrated === false ? retryPrefs : () => setRetry(n => n + 1) };
}
