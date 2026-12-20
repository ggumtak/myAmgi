import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { DeckTreeNode } from '../anki/decks';
import { useApp } from '../context/AppContext';
import { host, type HostPrefs } from '../host';
import { heldBase } from './homePrefs';
import { invalidatePlan, planRevision } from './availability';
import { loadSnapshot, readReviews } from './data';
import { rows } from '../anki/noteFields';
import { dailyKanji, dailyQuestions } from './dailyExtras';
import { words, grammar, questions as questionType } from './scope';
import { levelSql } from './counts';
import { readiness } from './companion';
import { readRecords, records, repair, saveRecord, type Store } from './companionStorage';
import { loadKanji } from './kanjiData';
import { duringRefresh, optionalDeadline, optionalRead, returnRefresh, type ReadState } from './optionalRead';
import { copy } from '../copy/remaining';
import { loadQuestions } from './questions/catalog';
import { checklist, timeline, reviewLabels, type ReviewKind, type Today } from './plan';
import { questionSlot } from './questions/logic';
import { allAttempts, journalKey, repairLog } from './questions/storage';
import { bookMinutes, readDaily, readGoal, goalClock } from './settings';

async function identity(day: string, signal: AbortSignal, prefs?: HostPrefs) {
  const [goal, [source]] = await Promise.all([readGoal(signal), rows<[string, string]>(
    `select cast(crt as text),mod||'/'||usn from col where exists(
      select 1 from notetypes nt join notes n on n.mid=nt.id join cards c on c.nid=n.id join decks d on d.id=c.did
      where nt.name in (?,?,?) and ((${levelSql})!='' or (nt.name=? and field_at_index(n.flds,
        (select ord from fields where ntid=n.mid and name='JLPT')) glob 'N[1-5]')))`,
    [words,grammar,questionType,questionType],signal)]);
  if (!source) return null;
  const clock = goalClock(source[0], goal, prefs);
  const dated = { ...goal, savedAt: clock.at };
  return { stamp: source[0], goal: dated, clock: clock.writer,
    id: [source[0], day, dated.savedAt, goal.level, goal.examDate, source[1]].join('/') };
}

type ClockWriter = ReturnType<typeof goalClock>['writer'];

async function load(version: number, day: string, tree: DeckTreeNode | undefined,
  source: NonNullable<Awaited<ReturnType<typeof identity>>>, signal: AbortSignal) {
  const base = await loadSnapshot(tree, signal, source.goal);
  const detailed = (s: AbortSignal) => loadKanji(version, base.goal.level, day, base.root, s);
  const hour = new Date(base.clock.start).getHours();
  // loadSnapshot already submitted both review reads. Publish even a failed
  // result immediately and only dispatch another pair on explicit retry.
  const reviews = optionalRead(s => readReviews(base.goal.level, base.root, base.clock, s), base.reviews ?? null);
  function journal(domain: 'practice' | 'mock') {
    return optionalRead(s => readRecords(domain, s, source.stamp));
  }
  return { ...base, reviews, kanji: optionalRead(detailed),
    dailyKanji: optionalRead(s => dailyKanji(base.root, day, hour, base.goal.level, s)),
    questions: optionalRead(s => loadQuestions(base.goal.level, s)),
    dailyQuestions: optionalRead(s => dailyQuestions(base.goal.level, s)),
    practice: journal('practice'), mock: journal('mock') };
}

type Result = Awaited<ReturnType<typeof load>>;
type State<T = Result> = { key: string; id?: string; data?: T | null; error?: string; at?: number; clock?: ClockWriter };
let cache: State | undefined;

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
const empty = () => undefined;
const noFailure = () => false;

export function useOptional<T>(source?: ReturnType<typeof optionalRead<T>>, idle = false) {
  const state = useSyncExternalStore<ReadState<T> | undefined>(source?.subscribe ?? noSubscription, source?.get ?? empty, empty);
  useEffect(() => {
    if (!source?.get().pending) return;
    const start = () => { void source.load(); };
    const id = idle && typeof window.requestIdleCallback === 'function'
      ? window.requestIdleCallback(start, { timeout: 500 }) : undefined;
    const timer = id === undefined ? window.setTimeout(start, 0) : undefined;
    return () => {
      if (id !== undefined) window.cancelIdleCallback(id);
      window.clearTimeout(timer);
    };
  }, [source, idle]);
  return state;
}

const kanjiFailure = '한자 기록을 불러오지 못했어요.';

function useJournal(source?: ReturnType<typeof optionalRead<Store>>) {
  const { prefs, setPrefs, markLocalActivity } = useApp();
  const store = useOptional(source)?.value;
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
      const ok = await saveRecord(store, change, device);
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

export function usePlan(day: string, tree?: DeckTreeNode, section = '오늘') {
  const { collectionVersion, prefs, info, markLocalActivity, prefsHydrated, retryPrefs, patchPrefsFromLatest } = useApp();
  const latestPrefs = useRef(prefs);
  latestPrefs.current = prefs;
  const key = [collectionVersion, planRevision, day].join('/');
  const [request, retry] = useState(0);
  const [result, setResult] = useState<State>();
  const reading = useRef(false);
  const previous = useRef<State | undefined>(undefined);
  useEffect(() => {
    // Unavailable settings can hide a higher kanji target and an earlier goal clock.
    if (!day || cache?.key === key || !prefsHydrated) return;
    const controller = new AbortController();
    reading.current = true;
    const { signal } = controller;
    let id: string | undefined;
    let clock: ClockWriter;
    // Each read gets the optional deadline. A failure keeps the proven identity so a
    // matching cached summary can stay visible as stale.
    async function refresh() {
      const source = await optionalDeadline(s => identity(day, s, latestPrefs.current), signal);
      if (signal.aborted) return;
      id = source?.id;
      clock = source?.clock;
      void clock?.save(patchPrefsFromLatest);
      if (source && (tree || (previous.current?.id && previous.current.id.split('/')[0] !== source.stamp))) {
        setResult({ key, id, clock });
      }
      const data = source && await optionalDeadline(s => load(collectionVersion, day, tree, source, s), signal);
      if (signal.aborted) return;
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
  }, [key, day, tree, collectionVersion, request, prefsHydrated, patchPrefsFromLatest]);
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
  const update = cache?.key === key ? cache : result?.key === key ? result : undefined;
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
  const readyAt = Math.min(...Object.values(reviews).map(row => row?.readyAt ?? Infinity));
  useEffect(() => {
    if (tree || section !== '오늘' || !Number.isFinite(readyAt) || current?.key !== key) return;
    const timer = window.setTimeout(() => {
      invalidatePlan();
      retry(n => n + 1);
    }, Math.max(250, readyAt - Date.now() + 100));
    return () => window.clearTimeout(timer);
  }, [tree, section, readyAt, current, key]);
  const today = !tree && (section === '오늘' || section === 'stats');
  const detail = !tree && !today;
  const kanji = tree || section === '실전' ? undefined : today ? data?.dailyKanji : data?.kanji;
  const characters = useOptional(kanji, true);
  const preview = useOptional(today ? data?.dailyQuestions : undefined, true);
  const needsIndex = section === '오늘' && !!preview?.value?.available
    && (!!prefs[journalKey] || Object.keys(preview.value.log.shards).length > 0);
  const questions = useOptional(detail || needsIndex ? data?.questions : undefined, true);
  const practiceRead = useJournal(!tree && section !== '실전' ? data?.practice : undefined);
  // Keep a draft open even if the background refresh fails. Its retry stays inline.
  const practice = usePreviousRead(practiceRead, data?.practice.get().pending || data?.practice.get().failed, current?.id);
  const mockRead = useJournal(!tree ? data?.mock : undefined);
  const mock = usePreviousRead(mockRead, data?.mock.get().pending, current?.id);
  const pool = usePreviousRead(questions?.value, questions?.pending, current?.id);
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
  const readinessData = useMemo(() => data && mock && readiness(mock.mocks, data.goal, day,
    timeline(day, data.goal.examDate, daily.weeks).deadline), [data, mock?.mocks, day, daily.weeks]);
  const computed = useMemo(() => data && checklist({ ...data.today, reviews, kanji: characters?.value },
    day, data.goal, daily, minutes, data.progress, slot, readinessData?.promote && !!practice, !!practice || minutes > 0, !!characters?.pending),
    [data, reviews, characters, day, daily, minutes, slot, readinessData, !!practice]);
  const reload = () => {
    if (cache?.key === key) cache = undefined;
    setResult(undefined);
    retry(n => n + 1);
  };
  return {
    ...(current?.id && { id: current.id }),
    plan: data && computed && {
      ...(data.failed.size ? { failedCourses: data.failed, retryCourses: reload } : {}),
      goal: data.goal, progress: data.progress, day, daily, minutes, attempts,
      practice, mock, readiness: readinessData,
      retryPractice: data.practice.get().failed ? data.practice.retry : undefined,
      retryMock: data.mock.get().failed ? data.mock.retry : undefined,
      questions: pool, questionsPending: !pool && ((today ? preview : questions)?.pending ?? true),
      ...(log && (restored === log.collection || log.restored) && { questionsRestored: true }),
      ...(preview?.value && !questions?.failed && { previewReady: true }),
      retryQuestions: today && !needsIndex ? data.dailyQuestions.retry : pool?.partial ? data.questions.refresh : data.questions.retry,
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
