import { useEffect, useState } from 'react';
import { getPreferences } from '../anki/tools';
import { studyDayKey } from '../components/decks/deckListLogic';
import { useStudyRollover } from '../components/stats/useStudyRollover';
import { useApp } from '../context/AppContext';
import { EmptyState, ErrorState, getHomeStreak, IconArrowLeft, IconSettings, LoadingState } from '../ui';
import { Exam } from './Exam';
import { Progress } from './Progress';
import { SettingsSheet } from './SettingsSheet';
import { Today } from './Today';
import { usePlan } from './usePlan';
import './jlpt.css';

const sections = ['오늘', '진도', '실전'] as const;

export default function JlptView() {
  const { collectionVersion, goBack } = useApp();
  const [section, setSection] = useState<typeof sections[number]>('오늘');
  const [settings, setSettings] = useState(false);
  const [hour, setHour] = useState(() => getHomeStreak()?.rolloverHour);
  const [now, setNow] = useState(() => new Date());
  useStudyRollover(hour, () => setNow(new Date()));
  useEffect(() => {
    let active = true;
    // Direct links have no home statistics. A sync can change the rollover time.
    void getPreferences().then(prefs => {
      if (active) setHour(prefs.scheduling?.rollover ?? 4);
    }).catch(() => { if (active) setHour(h => h ?? 4); });
    return () => { active = false; };
  }, [collectionVersion]);

  const { plan, error, retry } = usePlan(hour === undefined ? '' : studyDayKey(now, hour));
  return (
    <div className="jlpt-page tabular">
      <header className="amgi-topbar has-back jlpt-bar">
        <button className="amgi-btn amgi-btn-icon" aria-label="뒤로 가기" onClick={() => goBack('#/decks')}>
          <IconArrowLeft />
        </button>
        <div className="jlpt-line jlpt-heading">
          <h1 className="jlpt-title">JLPT {plan?.goal.level}</h1>
          {plan && <strong className="jlpt-day">{plan.time.dDay}</strong>}
        </div>
        {plan && (
          <button className="amgi-btn amgi-btn-icon" aria-label="JLPT 설정" onClick={() => setSettings(true)}>
            <IconSettings />
          </button>
        )}
      </header>
      <div className="jlpt-content jlpt-section">
        {error ? <ErrorState message={error} onRetry={retry} />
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
              {section === '오늘' && <Today plan={plan} />}
              {section === '진도' && <Progress plan={plan} />}
              {section === '실전' && <Exam level={plan.goal.level} today={plan.day} examDate={plan.goal.examDate} />}
              {settings && <SettingsSheet goal={plan.goal} daily={plan.daily} close={() => setSettings(false)} />}
            </>
          )}
      </div>
    </div>
  );
}
