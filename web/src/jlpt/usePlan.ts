import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { deckTree, type DeckTreeNode } from '../anki/decks';
import { useApp } from '../context/AppContext';
import { waitingSave } from '../context/waitingSaves';
import { host, type HostPrefs } from '../host';
import { heldBase } from './homePrefs';
import { invalidatePlan, planRevision } from './availability';
import { loadSnapshot, planQueries, readReviews, type PlanClock } from './data';
import { singleRead, type Priority } from '../anki/readScheduler';
import { timing } from './reviewQueue';
import { studyDayKey } from '../components/decks/deckListLogic';
import { rows } from '../anki/noteFields';
import { dailyKanji } from './dailyExtras';
import { words, grammar, questions as questionType } from './scope';
import { levelSql } from './counts';
import { readiness, skillMinutes } from './companion';
import { records, repair, saveRecord, type Store } from './companionStorage';
import { loadKanji } from './kanjiData';
import { DeadlineError, duringRefresh, optionalDeadline, optionalRead, returnRefresh, RETURN_REFRESH_GAP_MS, snapshotExpiry } from './optionalRead';
import { useOptional } from './useOptional';
import { copy } from '../copy/remaining';
import { planJournals } from './planJournals';
import { checklist, timeline, optionalKinds, reviewLabels, type ReviewKind, type Today } from './plan';
import { questionSlot } from './questions/logic';
import { allAttempts, journalKey, repairLog } from './questions/storage';
import { bookMinutes, readDaily, readGoal, goalClock } from './settings';

async function identity(day: string | undefined, signal: AbortSignal, prefs?: HostPrefs, priority: Priority = 'background') {
  const hurried = priority === 'study' && !day ? singleRead('schedTimingToday', priority, signal, timing) : undefined;
  hurried?.catch(() => {});
  const [goal, [source]] = await Promise.all([
    singleRead('getConfigJson', priority, signal, readGoal),
    singleRead('runDbCommand', priority, signal, s => rows<[string, string]>(
    `select cast(crt as text),mod||'/'||usn from col where exists(
      select 1 from notetypes nt join notes n on n.mid=nt.id join cards c on c.nid=n.id join decks d on d.id=c.did
      where nt.name in (?,?,?) and ((${levelSql})!='' or (nt.name=? and field_at_index(n.flds,
        (select ord from fields where ntid=n.mid and name='JLPT')) glob 'N[1-5]')))`,
    [words,grammar,questionType,questionType],s))]);
  if (!source) return null;
  // Absent material needs no day RPC. On Home get the scheduler boundary
  // here and carry it through to loadSnapshot, independently of graphs.
  const timingToday = day ? undefined : await (hurried ?? singleRead('schedTimingToday', priority, signal, timing));
  if (timingToday) {
    const start = new Date(timingToday.start);
    day = studyDayKey(start, start.getHours());
  }
  signal.throwIfAborted();
  if (!day) throw Error('Missing study day');
  const clock = goalClock(source[0], goal, prefs);
  const dated = { ...goal, savedAt: clock.at };
  return { stamp: source[0], revision: source[1], timingToday, day, goal: dated, clock: clock.writer,
    id: [source[0], day, dated.savedAt, goal.level, goal.examDate, source[1]].join('/') };
}

export type HomePlan = NonNullable<Awaited<ReturnType<typeof identity>>>;
export function prepareHomePlan(signal: AbortSignal, prefs: HostPrefs) {
  return optionalDeadline(s => identity(undefined, s, prefs), signal);
}

type ClockWriter = ReturnType<typeof goalClock>['writer'];

async function load(version: number, day: string, tree: DeckTreeNode | undefined,
  source: NonNullable<Awaited<ReturnType<typeof identity>>>, first: boolean, today: boolean, signal: AbortSignal, priority?: Priority) {
  const quota = (root: DeckTreeNode, clock: PlanClock) => optionalRead(s => dailyKanji(root, day, clock, source.goal.level, s));
  const scope = planKey(version, day) + '/' + source.id;
  const snapshot = loadSnapshot(tree, signal, source.goal, source.timingToday, scope, first, scope, priority);
  // The start waits for the kanji too, not for the page to be drawn and idle first.
  const early = today && tree && source.timingToday ? quota(tree, source.timingToday) : undefined;
  if (early) {
    signal.addEventListener('abort', early.cancel, { once: true });
    void early.load();
  }
  const base = await snapshot;
  const detailed = (s: AbortSignal) => loadKanji(version, base.goal.level, day, base.root, base.clock, s);
  // loadSnapshot already submitted both review reads. Publish even a failed
  // result immediately and only dispatch another pair on explicit retry.
  const reviews = optionalRead(s => readReviews(base.goal.level, base.root, base.clock, s, undefined, planQueries(), first), base.reviews ?? null);
  const daily = early ?? quota(base.root, base.clock);
  if (today) void daily.load();
  return { ...base, reviews, kanji: optionalRead(detailed), dailyKanji: daily,
    journals: planJournals(source.stamp, base.goal.level) };
}

type Result = Awaited<ReturnType<typeof load>>;
type State<T = Result> = { key: string; id?: string; data?: T | null; error?: string; at?: number; clock?: ClockWriter };
let cache: State | undefined;
const planKey = (version: number, day: string) => [version, planRevision, day].join('/');
type HomeRead = { key: string; tree: DeckTreeNode; source: HomePlan; first: boolean; taken: boolean };

type Ahead = { version: number; revision: number; controller: AbortController; timer: ReturnType<typeof setTimeout>;
  source: ReturnType<typeof identity>; data: Promise<Result | null> };
let ahead: Ahead | undefined;
// Only for a read no page ever takes over.
const AHEAD_MS = 10_000;

function dropAhead() {
  clearTimeout(ahead?.timer);
  ahead?.controller.abort();
  ahead = undefined;
}

/**
 * The start button on Home reads the plan while the screens change, and the page takes that read over.
 * The owner is waiting for it, so its reads leave together and not one after another.
 */
export function readAhead(version: number, prefs: HostPrefs, first: boolean, home?: HomeRead) {
  dropAhead();
  const clock = home?.source.timingToday;
  const now = Date.now();
  if (home && clock && home.first === first && home.key === planKey(version, home.source.day)
      && now >= clock.start && now < clock.cutoff * 1000) {
    if (cache?.key === home.key && cache.data) {
      if (cache.id === home.source.id) {
        cache.data.dailyKanji.handOff();
        return;
      }
      cache = undefined;
    }
    // Home owns the current tree and identity. Subscribe to its exact queries
    // now, with a separate deadline and cancellation for the destination.
    home.taken = true;
    const controller = new AbortController();
    const data = optionalDeadline(s => load(version, home.source.day, home.tree, home.source, first, true, s, 'study'), controller.signal);
    data.catch(() => {});
    ahead = { version, revision: planRevision, controller, source: Promise.resolve(home.source), data, timer: setTimeout(dropAhead, AHEAD_MS) };
    return;
  }
  if (cache?.data && cache.key.startsWith([version, planRevision, ''].join('/'))) return;
  const controller = new AbortController();
  const source = optionalDeadline(s => identity(undefined, s, prefs, 'study'), controller.signal);
  const tree = singleRead('deckTree', 'study', controller.signal, s => deckTree(undefined, s));
  // The plan gets its own time, not what a busy engine left of the first reads'.
  const data = source.then(found => found && optionalDeadline(async s => {
    const root = await tree;
    s.throwIfAborted();
    return load(version, found.day, root, found, first, true, s, 'study');
  }, controller.signal));
  // Whoever takes it over handles the failure.
  for (const read of [source, tree, data]) read.catch(() => {});
  ahead = { version, revision: planRevision, controller, source, data, timer: setTimeout(dropAhead, AHEAD_MS) };
}

const aheadOf = (version: number) => ahead?.version === version && ahead.revision === planRevision ? ahead : undefined;

/** The rollover hour as the engine told that read. */
export async function aheadHour(version: number) {
  const source = await aheadOf(version)?.source.catch(() => undefined);
  return source?.timingToday && new Date(source.timingToday.start).getHours();
}

/** A read out of time has had its turn: show the retry. Anything else is worth one read of the page's own. */
const again = (error: unknown) => { if (error instanceof DeadlineError) throw error; };

/** The plan read since the start button, once. Undefined when there is none for this day or it failed. */
async function takeAhead(version: number, day: string, signal: AbortSignal) {
  const taken = aheadOf(version);
  if (!taken) return;
  clearTimeout(taken.timer);
  ahead = undefined;
  const stop = () => taken.controller.abort();
  signal.addEventListener('abort', stop, { once: true });
  const source = await taken.source.catch(again);
  if (source === undefined || (source && source.day !== day)) return stop();
  return { source, data: taken.data };
}

// On the common Home -> Today transition, the all-deck graph and Anki's
// scheduler have just agreed on this boundary. Direct links and sync recheck it.
export function recentPlanHour(version: number, home: { dayKey: string; rolloverHour: number } | null) {
  if (!home || !cache?.data || !cache.at || cache.key !== planKey(version, home.dayKey)) return;
  const now = Date.now();
  const { start, cutoff } = cache.data.clock;
  if (now < cache.at || now - cache.at >= RETURN_REFRESH_GAP_MS || now < start || now >= cutoff * 1000) return;
  if (new Date(start).getHours() === home.rolloverHour) return home.rolloverHour;
}

// While identity is pending keep same-day forms mounted. Once the identity
// is known a different collection, goal or measurement start owns its own plan.
export function planDuringRefresh<T>(key: string, update: State<T> | undefined, prior: State<T> | undefined) {
  if (update?.data !== undefined || prior?.data == null || !prior.id) return update;
  const [version, , day] = key.split('/');
  if (prior.id.split('/')[1] !== day) return update;
  if (update?.id) return heldBase(update.id) === heldBase(prior.id) ? prior : update;
  if (update?.error && prior.key.split('/')[0] !== version) return update;
  return prior;
}

const noSubscription = () => () => {};
const noFailure = () => false;
export { useOptional };

const kanjiFailure = '한자 기록을 불러오지 못했어요.';

function useJournal(store?: Store) {
  const { prefs, setPrefs, markLocalActivity } = useApp();
  const [unsynced, setUnsynced] = useState<Store>();
  const [restored, setRestored] = useState<Store>();
  const device = useMemo(() => ({ read: host.prefsGet, write: setPrefs, dirty: markLocalActivity }), [setPrefs, markLocalActivity]);
  const all = useMemo(() => store && records(store, prefs), [store, prefs]);
  async function repairJournal(signal?: AbortSignal) {
    if (!store) return;
    const status = await repair(store, device, signal).catch(() => 'failed');
    if (signal?.aborted) return;
    setUnsynced(status === 'failed' ? store : undefined);
    if (status === 'restored') setRestored(store);
  }
  const retry = () => repairJournal();
  useEffect(() => {
    if (!store || !prefs['jlpt.' + store.domain + '.v1']) return;
    const controller = new AbortController();
    void repairJournal(controller.signal);
    return () => controller.abort();
  }, [store, device]);
  if (!store || !all) return;
  return { ...all, stamp: store.stamp, unsynced: unsynced === store, restored: restored === store || store.restored, retry,
    save: async (change: Parameters<typeof saveRecord>[1]) => {
      const ok = await waitingSave(saveRecord(store, change, device));
      setUnsynced(ok ? undefined : store);
    } };
}

function usePreviousRead<T>(value: T | undefined, pending?: boolean, id?: string) {
  const last = useRef<{ stamp: string; value: T } | undefined>(undefined);
  const stamp = id?.split('/')[0];
  useEffect(() => {
    if (stamp && value !== undefined) last.current = { stamp, value };
    else if (!pending || last.current?.stamp !== stamp) last.current = undefined;
  }, [stamp, value, pending]);
  return duringRefresh(value, pending, stamp, last.current);
}

export function usePlan(day: string, tree?: DeckTreeNode, section = '오늘', prepared?: HomePlan) {
  const { collectionVersion, prefs, info, markLocalActivity, prefsHydrated, retryPrefs, patchPrefsFromLatest } = useApp();
  const latestPrefs = useRef(prefs);
  latestPrefs.current = prefs;
  const latestSection = useRef(section);
  latestSection.current = section;
  // Known before prefsHydrated and fixed while the page lives, so not part of the key.
  const first = info?.todayReviewsFirstV1 === true;
  const key = planKey(collectionVersion, day);
  const [request, retry] = useState(0);
  const home = useMemo(() => tree && prepared && prepared.day === day && !request
    ? { key, tree, source: prepared, first, taken: false } : undefined, [tree, prepared, day, key, first, request]);
  const [result, setResult] = useState<State>();
  const reading = useRef(false);
  const previous = useRef<State | undefined>(undefined);
  useEffect(() => {
    // Unavailable settings can hide a higher kanji target and an earlier goal clock.
    if (!day || !prefsHydrated) return;
    if (cache?.key === key && (!prepared || cache.id === prepared.id)) return;
    const controller = new AbortController();
    reading.current = true;
    const { signal } = controller;
    let id: string | undefined;
    let clock: ClockWriter;
    // Each read gets the optional deadline. A failure keeps the proven identity so a
    // matching cached summary can stay visible as stale.
    async function refresh() {
      const early = request || tree ? undefined : await takeAhead(collectionVersion, day, signal);
      if (signal.aborted) return;
      const source = early ? early.source : (request ? undefined : prepared) ?? await optionalDeadline(s => identity(day, s, latestPrefs.current), signal);
      if (signal.aborted) return;
      id = source?.id;
      clock = source?.clock;
      void clock?.save(patchPrefsFromLatest);
      if (source && (tree || (previous.current?.id && previous.current.id.split('/')[0] !== source.stamp))) {
        setResult({ key, id, clock });
      }
      const own = () => source && optionalDeadline(s => load(collectionVersion, day, tree, source, first, !tree && latestSection.current === '오늘', s), signal);
      const data = await (early ? early.data.catch(error => { again(error); return own(); }) : own());
      if (signal.aborted || home?.taken) return;
      cache = { key, data, id, clock, at: Date.now() };
      setResult(cache);
    }
    void Promise.resolve().then(() => signal.aborted ? undefined : refresh()).catch(() => {
      if (!signal.aborted) setResult({ key, id, clock, error: copy['jlpt.readFailed'] });
    }).finally(() => {
      if (!signal.aborted) reading.current = false;
    });
    return () => {
      controller.abort();
      reading.current = false;
    };
  }, [key, day, tree, collectionVersion, request, prefsHydrated, patchPrefsFromLatest, prepared, first, home]);
  useEffect(() => {
    if (tree || section === '문제' || !day || !prefsHydrated) return;
    const { handler: refresh, cancel } = returnRefresh(() => {
      reading.current = true;
      invalidatePlan();
      retry(n => n + 1);
    }, () => reading.current ? null : cache?.key === key ? cache.at : undefined);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      cancel();
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [tree, section, key, day, prefsHydrated]);
  const update = cache?.key === key && (!prepared || cache.id === prepared.id) ? cache : result?.key === key ? result : undefined;
  const current = !prefsHydrated ? undefined : tree ? update : planDuringRefresh(key, update, previous.current);
  useEffect(() => {
    previous.current = current?.data ? current : undefined;
  }, [current]);
  // A failed refresh behind an earlier plan shows that plan as stale with a retry.
  const stale = !!update?.error && current !== update;
  const data = current?.data;
  const clock = tree ? undefined : current?.clock;
  const clockFailed = useSyncExternalStore(clock?.subscribe ?? noSubscription, clock?.failed ?? noFailure, noFailure);
  const review = useOptional(data?.reviews);
  const reviews = useMemo<Today['reviews']>(() => Object.fromEntries((Object.keys(reviewLabels) as ReviewKind[]).map(kind => {
    const row = review?.value?.[kind];
    if (row?.failed) return [kind, review?.pending ? { due: 0, pending: true } : { due: 0, retry: data?.reviews.refresh }];
    return [kind, row ?? { due: 0, pending: review?.pending, retry: review?.failed ? data?.reviews.retry : undefined }];
  })), [data, review]);
  const expire = useMemo(snapshotExpiry, [collectionVersion, day]);
  const readyAt = Math.min(...optionalKinds.map(kind => reviews[kind]?.readyAt ?? Infinity));
  useEffect(() => {
    if (tree || section !== '오늘' || !Number.isFinite(readyAt) || current?.key !== key) return;
    return expire(readyAt + 100, () => {
      invalidatePlan();
      retry(n => n + 1);
    }, 250);
  }, [tree, section, readyAt, current, key, expire]);
  const today = !tree && (section === '오늘' || section === 'stats');
  const detail = !tree && !today;
  const kanji = tree || section === '실전' ? undefined : today ? data?.dailyKanji : data?.kanji;
  const characters = useOptional(kanji, true);
  const related = useOptional(today ? data?.dailyKanji.get().value?.enrichment : undefined, true);
  const kanjiDay = useMemo(() => related?.value && characters?.value
    ? { ...characters.value, ...related.value } : characters?.value, [characters, related]);
  const journals = useOptional(tree ? undefined : data?.journals);
  const logs = journals?.value;
  const preview = useOptional(today ? logs?.dailyQuestions : undefined, true);
  const needsIndex = section === '오늘' && !!preview?.value?.available
    && (!!prefs[journalKey] || Object.keys(preview.value.log.shards).length > 0);
  const questions = useOptional(detail || needsIndex ? logs?.questions : undefined, true);
  const practiceRead = section !== '실전' ? logs?.practice : undefined;
  // Keep a draft open even if the background refresh fails. Its retry stays inline. Hold the
  // store, not its rows: a held list must still show saves, or the next edit starts from old values.
  const practice = useJournal(usePreviousRead(practiceRead, journals?.pending || journals?.failed, current?.id));
  const mock = useJournal(usePreviousRead(logs?.mock, journals?.pending || journals?.failed, current?.id));
  const pool = usePreviousRead(questions?.value, journals?.pending || questions?.pending, current?.id);
  const log = pool?.log ?? preview?.value?.log;
  const journal = prefs[journalKey];
  const attempts = useMemo(() => log ? allAttempts(log, { [journalKey]: journal }) : [], [log, journal]);
  const slot = useMemo(() => pool?.ids.length || preview?.value?.available
    ? questionSlot(attempts, day, pool) : undefined, [attempts, day, pool, preview]);
  const checked = useRef<typeof log>(undefined);
  const [restored, setRestored] = useState<string>();
  useEffect(() => {
    if (!log || !info || checked.current === log) return;
    if (!journal) return;
    void repairLog(log, { [journalKey]: journal }, host.prefsGet, markLocalActivity).then(ok => {
      if (ok) checked.current = log;
      if (log.restored) setRestored(log.collection);
    }).catch(() => {
      // Keep the local mirror until the next successful load.
    });
  }, [log, journal, info, markLocalActivity]);
  const daily = useMemo(() => readDaily(prefs), [prefs]);
  const minutes = bookMinutes(prefs, day) + (practice?.sessions.reduce((n, s) => n + (s.day === day ? s.minutes : 0), 0) ?? 0);
  const skills = useMemo(() => practice && skillMinutes(practice.sessions, day), [practice?.sessions, day]);
  const readinessData = useMemo(() => data && mock && readiness(mock.mocks, data.goal, day,
    timeline(day, data.goal.examDate, daily.weeks).deadline), [data, mock?.mocks, day, daily.weeks]);
  const computed = useMemo(() => data && checklist({ ...data.today, reviews, kanji: kanjiDay },
    day, data.goal, daily, minutes, data.progress, slot, readinessData?.promote && !!practice, !!practice || minutes > 0, !!characters?.pending, skills),
    [data, reviews, characters, kanjiDay, day, daily, minutes, slot, readinessData, !!practice, skills]);
  const reload = () => {
    if (cache?.key === key) cache = undefined;
    setResult(undefined);
    retry(n => n + 1);
  };
  return {
    ...(home && home.source.id === current?.id && { home }),
    ...(tree && data && prepared?.id === current?.id && { homeKanji: data.dailyKanji }),
    ...(current?.id && { id: current.id }),
    plan: data && computed && {
      ...(data.failed.size ? { failedCourses: data.failed, retryCourses: reload } : {}),
      goal: data.goal, progress: data.progress, day, daily, minutes, attempts,
      rollover: new Date(data.clock.start).getHours(),
      cutoff: current?.key === key && !stale && prefsHydrated ? data.clock.cutoff * 1000 : 0,
      // Held forms and question sets are usable while their replacement loads,
      // but they must never establish the baseline for a new achievement.
      historyPending: detail && (!practiceRead || !logs?.mock || !questions?.value || questions.pending
        || questions.failed || !!review?.pending || !!review?.failed),
      practice, mock, readiness: readinessData,
      retryJournals: journals?.failed ? data.journals.retry : undefined,
      questions: pool, questionsPending: !pool && !journals?.failed && ((today ? preview : questions)?.pending ?? true),
      ...(log && (restored === log.collection || log.restored) && { questionsRestored: true }),
      ...(preview?.value && !questions?.failed && { previewReady: true }),
      retryQuestions: !logs ? data.journals.retry : today && !needsIndex ? logs.dailyQuestions.retry
        : pool?.partial ? logs.questions.refresh : logs.questions.retry,
      kanjiPending: characters?.pending ?? true, kanjiError: characters?.failed ? kanjiFailure : undefined,
      retryKanji: kanji?.retry ?? data.kanji.retry,
      ...computed,
    },
    error: prefsHydrated === false ? copy['jlpt.prefsFailed'] : current?.error,
    stale,
    ...(current && current !== update && { refreshing: true }),
    retry: prefsHydrated === false ? retryPrefs : reload,
    ...(clockFailed && clock && { retryClock: () => { void clock.save(patchPrefsFromLatest, true); } }),
  };
}

export type Plan = NonNullable<ReturnType<typeof usePlan>['plan']>;
