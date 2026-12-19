import { useEffect, useMemo, useRef, useState } from 'react';
import type { DeckTreeNode } from '../anki/decks';
import { useApp } from '../context/AppContext';
import { host } from '../host';
import { hasMaterial, planRevision } from './availability';
import { loadSnapshot } from './data';
import { checklist } from './plan';
import { questionSlot } from './questions/logic';
import { allAttempts, journalKey, repairLog } from './questions/storage';
import { bookMinutes, readDaily } from './settings';

async function load(version: number, tree?: DeckTreeNode) {
  if (!await hasMaterial(version)) return null;
  return loadSnapshot(tree);
}

type Result = Awaited<ReturnType<typeof load>>;
let cache: { key: string; promise: Promise<Result> } | undefined;

export function usePlan(day: string, tree?: DeckTreeNode) {
  const { collectionVersion, prefs, info, markLocalActivity } = useApp();
  const key = [collectionVersion, planRevision, day].join('/');
  const [request, retry] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: Result; error?: string }>();
  useEffect(() => {
    if (!day) return;
    let active = true;
    if (cache?.key !== key) cache = { key, promise: load(collectionVersion, tree) };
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
  const log = data?.questions?.log;
  const journal = prefs[journalKey];
  const attempts = useMemo(() => log ? allAttempts(log, { [journalKey]: journal }) : [], [log, journal]);
  const pool = data?.questions;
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
  const minutes = bookMinutes(prefs, day);
  return {
    plan: data && {
      ...data, day, daily, minutes, attempts,
      ...checklist(data.today, day, data.goal, daily, minutes, data.progress, slot),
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
