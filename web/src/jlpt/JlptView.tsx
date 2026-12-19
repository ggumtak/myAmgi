import { useEffect, useState } from 'react';
import { getPreferences } from '../anki/tools';
import { studyDayKey } from '../components/decks/deckListLogic';
import { useStudyRollover } from '../components/stats/useStudyRollover';
import { useApp } from '../context/AppContext';
import { EmptyState, ErrorState, getHomeStreak, IconArrowLeft, IconSettings, LoadingState } from '../ui';
import { Exam } from './Exam';
import { MockCard } from './MockCard';
import './companion.css';
import { InlineRetry } from './InlineRetry';
import { MilestoneHistory, useMilestones } from './Milestones';
import { QuestionAccuracy, RetryEntry } from './questions/QuestionAccuracy';
import { QuestionRunner } from './questions/QuestionRunner';
import { Progress } from './Progress';
import { SettingsSheet } from './SettingsSheet';
import { Today } from './Today';
import { usePlan } from './usePlan';
import './jlpt.css';

const sections = ['오늘', '진도', '실전'] as const;

export default function JlptView({ questions = false, practice }: { questions?: boolean; practice?: 'daily' | 'retry' }) {
  const { collectionVersion, goBack, navigate } = useApp();
  const [section, setSection] = useState<typeof sections[number]>('오늘');
  const [settings, setSettings] = useState(false);
  const [hour, setHour] = useState(() => getHomeStreak()?.rolloverHour);
  const [now, setNow] = useState(() => new Date());
  useStudyRollover(hour, () => setNow(new Date()));
  useEffect(() => {
    const controller = new AbortController();
    // Direct links have no home statistics. A sync can change the rollover time.
    void Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return getPreferences(controller.signal);
    }).then(prefs => {
      if (!controller.signal.aborted) setHour(prefs.scheduling?.rollover ?? 4);
    }).catch(() => { if (!controller.signal.aborted) setHour(h => h ?? 4); });
    return () => controller.abort();
  }, [collectionVersion]);

  const { plan, error, retry } = usePlan(hour === undefined ? '' : studyDayKey(now, hour), undefined, questions ? '문제' : section);
  const { history, celebration } = useMilestones(plan, plan?.attempts ?? [], (questions || section === '진도') && !!plan && !plan.questionsPending && !plan.kanjiPending
    && !!(plan.practice || plan.retryPractice) && !!(plan.mock || plan.retryMock));
  const leave = () => goBack(questions ? '#/jlpt' : '#/decks');
  const questionRetry = plan && !plan.questionsPending && ((!plan.questions && !plan.previewReady) || plan.questions?.partial)
    ? <InlineRetry message="덱 문제를 다 불러오지 못했어요." retry={plan.retryQuestions} /> : null;
  return (
    <div className="jlpt-page tabular">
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
        {questions ? <QuestionRunner path={practice} plan={plan} hour={hour ?? 4} error={error} retry={retry}
          leave={leave} celebration={celebration} />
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
              {(plan.practice?.restored || plan.mock?.restored) && (
                <div className="jlpt-muted" role="status">이 기기의 기록을 복원했어요. 여기서 한 번 더 동기화한 뒤 다른 기기에서도 동기화해 주세요.</div>
              )}
              {section === '오늘' && <button type="button" className="amgi-btn amgi-btn-ghost jlpt-edit-goal"
                onClick={() => setSettings(true)}>목표 {plan.goal.level} · {plan.goal.examDate} <IconSettings size={16} /></button>}
              {section === '오늘' && <Today plan={plan} questionRetry={questionRetry} />}
              {section === '진도' && <Progress plan={plan} />}
              {section === '진도' && questionRetry}
              {section === '진도' && plan.questions && <QuestionAccuracy plan={plan} />}
              {section === '진도' && <MilestoneHistory history={history} />}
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
  );
}
