import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getPreferences } from '../anki/tools';
import { studyDayKey } from '../components/decks/deckListLogic';
import { useStudyRollover } from '../components/stats/useStudyRollover';
import { useApp } from '../context/AppContext';
import { EmptyState, ErrorState, getHomeStreak, IconArrowLeft, IconSettings, LoadingState } from '../ui';
import { Ear } from './Ear';
import { KanjiProvider } from './KanjiSheet';
import { Readiness } from './Readiness';
import { Exam } from './Exam';
import { MockCard } from './MockCard';
import './companion.css';
import { InlineRetry } from './InlineRetry';
import { optionalDeadline } from './optionalRead';
import { copy } from '../copy/remaining';
import { completeHistory } from './milestoneLogic';
import { MilestoneHistory, useMilestones } from './Milestones';
import { QuestionAccuracy, RetryEntry } from './questions/QuestionAccuracy';
import { QuestionRunner } from './questions/QuestionRunner';
import { Progress } from './Progress';
import { SettingsSheet } from './SettingsSheet';
import { useStartOnce } from './startOnce';
import { Today } from './Today';
import { aheadHour, recentPlanHour, usePlan, type Plan } from './usePlan';
import { useSteadyTaps } from '../ui/useSteadyTaps';
import './jlpt.css';

const sections = ['오늘', '진도', '실전'] as const;

// Mount the history reader with the setup or results, never with set preparation.
function RunnerCelebration({ plan }: { plan: Plan }) {
  return useMilestones(plan, plan.attempts, true).celebration;
}

export default function JlptView({ questions = false, practice, progress }: { progress?: boolean; questions?: boolean; practice?: 'daily' | 'retry' }) {
  const { collectionVersion, goBack, navigate, registerBackHandler } = useApp();
  const [section, setSection] = useState<typeof sections[number]>(progress ? sections[1] : sections[0]);
  const [settings, setSettings] = useState(false);
  const [hour, setHour] = useState(() => getHomeStreak()?.rolloverHour);
  const [now, setNow] = useState(() => new Date());
  useStudyRollover(hour, () => setNow(new Date()));
  useEffect(() => {
    const known = recentPlanHour(collectionVersion, getHomeStreak());
    if (known !== undefined) {
      setHour(known);
      return;
    }
    const controller = new AbortController();
    // Direct links have no home statistics. A sync can change the rollover time.
    void Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return aheadHour(collectionVersion);
    }).then(async known => {
      controller.signal.throwIfAborted();
      const hour = known ?? (await optionalDeadline(s => getPreferences(s), controller.signal)).scheduling?.rollover ?? 4;
      if (!controller.signal.aborted) setHour(hour);
    }).catch(() => { if (!controller.signal.aborted) setHour(h => h ?? 4); });
    return () => controller.abort();
  }, [collectionVersion]);

  const { plan, error, stale, refreshing, retry, retryClock } = usePlan(hour === undefined ? '' : studyDayKey(now, hour), undefined, questions ? '문제' : section);
  const start = useStartOnce(!!error || stale || plan === null);
  // The questions can be opened over it, from the command palette.
  const covered = start.covered && !questions;
  // The second half of a double tap on Home must not press a button that just appeared here.
  const page = useRef<HTMLDivElement | null>(null);
  // Only the first plan of a visit counts, never a refresh, a question set or the way back from one.
  const [guard, setGuard] = useState<'wait' | 'on' | 'off'>(questions ? 'off' : 'wait');
  if (questions && guard !== 'off') setGuard('off');
  else if (plan && !covered && guard === 'wait') setGuard('on');
  useSteadyTaps(page, guard);
  const { history, celebration, retry: retryHistory } = useMilestones(plan, plan?.attempts ?? [],
    !refreshing && !questions && section === '진도' && !!plan && completeHistory(plan));
  // Back from a tab opened here goes to 오늘 first. A link straight to 진도 goes back to where it came from.
  const nested = !questions && !progress && section !== '오늘';
  useEffect(() => {
    if (!nested) return;
    return registerBackHandler(() => {
      setSection('오늘');
      page.current?.closest('.amgi-main')?.scrollTo(0, 0);
      return true;
    });
  }, [nested, registerBackHandler]);
  const leave = () => goBack(questions ? '#/jlpt' : '#/decks');
  const questionRetry = plan && !plan.retryJournals && !plan.questionsPending && ((!plan.questions && !plan.previewReady) || plan.questions?.partial)
    ? <InlineRetry message="덱 문제를 다 불러오지 못했어요." retry={plan.retryQuestions} /> : null;
  return (
    <KanjiProvider level={plan?.goal.level ?? 'N3'}>
    {/* Going straight to the cards: this page only shows itself when that start is given up. */}
    {covered && createPortal(
      <div className="amgi-study-wait">
        <button type="button" className="amgi-btn amgi-btn-ghost amgi-btn-icon" aria-label="뒤로 가기" onClick={leave}>
          <IconArrowLeft />
        </button>
        <LoadingState fill />
      </div>, document.body)}
    <div ref={page} className="jlpt-page tabular" inert={covered} onClick={e => {
      // Whoever opens or writes something here is no longer waiting for it to start. Sheets bubble up to here too.
      if ((start.on || start.skill || start.drill) && (e.target as Element).closest('button, a, summary, label, input, select, textarea')) start.cancel();
    }}>
      <header className="amgi-topbar has-back jlpt-bar">
        <button className="amgi-btn amgi-btn-icon" aria-label="뒤로 가기" onClick={leave}>
          <IconArrowLeft />
        </button>
        <div className="jlpt-line jlpt-heading">
          <h1 className="jlpt-title">{questions ? '덱 문제' : 'JLPT ' + (plan?.goal.level ?? '')}</h1>
          {plan && !questions && <strong className="jlpt-day">{plan.time.dDay}</strong>}
        </div>
        {plan && !questions && (
          <button className="amgi-btn amgi-btn-icon" aria-label="JLPT 설정" onClick={() => setSettings(true)}>
            <IconSettings />
          </button>
        )}
      </header>
      <div className="jlpt-content jlpt-section">
        {stale && <InlineRetry message={copy['read.stale']} retry={retry} />}
        {retryClock && <InlineRetry message={copy['jlpt.clockSaveFailed']} retry={retryClock} />}
        {questions ? <QuestionRunner key={practice ?? 'setup'} path={practice} plan={plan} hour={hour ?? 4} error={error}
          retry={retry} leave={leave} celebration={!refreshing && plan && completeHistory(plan) && <RunnerCelebration plan={plan} />} />
          : error ? <ErrorState message={error} onRetry={retry} />
          : plan === undefined ? <LoadingState />
          : !plan ? <EmptyState title="JLPT 자료가 없어요" body="등급별 JLPT MAX덱을 추가하면 학습을 시작할 수 있어요." />
          : (
            <>
              <div className="amgi-seg amgi-seg-block" role="group" aria-label="JLPT 학습 메뉴">
                {sections.map(name => (
                  <button key={name} type="button" aria-pressed={name === section}
                    onClick={() => setSection(name)}>{name}</button>
                ))}
              </div>
              {plan.retryJournals && <InlineRetry message={copy['jlpt.journalsFailed']} retry={plan.retryJournals} />}
              {(plan.questionsRestored || plan.practice?.restored || plan.mock?.restored) && (
                <div className="jlpt-muted" role="status">이 기기의 기록을 복원했어요. 여기서 한 번 더 동기화한 뒤 다른 기기에서도 동기화해 주세요.</div>
              )}
              {section === '오늘' && <div className="jlpt-muted jlpt-goal">목표 {plan.goal.level} · {plan.goal.examDate}</div>}
              {section === '오늘' && <Today plan={plan} questionRetry={questionRetry} stale={stale ? retry : undefined} start={start} refreshing={refreshing} />}
              {section === '진도' && <Readiness plan={plan} open={exam => setSection(exam ? sections[2] : sections[0])} />}
              {section === '진도' && <Progress plan={plan} />}
              {section === '진도' && questionRetry}
              {section === '진도' && plan.questions && <QuestionAccuracy plan={plan} />}
              {section === '진도' && <MilestoneHistory history={history} retry={retryHistory} />}
              {section === '실전' && <Ear level={plan.goal.level} />}
              {section === '실전' && <MockCard plan={plan} />}
              {section === '실전' && questionRetry}
              {section === '실전' && plan.questions && <RetryEntry plan={plan}
                start={() => navigate('#/jlpt/questions?set=retry')} />}
              {section === '실전' && <Exam level={plan.goal.level} today={plan.day} examDate={plan.goal.examDate}
                onStart={plan.questions?.ids.length ? () => navigate('#/jlpt/questions') : undefined} />}
              {celebration}
              {settings && <SettingsSheet goal={plan.goal} daily={plan.daily} close={() => setSettings(false)} />}
            </>
          )}
      </div>
    </div>
    </KanjiProvider>
  );
}
