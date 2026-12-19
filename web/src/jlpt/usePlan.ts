import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { DeckTreeNode } from '../anki/decks';
import { useApp } from '../context/AppContext';
import { host } from '../host';
import { hasMaterial, planRevision } from './availability';
import { loadReview, loadSnapshot } from './data';
import { readiness } from './companion';
import { readRecords, records, repair, saveRecord, type Store } from './companionStorage';
import { loadKanji } from './kanjiData';
import { optionalRead, type ReadState } from './optionalRead';
import { loadQuestions } from './questions/catalog';
import { checklist, timeline, type ReviewKind, type ReviewRow } from './plan';
import { questionSlot } from './questions/logic';
import { allAttempts, journalKey, repairLog } from './questions/storage';
import { bookMinutes, readDaily } from './settings';

async function load(version: number, day: string, tree?: DeckTreeNode) {
  if (!await hasMaterial(version)) return null;
  const base = await loadSnapshot(tree);
  const kanji = optionalRead(() => loadKanji(version, base.goal.level, day, base.root));
  const read = (kind: ReviewKind) => optionalRead(() => loadReview(base.goal.level, kind));
  const reviews = {
    words: read('words'), basic: read('basic'), book: read('book'), grammar: read('grammar'),
    audio: read('audio'), reverse: read('reverse'), questions: read('questions'), other: read('other'),
  };
  return { ...base, reviews, kanji, questions: optionalRead(() => loadQuestions(base.goal.level)),
    practice: optionalRead(() => readRecords('practice')), mock: optionalRead(() => readRecords('mock')) };
}

type Result = Awaited<ReturnType<typeof load>>;
let cache: { key: string; promise: Promise<Result> } | undefined;

const noSubscription = () => () => {};
const empty = () => undefined;

export function useOptional<T>(source?: ReturnType<typeof optionalRead<T>>, idle = false) {
  const state = useSyncExternalStore<ReadState<T> | undefined>(source?.subscribe ?? noSubscription, source?.get ?? empty, empty);
  useEffect(() => {
    if (!source) return;
    if (idle && typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(source.load, { timeout: 1000 });
      return () => window.cancelIdleCallback(id);
    }
    void source.load();
  }, [source, idle]);
  return state;
}

const kanjiFailure = '한자 기록을 불러오지 못했어요.';

function useReview(source?: ReturnType<typeof optionalRead<ReviewRow>>): ReviewRow {
  const row = useOptional(source);
  return row?.value ?? { due: 0, pending: row?.pending, retry: row?.failed ? source?.retry : undefined };
}

function useJournal(source?: ReturnType<typeof optionalRead<Store>>) {
  const { prefs, setPrefs, markLocalActivity } = useApp();
  const store = useOptional(source)?.value;
  const [unsynced, setUnsynced] = useState<Store>();
  const [restored, setRestored] = useState<Store>();
  const device = useMemo(() => ({ read: host.prefsGet, write: setPrefs, dirty: markLocalActivity }), [setPrefs, markLocalActivity]);
  const all = useMemo(() => store && records(store, prefs), [store, prefs]);
  async function retry() {
    if (!store) return;
    const status = await repair(store, device).catch(() => 'failed');
    setUnsynced(status === 'failed' ? store : undefined);
    if (status === 'restored') setRestored(store);
  }
  useEffect(() => { void retry(); }, [store, device]);
  if (!store || !all) return;
  return { ...all, stamp: store.stamp, unsynced: unsynced === store, restored: restored === store || store.restored, retry,
    save: async (change: Parameters<typeof saveRecord>[1]) => {
      const ok = await saveRecord(store, change, device);
      setUnsynced(ok ? undefined : store);
    } };
}

export function usePlan(day: string, tree?: DeckTreeNode) {
  const { collectionVersion, prefs, info, markLocalActivity } = useApp();
  const key = [collectionVersion, planRevision, day].join('/');
  const [request, retry] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: Result; error?: string }>();
  useEffect(() => {
    if (!day) return;
    let active = true;
    if (cache?.key !== key) cache = { key, promise: load(collectionVersion, day, tree) };
    const current = cache;
    void current.promise.then(data => {
      if (active) setResult({ key, data });
    }).catch(() => {
      if (cache === current) cache = undefined;
      if (active) setResult({ key, error: 'JLPT 학습 기록을 불러오지 못했어요.' });
    });
    return () => { active = false; };
  }, [key, day, tree, collectionVersion, request]);
  const current = result?.key === key ? result : undefined;
  const data = current?.data;
  const reads = data?.reviews;
  const reviews = {
    words: useReview(reads?.words), basic: useReview(reads?.basic), book: useReview(reads?.book),
    grammar: useReview(reads?.grammar), audio: useReview(reads?.audio), reverse: useReview(reads?.reverse),
    questions: useReview(reads?.questions), other: useReview(reads?.other),
  };
  const characters = useOptional(data?.kanji, !!tree);
  const questions = useOptional(data?.questions);
  const practice = useJournal(data?.practice);
  const mock = useJournal(data?.mock);
  const pool = questions?.value;
  const log = pool?.log;
  const journal = prefs[journalKey];
  const attempts = useMemo(() => log ? allAttempts(log, { [journalKey]: journal }) : [], [log, journal]);
  const slot = pool?.ids.length ? questionSlot(attempts, day, pool) : undefined;
  const checked = useRef<typeof log>(undefined);
  useEffect(() => {
    if (!log || !info || checked.current === log) return;
    checked.current = log;
    if (!journal) return;
    void repairLog(log, { [journalKey]: journal }, host.prefsGet, markLocalActivity).catch(() => {
      // Keep the local mirror until the next successful load.
    });
  }, [log, journal, info, markLocalActivity]);
  const daily = readDaily(prefs);
  const minutes = bookMinutes(prefs, day) + (practice?.sessions.reduce((n, s) => n + (s.day === day ? s.minutes : 0), 0) ?? 0);
  const readinessData = useMemo(() => data && mock && readiness(mock.mocks, data.goal, day,
    timeline(day, data.goal.examDate, daily.weeks).deadline), [data, mock?.mocks, day, daily.weeks]);
  return {
    plan: data && {
      goal: data.goal, progress: data.progress, day, daily, minutes, attempts,
      practice, mock, readiness: readinessData,
      retryPractice: data.practice.get().failed ? data.practice.retry : undefined,
      retryMock: data.mock.get().failed ? data.mock.retry : undefined,
      questions: pool, questionsPending: questions?.pending ?? true, retryQuestions: pool?.partial ? data.questions.refresh : data.questions.retry,
      kanjiPending: characters?.pending ?? true, kanjiError: characters?.failed ? kanjiFailure : undefined,
      retryKanji: data.kanji.retry,
      ...checklist({ ...data.today, reviews, kanji: characters?.value }, day, data.goal, daily, minutes, data.progress, slot,
        readinessData?.promote && !!practice, !!practice || minutes > 0),
    },
    error: current?.error,
    retry: () => {
      if (cache?.key === key) cache = undefined;
      setResult(undefined);
      retry(n => n + 1);
    },
  };
}

export type Plan = NonNullable<ReturnType<typeof usePlan>['plan']>;
