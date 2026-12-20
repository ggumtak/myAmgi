import { useEffect, useMemo, useRef, useState } from 'react';
import { graphs } from '../anki/stats';
import { searchNoteIds } from '../anki/search';
import { useApp } from '../context/AppContext';
import { IconAward, IconCheck, SheetOrDialog } from '../ui';
import { copy } from '../copy/remaining';
import { InlineRetry } from './InlineRetry';
import { optionalDeadline } from './optionalRead';
import {
  earnedMilestones, longestStudyStreak, milestoneUpdate, practiceAwards, MILESTONE_PREF, type Milestone, type ReviewCounts,
  type CompletedLevel,
} from './milestoneLogic';
import type { Attempt } from './questions/types';
import { allTypes, groupsFor, levelsThrough } from './scope';
import type { Level } from './settings';
import type { Plan } from './usePlan';
import './milestones.css';

// A lower target must not hide earlier completions. Check these only on the JLPT screen.
export async function otherLevels(goal: Level, signal: AbortSignal): Promise<CompletedLevel[]> {
  const groups = [...groupsFor('N1', 'words'), ...groupsFor('N1', 'grammar')]
    .filter(group => !levelsThrough(goal).includes(group.level));
  const rows = await Promise.all(groups.map(async ({ query, level, course }) => {
    if ((await searchNoteIds(query + ' is:new -is:suspended', undefined, signal)).length) return [];
    const count = new Set((await searchNoteIds(query + ' -is:new', undefined, signal)).map(String)).size;
    return count ? [{ level, course, count }] : [];
  }));
  return rows.flat();
}

interface HistoryData { counts?: ReviewCounts; other?: CompletedLevel[] }
const reviewCache = new WeakMap<object, Promise<HistoryData>>();

export function loadReviews(key: object, goal: Level, signal: AbortSignal, kanjiQuery?: string) {
  let result = reviewCache.get(key);
  if (!result) {
    // Zero asks Anki for all study days, including streaks earned more than a year ago.
    const query = kanjiQuery ? `(${allTypes} or ${kanjiQuery})` : allTypes;
    result = optionalDeadline(s => Promise.all([graphs(query, 0, s), otherLevels(goal, s)]), signal)
      .then(([data, other]) => ({ counts: data.reviews?.count, other }));
    reviewCache.set(key, result);
    void result.catch(() => reviewCache.delete(key));
  }
  return result;
}

type Update = ReturnType<typeof milestoneUpdate>;

/** Null unless the review history for exactly this progress loaded completely. Null awards and stores nothing. */
export function historyUpdate({ progress, goal, day, loaded, attempts, prefs, stats, books, sessions, mocks }: {
  progress: Plan['progress']; goal: Level; day: string; loaded?: { progress: Plan['progress'] } & HistoryData;
  attempts: readonly Attempt[]; prefs: Record<string, unknown>; stats?: NonNullable<Plan['kanji']>['stats'];
  books?: NonNullable<Plan['practice']>['books']; sessions?: NonNullable<Plan['practice']>['sessions'];
  mocks?: NonNullable<Plan['mock']>['mocks'];
}): Update | null {
  if (loaded?.progress !== progress) return null;
  const activity = [...attempts, ...sessions ?? [], ...mocks ?? []];
  const longest = longestStudyStreak(day, loaded.counts, activity, prefs);
  return milestoneUpdate(prefs[MILESTONE_PREF], [
    ...practiceAwards({ books: books ?? [], sessions: sessions ?? [], mocks: mocks ?? [] }),
    ...earnedMilestones(progress.rows, goal, longest, attempts, loaded.other, stats),
  ]);
}

export function useMilestones(plan: Plan | null | undefined, attempts: readonly Attempt[], ready: boolean) {
  const { prefs, info } = useApp();
  const progress = plan?.progress;
  const goal = plan?.goal.level;
  const kanjiQuery = plan?.kanji?.query;
  const stats = plan?.kanji?.stats;
  const [loaded, setLoaded] = useState<{ progress: Plan['progress'] } & HistoryData>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!ready || !progress || !goal) return;
    const controller = new AbortController();
    const key = stats ?? progress;
    setFailed(false);
    void loadReviews(key, goal, controller.signal, kanjiQuery).then(data => {
      if (!controller.signal.aborted) setLoaded({ progress, ...data });
    }).catch(() => {
      // A partial history must never become the first-visit baseline.
      if (controller.signal.aborted) return;
      setLoaded(undefined);
      setFailed(true);
    });
    return () => {
      controller.abort();
      reviewCache.delete(key);
    };
  }, [ready, progress, goal, kanjiQuery, stats, attempt]);

  const day = plan?.day;
  const books = plan?.practice?.books;
  const sessions = plan?.practice?.sessions;
  const mocks = plan?.mock?.mocks;
  const update = useMemo(() => !ready || !info || !progress || !goal || !day ? null : historyUpdate({
    progress, goal, day, loaded, attempts, prefs, stats, books, sessions, mocks,
  }), [ready, info, progress, goal, day, loaded, attempts, prefs, stats, books, sessions, mocks]);

  return {
    history: update?.history ?? milestoneUpdate(prefs[MILESTONE_PREF], []).history,
    celebration: <Celebration update={update} />,
    retry: failed ? () => setAttempt(n => n + 1) : undefined,
  };
}

function List({ items }: { items: Milestone[] }) {
  return (
    <ul className="jlpt-milestone-list">
      {items.map(item => (
        <li key={item.id}><IconCheck size={18} />{item.title}</li>
      ))}
    </ul>
  );
}

export function MilestoneHistory({ history, retry }: { history: Milestone[]; retry?: () => void }) {
  return (
    <section className="amgi-card jlpt-card">
      <div className="jlpt-line">
        <h2 className="jlpt-title">달성 기록</h2>
        <strong>{history.length}개</strong>
      </div>
      {retry && <InlineRetry message={copy['jlpt.historyRetry']} retry={retry} />}
      {history.length ? (
        <>
          <List items={history.slice(0, 3)} />
          {history.length > 3 && (
            <details className="jlpt-milestone-more">
              <summary>이전 기록 {history.length - 3}개</summary>
              <List items={history.slice(3)} />
            </details>
          )}
        </>
      ) : <div className="jlpt-muted">한자·단어·문법, 연속 학습과 실전 기록이 여기에 모여요.</div>}
    </section>
  );
}

function Celebration({ update }: { update: Update | null }) {
  const { setPref } = useApp();
  const [visible, setVisible] = useState<Update>();
  const shown = useRef<string | undefined>(undefined);
  // Mark seen only while this component is mounted. The runner can defer it until the result.
  useEffect(() => {
    if (!update || (!update.first && !update.fresh.length)) return;
    const key = update.history.map(item => item.id).join('/');
    if (shown.current === key) return;
    shown.current = key;
    if (update.fresh.length) setVisible(update);
    void setPref(MILESTONE_PREF, update.history);
  }, [update, setPref]);

  return visible ? <MilestoneSheet update={visible} close={() => setVisible(undefined)} /> : null;
}

export function MilestoneSheet({ update, close }: { update: Update; close: () => void }) {
  const { first, fresh } = update;
  if (!fresh.length) return null;
  const rest = first ? fresh : fresh.slice(1);
  return (
    <SheetOrDialog open title={first ? '지금까지의 달성 기록' : '새 기록을 세웠어요'} onClose={close}
      footer={<button className="amgi-btn amgi-btn-primary" type="button" onClick={close}>확인</button>}>
      <div className="jlpt-milestone-moment">
        <IconAward size={44} />
        <strong>{first ? `JLPT 목표 ${fresh.length}개 달성` : fresh[0].title}</strong>
        <span>{first ? '그동안 쌓아 온 기록을 한자리에 모았어요.' : '오늘의 공부가 기록으로 남았어요.'}</span>
      </div>
      {rest.length > 0 && <List items={rest} />}
    </SheetOrDialog>
  );
}
