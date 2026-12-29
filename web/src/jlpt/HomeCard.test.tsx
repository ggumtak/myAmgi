import { copy } from '../copy/remaining';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { DeckTreeNode } from '../anki/decks';
import HomeCard from './HomeCard';
import JlptView from './JlptView';
import { PaceSummary } from './PaceSummary';
import { Today } from './Today';
import { EndActions } from './ReviewEnd';
import { reviewBoundary } from './data';
import * as fields from '../anki/noteFields';
import { dailyKanji } from './dailyExtras';
import { optionalRead } from './optionalRead';
import { reviewRows } from './reviewQueue';
import { Progress } from './Progress';
import { SettingsSheet } from './SettingsSheet';
import { QuestionRunner } from './questions/QuestionRunner';
import { SetupAction } from './questions/QuestionSetup';
import { questionSlot } from './questions/logic';
import type { KanjiDay } from './kanji';
import { ToastProvider } from '../ui/Toast';
import { checklist, type ProgressRow, type Today as DayData } from './plan';
import { levelsThrough } from './scope';
import { DEFAULT_DAILY, DEFAULT_GOAL, type Level } from './settings';
import { usePlan } from './usePlan';
import { dailyKey, heldBase, homeView, kanjiCount, readSummary, sameDaySummary, summary, summaryId, summaryWrite, SUMMARY_PREF, withKanji } from './homePrefs';
import { jlptMemory } from '../home/jlptLead';
import { readDaily } from './settings';

const app = vi.hoisted(() => ({ prefs: {} as Record<string, unknown> }));
vi.mock('../context/AppContext', () => ({ useApp: () => ({ navigate: vi.fn(), prefs: app.prefs,
  prefsHydrated: true, patchPrefsFromLatest: vi.fn() }) }));
vi.mock(import('./usePlan'), async original => ({ ...await original(), usePlan: vi.fn() }));

const day = '2026-12-19';
const today = { reviews: { words: { due: 3, target: { deckId: 1, label: 'N5 어휘', mixed: false } },
  audio: { due: 400 }, grammar: { due: 35 } }, words: { introduced: 0 }, grammar: { introduced: 0 } };
// What a person can see. A card that only holds its place is hidden and inert.
const seen = (html: string) => html.includes('data-waiting="true"') ? '' : html;
const render = () => seen(renderToStaticMarkup(<HomeCard day={day} tree={{} as DeckTreeNode} />));
function targetPlan(level: Level, examDate = DEFAULT_GOAL.examDate, kanji?: KanjiDay,
  slot?: ReturnType<typeof questionSlot>, reviews: DayData['reviews'] = today.reviews) {
  const goal = { level, examDate };
  const rows: ProgressRow[] = levelsThrough(level).map(label => ({
    label, course: 'words', started: 50, introduced: 20, remaining: 300,
    counts: { unseen: 300, learning: 10, review: 30, mature: 10, suspended: 0 },
  }));
  const progress = { rows, days: 10 };
  const daily = kanji ? { ...DEFAULT_DAILY, minutes: 65 } : DEFAULT_DAILY;
  return {
    day, daily, goal, rollover: 4, minutes: 0, progress, attempts: [], questions: undefined, cutoff: Date.parse(day) + 86400000,
    practice: undefined, mock: undefined, readiness: undefined, retryJournals: undefined,
    historyPending: false, kanjiPending: false, kanjiError: undefined, retryKanji: vi.fn(), questionsPending: false, retryQuestions: vi.fn(),
    ...checklist({ ...today, reviews, kanji }, day, goal, daily, 0, progress, slot),
  };
}
const plan = targetPlan('N3');

describe('JLPT home entry', () => {
  it('keeps its size without showing old numbers while its first plan is read', () => {
    const daily = readDaily({});
    const id = summaryId(['7', day, 1, 'N3', plan.goal.examDate, '1/0'].join('/'), daily)!;
    app.prefs = { [SUMMARY_PREF]: { id, summary: summary(plan as never) } };
    const waiting = (error?: string) => {
      vi.mocked(usePlan).mockReturnValue({ plan: undefined, error, stale: false, retry: vi.fn() });
      return renderToStaticMarkup(<HomeCard day="" tree={{} as DeckTreeNode} />);
    };
    expect(waiting()).toMatch(/^<section[^>]*data-waiting="true"[^>]*aria-busy="true"/);
    // The start page reads the plan itself, so its button is ready before the amounts are.
    expect(waiting()).toContain('오늘의 JLPT 시작하기');
    // A failure keeps the size too, and the amounts stay hidden.
    expect(waiting('x')).toMatch(/^<section[^>]*data-waiting="true"/);
    expect(waiting('x')).toContain('다시 시도');
    for (const html of [waiting(), waiting('x')]) expect(html).not.toMatch(/<dd>[1-9]/);
    vi.mocked(usePlan).mockReturnValue({ plan: null, error: undefined, stale: false, retry: vi.fn() } as never);
    expect(renderToStaticMarkup(<HomeCard day="" tree={{} as DeckTreeNode} />)).toBe('');
    app.prefs = {};
  });

  it('counts new kanji like the plan page and tells a finished day from a blocked one', () => {
    const kanji = (introduced: number, newCount = 30) => ({
      stats: { total: 60, started: introduced, remaining: 60 - introduced, missing: 0, recent: introduced, bookRemaining: 30,
        basic: 30, basicStarted: 0, allStarted: introduced, next: undefined },
      history: { counts: [introduced, 0, 0, 0, 0, 0, 0], oldest: 0, carried: 0 }, introduced, related: [], upcoming: 0, query: '',
      target: { deckId: 5, label: '기초', newCount, uncapped: 60 },
    }) as KanjiDay;
    const planId = '1700000000/' + day + '/1/N3/2027-07-04/5/-1';
    const id = summaryId(planId, DEFAULT_DAILY)!;
    const idle = targetPlan('N3', undefined, undefined, undefined, {});
    const left = targetPlan('N3', undefined, kanji(0), undefined, {}).kanji!.remaining;
    expect(left).toBeGreaterThan(0);
    // Only kanji are left: still work, whatever the rest of the plan says.
    expect(withKanji(idle, kanji(0))).toMatchObject({ due: 0, kanji: left });
    expect(withKanji(idle, kanji(0)).end).toBeUndefined();
    expect(withKanji(idle, kanji(30))).toMatchObject({ kanji: 'optional', end: 'done' });
    expect(withKanji(idle, null)).toMatchObject({ kanji: 'none', end: 'done' });
    expect(withKanji(idle, kanji(0, 0))).toMatchObject({ kanji: 0, end: 'limit', next: '기초' });
    const blocked = targetPlan('N3', undefined, undefined, undefined,
      { words: { due: 0, steps: [{ label: 'N5 어휘', deckId: 1, due: 0, blocked: 4 }] } });
    expect(withKanji(blocked, null).end).toBe('order');
    // Until they are read, the last count of the same day stands in and never ends the day by itself.
    const before = { [SUMMARY_PREF]: { id: id.replace('/5/-1', '/4/-1'), summary: withKanji(idle, kanji(30)) } };
    expect(withKanji(idle, undefined)).toEqual(summary(idle));
    expect(withKanji(idle, undefined, sameDaySummary(before, id))).toMatchObject({ kanji: 'optional', end: 'done' });
    const due = targetPlan('N3', undefined, undefined, undefined, { words: { due: 3, steps: [{ label: 'N5 어휘', deckId: 1, due: 3 }] } });
    expect(withKanji(due, undefined, sameDaySummary(before, id)).end).toBeUndefined();
    expect(sameDaySummary(before, id.replace(day, '2026-12-20'))).toBeUndefined();
    expect(sameDaySummary(before, id + '1')).toBeUndefined();
    // After a failed read the amount is unknown, whatever was stored: it shows as such and is not written.
    const stored = sameDaySummary(before, id);
    expect(kanjiCount({ pending: true, failed: false }, stored)).toEqual({ last: stored });
    expect(kanjiCount({ pending: false, failed: false, value: { day: null } }, stored)).toEqual({ day: null });
    for (const read of [undefined, { pending: false, failed: true }, { pending: false, failed: true, stale: true, value: { day: kanji(0) } }]) {
      expect(kanjiCount(read, stored)).toEqual({});
    }
    // Stored, read back and shown without the start button.
    const now = new Date(day + 'T12:00:00');
    const done = summaryWrite({}, id, withKanji(idle, kanji(30)));
    expect(summaryWrite(done, id, withKanji(idle, kanji(30)))).toEqual({});
    expect(jlptMemory(done, now)).toBe('finished');
    expect(jlptMemory(summaryWrite(done, id, withKanji(idle, kanji(0))), now)).toBe('work');
    for (const bad of [{ kanji: -1 }, { kanji: 'x' }, { end: 'x' }]) {
      expect(readSummary({ [SUMMARY_PREF]: { id, summary: { ...summary(idle), ...bad } } }, id)).toBeUndefined();
    }
    app.prefs = done;
    try {
      vi.mocked(usePlan).mockReturnValue({ id: planId, plan: undefined, error: undefined, stale: false, retry: vi.fn() });
      const html = render();
      expect(html).toContain(copy['jlpt.today.allDone']);
      expect(html).toContain('선택</dd>');
      expect(html).not.toContain('오늘의 JLPT 시작하기');
      expect(html).toContain(copy['home.jlptPage']);
    } finally { app.prefs = {}; }
  });

  it('counts what a session gives when a deck limit is below the target, with the minutes for it', () => {
    const target = (deckId: number, label: string, newCount: number, available: number) => ({ deckId, label, newCount, uncapped: available, available });
    const words = [target(1, 'N5', 5, 5), target(2, 'N4', 3, 40)];
    const kanji = {
      stats: { total: 60, started: 0, remaining: 60, missing: 0, recent: 0, bookRemaining: 30, basic: 30, basicStarted: 0, allStarted: 0, next: undefined },
      history: { counts: [0, 0, 0, 0, 0, 0, 0], oldest: 0, carried: 0 }, introduced: 0, related: [], upcoming: 0, query: '',
      target: { deckId: 5, label: '기초', newCount: 9, uncapped: 30 },
    } as KanjiDay;
    const full = targetPlan('N3', undefined, kanji);
    const limited = { ...full, ...checklist({ ...today, kanji, words: { introduced: 0, target: words[0], targets: words },
      grammar: { introduced: 0, target: target(3, 'N5', 1, 9) } }, day, full.goal, full.daily, 0,
    { ...full.progress, rows: [...full.progress.rows, { ...full.progress.rows[0], course: 'grammar' as const }] }) };
    expect([limited.kanji!.remaining, limited.words.remaining > 8, limited.grammar.remaining > 1]).toEqual([30, true, true]);
    const item = withKanji(limited, kanji);
    expect(item).toMatchObject({ kanji: 9, words: 8, grammar: 1 });
    // The count without kanji is the one before their read, so it must not differ.
    expect(summary(limited)).toMatchObject({ words: 8, grammar: 1 });
    const page = renderToStaticMarkup(<ToastProvider><Today plan={limited} /></ToastProvider>);
    for (const [name, count] of [['새 한자', 9], ['새 단어', 8], ['문법', 1]]) expect(page).toContain(`${name}</dt><dd>${count}<`);
    expect(page).toContain(`남은 학습 약 ${Math.ceil(38 * 15 / 60 + 9 * 2 + 8 * 2 + 10)}분`);
  });

  it('is absent while loading, without material, or when explicitly hidden', () => {
    const hidden = { ...plan, daily: { ...plan.daily, showHome: false } };
    for (const value of [undefined, null, hidden]) {
      vi.mocked(usePlan).mockReturnValue({ plan: value, error: undefined, stale: false, retry: vi.fn() });
      expect(render()).toBe('');
    }
  });

  it('turns a failed read into an inline retry instead of an empty or zero card', () => {
    const retry = vi.fn();
    vi.mocked(usePlan).mockReturnValue({ plan: undefined, error: 'failed', stale: false, retry });
    const html = render();
    expect(html).toContain('JLPT 학습 기록을 불러오지 못했어요.');
    expect(html).toContain('다시 시도');
    expect(html).not.toContain('오늘의 JLPT 시작하기');
  });

  it('shows matching host summary and retries without overwriting good data', () => {
    const planId = '1700000000/' + day + '/1/N3/2027-07-04/5/-1';
    const id = summaryId(planId, readDaily({}))!;
    const good = summary(plan);
    const stored = { [SUMMARY_PREF]: { id, summary: good } };
    const show = (prefs: Record<string, unknown>, state: Partial<ReturnType<typeof usePlan>> = {}) => {
      app.prefs = prefs;
      vi.mocked(usePlan).mockReturnValue({ id: planId, plan: undefined, error: undefined, stale: false, retry: vi.fn(), ...state });
      return render();
    };
    try {
      // A matching host summary paints before the plan, also on a new origin with empty localStorage.
      expect(show(stored)).toContain('복습</dt><dd>38<');
      // A failed refresh keeps the good summary visible as stale with a retry, and writes nothing.
      const failed = show(stored, { error: 'failed' });
      expect(failed).toContain(copy['read.stale']);
      expect(failed).toContain('다시 시도');
      expect(failed).toContain('복습</dt><dd>38<');
      // Changed day, goal or daily settings are a miss: the identity differs.
      for (const other of [planId.replace(day, '2026-12-20'), planId.replace('N3', 'N2'), planId.replace('2027-07-04', '2027-12-05')]) {
        expect(readSummary(stored, summaryId(other, readDaily({}))!)).toBeUndefined();
      }
      expect(show({ ...stored, 'jlpt.words': 20 })).toBe('');
      // Hidden Home shows nothing even with a cached summary.
      expect(show({ ...stored, 'jlpt.showHome': false })).toBe('');
      // Invalid or extended stored summaries are rejected as stale data.
      for (const bad of [{ ...good, started: good.count + 1 }, { ...good, due: -1 }, { ...good, note: 'x' }, { ...good, level: 'N6' }]) {
        expect(show({ [SUMMARY_PREF]: { id, summary: bad } })).toBe('');
      }
      // The write is skipped when the newest prefs already hold this result, so it cannot loop.
      expect(summaryWrite(stored, id, good)).toEqual({});
      expect(summaryWrite({}, id, good)).toEqual(stored);
      expect(summaryWrite(stored, id, { ...good, due: 4 })).toEqual({ [SUMMARY_PREF]: { id, summary: { ...good, due: 4 } } });
    } finally {
      app.prefs = {};
    }
  });

  it('never paints zeros from a failed course or core review read', () => {
    const planId = '1700000000/' + day + '/1/N3/2027-07-04/5/-1';
    const id = summaryId(planId, readDaily({}))!;
    const good = summary(plan);
    const retryCourses = vi.fn();
    const courses = { ...plan, failedCourses: new Set(['N3 어휘']), retryCourses };
    const reviewRetry = vi.fn();
    const partialReviews = targetPlan('N3', DEFAULT_GOAL.examDate, undefined, undefined,
      { ...today.reviews, basic: { due: 0, retry: reviewRetry } });
    const show = (value: typeof plan, prefs: Record<string, unknown> = {}) => {
      app.prefs = prefs;
      vi.mocked(usePlan).mockReturnValue({ id: planId, plan: value, error: undefined, stale: false, retry: vi.fn() });
      return render();
    };
    try {
      for (const partial of [courses, partialReviews]) {
        // Without a cached summary only a retry is shown, never the amounts.
        const bare = show(partial);
        expect(bare).toContain(copy['jlpt.readFailed']);
        expect(bare).toContain('다시 시도');
        expect(bare).not.toContain('오늘 남은 양');
        expect(bare).not.toContain('오늘의 JLPT 시작하기');
        // A matching cached summary stays visible, marked stale, with a retry.
        const cached = show(partial, { [SUMMARY_PREF]: { id, summary: { ...good, words: 7 } } });
        expect(cached).toContain('새 단어</dt><dd>7<');
        expect(cached).toContain(copy['read.stale']);
        expect(cached).toContain('data-stale');
      }
      expect(homeView({ plan: courses, day, retry: vi.fn() }).retry).toBe(retryCourses);
      expect(homeView({ plan: partialReviews, day, retry: vi.fn() }).retry).toBe(reviewRetry);
    } finally {
      app.prefs = {};
    }
  });

  it('rejects mismatched goal fields and never revives legacy amounts after a quota change', () => {
    const planId = '1700000000/' + day + '/1/N3/2027-07-04/5/-1';
    const id = summaryId(planId, DEFAULT_DAILY)!;
    const good = summary(plan);
    for (const bad of [{ level: 'N2' }, { date: '2027-12-05' }, { countdown: 'D-12' }, { status: 'unknown' }]) {
      expect(readSummary({ [SUMMARY_PREF]: { id, summary: { ...good, ...bad } } }, id)).toBeUndefined();
    }
    const changed = { 'jlpt.words': 31 };
    expect(summaryWrite(changed, id, good)).toEqual({});
    const legacy = vi.fn(() => JSON.stringify({ id: planId, summary: good }));
    vi.stubGlobal('window', {});
    vi.stubGlobal('localStorage', { getItem: legacy });
    try {
      vi.mocked(usePlan).mockReturnValue({ id: planId, plan: undefined, error: undefined, stale: false, retry: vi.fn() });
      app.prefs = changed;
      expect(render()).toBe('');
      app.prefs = { [SUMMARY_PREF]: { id: id + '/old', summary: good } };
      expect(render()).toBe('');
      expect(legacy).not.toHaveBeenCalled();
      app.prefs = {};
      expect(render()).toContain('data-stale');
      expect(legacy).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
      app.prefs = {};
    }
  });

  it('keeps the previous summary visible as stale while a reload after study is in flight', () => {
    const planId = '1700000000/' + day + '/1/N3/2027-07-04/5/-1';
    const item = summary(plan);
    const held = { base: heldBase(planId), day, quotas: dailyKey(DEFAULT_DAILY), item };
    const retry = vi.fn();
    expect(homeView({ day, held, retry, daily: { ...DEFAULT_DAILY, words: 31 } }).item).toBeUndefined();
    // Plan id changes with col.mod/usn after a study session. Before and after identity resolves.
    for (const id of [undefined, planId.replace('/5/-1', '/9/-1')]) {
      const view = homeView({ plan: undefined, id, day, held, retry });
      expect(view).toMatchObject({ item, stale: true, busy: true });
      expect(view.retry).toBeUndefined();
    }
    // Another day, goal or collection never borrows it, and a failure or empty collection never holds it.
    for (const id of [planId.replace(day, '2026-12-20'), planId.replace('N3', 'N2'), planId.replace('1700000000', '1800000000')]) {
      expect(homeView({ plan: undefined, id, day, held, retry }).item).toBeUndefined();
    }
    expect(homeView({ plan: undefined, day: '2026-12-20', held, retry }).item).toBeUndefined();
    const failed = homeView({ plan: undefined, error: 'failed', id: planId, day, held, retry });
    expect(failed.item).toBeUndefined();
    expect(failed.retry).toBe(retry);
    expect(homeView({ plan: null, id: planId, day, held, retry }).item).toBeUndefined();
    // A fresh complete plan replaces it.
    expect(homeView({ plan, id: planId, day, held: { ...held, item: { ...item, due: 99 } }, retry })).toMatchObject({ item, stale: false });
  });

  it('explains that goal sync follows the more recently changed collection', () => {
    const html = renderToStaticMarkup(<ToastProvider><SettingsSheet goal={DEFAULT_GOAL} daily={DEFAULT_DAILY}
      close={vi.fn()} /></ToastProvider>);
    expect(html).toContain(copy['jlpt.goalSyncHelp']);
    expect(html).not.toContain('나중에 저장한 설정이 남아요');
  });

  it('shows a single entry with the date, countdown, progress and next activity', () => {
    vi.mocked(usePlan).mockReturnValue({ plan, error: undefined, stale: false, retry: vi.fn() });
    const html = render();
    expect(html.match(/오늘의 JLPT 시작하기/g)).toHaveLength(1);
    for (const text of ['JLPT N3', 'D-197', '2027-07-04', '새 한자', '다음 · N5 어휘', copy['home.jlptPage'], '오늘 남은 양', '복습</dt><dd>38<']) {
      expect(html).toContain(text);
    }
  });

  it('keeps the plan and checklist usable when kanji and questions are unavailable', () => {
    const failed = { ...plan, kanjiError: 'Kanji unavailable' };
    vi.mocked(usePlan).mockReturnValue({ plan: failed, error: undefined, stale: false, retry: vi.fn() });
    const home = render();
    expect(home).toContain('새 한자</dt><dd>–<');
    expect(home).toContain('오늘의 JLPT 시작하기');
    const today = renderToStaticMarkup(<ToastProvider><Today plan={failed} /></ToastProvider>);
    const progress = renderToStaticMarkup(<Progress plan={failed} />);
    expect(today.indexOf('Kanji unavailable')).toBeGreaterThan(today.indexOf('핵심 복습'));
    expect(today).toContain('독해·청해');
    expect(progress).toContain('N3까지의 진도');
    const runner = renderToStaticMarkup(<ToastProvider><QuestionRunner plan={failed} hour={4}
      leave={vi.fn()} retry={vi.fn()} celebration={null} /></ToastProvider>);
    expect(home).not.toContain('다시 시도');
    for (const markup of [today, progress, runner]) {
      expect(markup).toContain('다시 시도');
      expect(markup).not.toContain('문제가 발생했습니다');
    }
  });

  it('offers one retry per screen when the shared journal read fails', () => {
    const retry = vi.fn();
    const failed = { ...plan, retryJournals: retry, retryQuestions: retry };
    vi.mocked(usePlan).mockReturnValue({ plan: failed, error: undefined, stale: false, retry: vi.fn() });
    for (const view of [<JlptView />, <JlptView progress />, <JlptView questions />]) {
      const markup = renderToStaticMarkup(<ToastProvider>{view}</ToastProvider>);
      expect(markup.match(/\bjlpt-retry\b/g)).toHaveLength(1);
      if (!view.props.questions) expect(markup).toContain(copy['jlpt.journalsFailed']);
    }
  });

  it('mounts milestone history on setup and keeps it out of daily and retry preparation', () => {
    const questions = { log: { collection: 'test' } } as NonNullable<import('./usePlan').Plan['questions']>;
    const show = (path?: 'daily' | 'retry') => renderToStaticMarkup(<ToastProvider>
      <QuestionRunner plan={{ ...plan, questions }} path={path} hour={4} retry={vi.fn()} leave={vi.fn()}
        celebration={<span data-history />} />
    </ToastProvider>);
    expect(show()).toContain('data-history');
    for (const path of ['daily', 'retry'] as const) expect(show(path)).not.toContain('data-history');
  });

  it('does not restart history reads when preparation times out and the retry button returns', () => {
    const show = (state: Parameters<typeof SetupAction>[0]['state']) => renderToStaticMarkup(
      <SetupAction state={state} mode="practice" begin={vi.fn()}><span data-history /></SetupAction>);
    expect(show('busy')).not.toContain('data-history');
    const failed = show({ text: 'timeout', failed: true });
    expect(failed).toContain(copy['read.retry']);
    expect(failed).not.toContain('disabled');
    expect(failed).not.toContain('data-history');
    expect(show({ text: 'empty' })).toContain('data-history');
  });

  it('discloses mixed study on the main button and keeps failed review rows local', () => {
    const reviews = {
      words: { due: 3, target: { deckId: 1, label: 'N5 어휘', mixed: true } },
      basic: { due: 0, retry: vi.fn() }, book: { due: 10, later: 10 },
      grammar: { due: 6, target: { deckId: 2, label: 'N5 기본 문법', level: 'N5', mixed: false } },
      audio: { due: 50, target: { deckId: 3, label: '음성', mixed: false } },
    };
    const partial = targetPlan('N3', DEFAULT_GOAL.examDate, undefined, undefined, reviews);
    const html = renderToStaticMarkup(<ToastProvider><Today plan={partial} /></ToastProvider>);
    expect(html).not.toContain('class="amgi-btn amgi-btn-blue"');
    for (const text of ['복습 29장+', 'N5 어휘 · 다른 복습 포함', '기초 한자 복습을 불러오지 못했어요.',
      '상용 한자', 'N5 기본 문법', '<summary>시간 날 때 (선택) 50장', '음성 복습 시작']) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain('핵심 복습 · 완료');
    // One in the failed row, one where the start button belongs.
    expect(html.match(/다시 시도/g)).toHaveLength(2);
    expect(html).toContain('오늘 분량 일부를 불러오지 못했어요.');
  });

  it('offers a red from Today on either side of its timer without a per-deck launch', () => {
    const tree = { deckId: 7, children: [], reviewCount: 0, learnCount: 1, intradayLearning: 1,
      newCount: 0 } as unknown as DeckTreeNode;
    const later = Math.floor(Date.now() / 1000) + 60;
    for (const due of [0, 1]) {
      const rows = reviewRows(tree, [['7', 'words', 'N5', 0, due, 1 - due, 0, 0, due ? null : later, 0, 0, `100:${later}`]], 'N3', () => 1);
      const plan = targetPlan('N3', DEFAULT_GOAL.examDate, undefined, undefined, rows);
      const boundary = reviewBoundary(rows, 7);
      const today = renderToStaticMarkup(<ToastProvider><Today plan={plan} /></ToastProvider>);
      const end = renderToStaticMarkup(<EndActions deckId={7} atNew={false} leave={vi.fn()} start={vi.fn()}
        retry={vi.fn()} result={{ ...boundary, cutoff: Infinity, work: undefined }} />);
      expect(today).not.toContain('aria-label="N5 어휘 복습 시작"');
      expect(today).toContain('복습 1장');
      expect(today.match(/amgi-btn-blue/g)).toHaveLength(1);
      expect(end.includes('다음 복습 · N5 어휘 1장')).toBe(!!due);
      expect(plan.reviews.target?.deckId).toBe(due ? 7 : undefined);
      expect(boundary.target?.deckId).toBe(due ? 7 : undefined);
    }
  });

  it('keeps optional totals and rows stable while the review link becomes eligible', () => {
    for (const due of [0, 1]) {
      const step = { label: '음성', deckId: 5, due, later: 1 - due, mixed: false };
      const audio = { due, steps: [step], target: due ? step : undefined };
      const html = renderToStaticMarkup(<ToastProvider><Today plan={targetPlan('N3', undefined, undefined, undefined, { audio })} /></ToastProvider>);
      expect(html).toContain('시간 날 때 (선택) 1장');
      expect(html).toContain('음성</span><strong>1장</strong>');
      expect(html.includes('음성 복습 시작')).toBe(!!due);
    }
  });

  it('offers Today for words without kanji and reserves retry for a failed quota read', async () => {
    const start = new Date(day + 'T04:00:00').getTime();
    const read = optionalRead(s => dailyKanji({} as DeckTreeNode, day,
      { start, cutoff: start / 1000 + 86400, today: 1 }, 'N3', s));
    const spy = vi.spyOn(fields, 'rows').mockResolvedValueOnce([]).mockRejectedValueOnce(Error('quota'));
    try {
      const base = targetPlan('N3', undefined, undefined, undefined, {});
      const show = () => {
        const { pending, failed } = read.get();
        return renderToStaticMarkup(<ToastProvider><Today plan={{ ...base, kanjiPending: pending, kanjiError: failed ? 'retry' : undefined,
          words: { ...base.words, target: { deckId: 9, label: 'W', newCount: 1, uncapped: 1 } } }} /></ToastProvider>);
      };
      expect(show()).toMatch(/amgi-btn-blue" disabled="">오늘 분량 불러오는 중</);
      await read.load();
      expect(show()).not.toContain('불러오는 중');
      expect(show()).toContain('오늘 공부');
      expect(show()).toContain('amgi-btn-blue');
      expect(show()).not.toContain('data-course="새 한자"');
      await read.refresh();
      expect(show()).not.toContain('amgi-btn-blue');
      expect(show()).toContain('retry');
    } finally { spy.mockRestore(); }
  });

  it('offers resume before related words load and keeps it on enrichment failure', async () => {
    const tree = { deckId: 7, children: [], newCount: 1, newUncapped: 1 } as unknown as DeckTreeNode;
    const start = new Date(day + 'T04:00:00').getTime();
    const spy = vi.spyOn(fields, 'rows').mockResolvedValueOnce([
      ['JLPT 기초한자', '例', '7', 1, 1, 0, start + 1000],
      ['JLPT 기초한자', '字', '7', 0, 0, 0, null],
    ]).mockRejectedValueOnce(Error('enrichment'));
    try {
      const quota = await dailyKanji(tree, day, { start, cutoff: start / 1000 + 86400, today: 1 },
        'N3', new AbortController().signal);
      const show = () => renderToStaticMarkup(<ToastProvider><Today plan={targetPlan('N3', undefined, quota!, undefined, {})} /></ToastProvider>);
      expect(spy).toHaveBeenCalledOnce();
      expect(show()).toContain('오늘 공부 이어하기');
      await quota!.enrichment!.load();
      expect(quota!.enrichment!.get().failed).toBe(true);
      expect(show()).toContain('오늘 공부 이어하기');
    } finally { spy.mockRestore(); }
  });

  it('keeps a completed kanji sitting checked when the previous volume has pending learning', () => {
    const kanji = {
      stats: { total: 60, started: 30, remaining: 30, missing: 0, recent: 30, bookRemaining: 30,
        basic: 30, basicStarted: 30, allStarted: 30, next: undefined },
      history: { counts: [30, 0, 0, 0, 0, 0, 0], oldest: 0, carried: 0 },
      introduced: 30, related: [], upcoming: 0, query: '',
      target: { deckId: 5, label: 'B', newCount: 30, uncapped: 30 },
    };
    const finished = targetPlan('N3', DEFAULT_GOAL.examDate, kanji, undefined, {});
    const pending = targetPlan('N3', DEFAULT_GOAL.examDate, kanji, undefined,
      { basic: { due: 0, later: 2, steps: [{ label: 'A', deckId: 4, due: 0, later: 2 }] } });
    expect(pending.kanji?.done).toBe(true);
    expect(pending.done).toBe(finished.done);
    expect(summary(pending)).toEqual({ ...summary(finished), due: 2 });
    const html = renderToStaticMarkup(<ToastProvider><Today plan={pending} /></ToastProvider>);
    expect(html).toContain('복습 2장');
    expect(html).toContain('새 한자 더 공부하기 · 30자');
    expect(html.split('data-course="새 한자"')[1].split('</li>')[0]).toContain('is-done');
  });

  it('joins the kanji budget fragments with and without remaining question time', () => {
    const kanji = {
      stats: { total: 60, started: 0, remaining: 60, missing: 0, recent: 0, bookRemaining: 0,
        basic: 60, basicStarted: 0, allStarted: 0, next: undefined },
      history: { counts: [0, 0, 0, 0, 0, 0, 0], oldest: 0, carried: 0 },
      introduced: 0, related: [], upcoming: 0, query: 'test',
      target: { deckId: 1, label: 'test', newCount: 30, uncapped: 60 },
    };
    for (const slot of [undefined, questionSlot([], day)]) {
      const withKanji = targetPlan('N3', DEFAULT_GOAL.examDate, kanji, slot);
      const html = renderToStaticMarkup(<PaceSummary plan={withKanji} amounts={{ kanji: 27, words: 5, grammar: 1 }}>{null}</PaceSummary>);
      expect(html).toContain('<dd>27<span>자');
      expect(html).toContain(slot ? '잡은 시간에 남은 덱 문제 시간을 더했어요.' : '잡은 시간이에요.');
    }
  });

  it('never pairs a delayed forecast with advice to stop and never marks untouched levels done', () => {
    const reviews = { words: { due: 90, steps: [{label:'N5 어휘',due:0,finished:1},
      {label:'N4 어휘',due:90},{label:'N3 어휘',due:0}],target:{ deckId:3,label:'N4 어휘',due:90,mixed:false } } };
    const late = targetPlan('N3','2027-02-15',undefined,undefined,reviews);
    const html = renderToStaticMarkup(<ToastProvider><Today plan={late} /></ToastProvider>);
    expect(html).toContain('지연');
    expect(html).toContain('복습 90장');
    expect(html).not.toContain('여유 있을 때');
    expect(html).not.toContain('jlpt-stop');
    expect(html).not.toContain('N3 어휘</span><strong>완료');
    expect(html).toContain('N5 어휘</span><strong>완료');
  });

  it('extends the title, started bar, quota and status with the chosen level and deadline', () => {
    for (const [level, start, total, quota] of [['N3', 150, 1050, 30], ['N2', 200, 1400, 40], ['N1', 250, 1750, 50]] as const) {
      const next = targetPlan(level, '2027-02-15');
      vi.mocked(usePlan).mockReturnValue({ plan: next, error: undefined, stale: false, retry: vi.fn() });
      const html = render();
      expect(html).toContain('JLPT ' + level);
      expect(html).toContain(`aria-valuenow="${start}" aria-valuemax="${total}"`);
      expect(html).toContain('지연');
      expect(next.words.limit).toBe(quota);
    }
    const later = targetPlan('N1', '2028-02-15');
    expect(later.words.limit).toBe(16);
    expect(later.pace.status).toBe('순조로움');
  });
});

it('counts for Home only what today asks for while the reviews are split', () => {
  const node = (deckId: number, reviewCount: number, newCount: number, children: unknown[] = []) =>
    ({ deckId, reviewCount, newCount, learnCount: 0, children });
  const target = (deckId: number) => ({ deckId, label: 'N', newCount: 20, uncapped: 50, available: 50 });
  const rows = (...greens: [number, number][]) => ({ words: { due: 0, steps: greens.map(([deckId, due]) => ({ deckId, label: 'N', due, greens: due, reds: [] })) } });
  const plan = (backlog: object, left: object, total: number) => ({ ...targetPlan('N3'), reviews: { total, rows: left }, backlog,
    portion: { size: 100, goal: 100, done: 0, rest: 1, limited: 0, held: [2] }, words: { targets: [target(2)] }, grammar: { targets: [target(3)] } }) as never;
  // The parent lets 20 of its 40 new cards through. Deck 5 is not a part of JLPT.
  const tree = node(0, 0, 0, [node(1, 592, 20, [node(2, 592, 20), node(3, 0, 20)]), node(5, 7, 9)]) as never;
  // 592 + 20 + 7 + 9 are due in all, and 100 + 7 + 9 are left for today.
  expect(withKanji(plan(rows([2, 592]), rows([2, 100]), 100), undefined, undefined, tree).portion).toBe(628 - 116);
  // A limit of the parent shows 100 of 300. What it hides already is never taken from another deck.
  const limited = node(0, 0, 0, [node(1, 100, 0, [node(2, 200, 0), node(3, 100, 0)]), node(5, 48, 0)]) as never;
  expect(withKanji(plan(rows([2, 200], [3, 100]), rows([2, 0], [3, 0]), 0), undefined, undefined, limited).portion).toBe(100);
});
