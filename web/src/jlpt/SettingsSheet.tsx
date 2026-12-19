import { useState, type FormEvent } from 'react';
import { useApp } from '../context/AppContext';
import { SheetOrDialog, Switch, useToast } from '../ui';
import { dailyFields, dailyPatch, LEVELS, saveGoal, type DailySettings, type Goal, type Level } from './settings';

interface Props {
  goal: Goal;
  daily: DailySettings;
  close: () => void;
}

export function SettingsSheet({ goal, daily, close }: Props) {
  const { bumpCollection, setPrefs } = useApp();
  const { showToast } = useToast();
  const [showHome, setShowHome] = useState(daily.showHome);
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const fields = new FormData(event.currentTarget);
    const next = { ...daily, showHome };
    for (const { key } of dailyFields) next[key] = Number(fields.get(key));
    const patch = dailyPatch(daily, next);
    setSaving(true);
    try {
      if (Object.keys(patch).length && !await setPrefs(patch)) return;
      const changed = await saveGoal(goal, {
        level: fields.get('level') as Level, examDate: String(fields.get('examDate')),
      });
      if (changed) bumpCollection();
      close();
    } catch {
      showToast('목표 등급과 시험일을 저장하지 못했어요. 다시 시도해 주세요.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SheetOrDialog open title="JLPT 설정" onClose={close} dismissible={!saving}
      footer={<button type="submit" form="jlpt-settings" className="amgi-btn amgi-btn-primary" disabled={saving}>
        {saving ? '저장 중…' : '저장'}
      </button>}>
      <form className="jlpt-section jlpt-form" id="jlpt-settings" onSubmit={save}>
        <div className="jlpt-fields jlpt-goal-fields">
          <label>목표 등급
            <select className="amgi-select" name="level" defaultValue={goal.level}>
              {LEVELS.map(level => <option key={level}>{level}</option>)}
            </select>
          </label>
          <label>목표일 (시험일)
            <input className="amgi-input" name="examDate" type="date" required defaultValue={goal.examDate}
              min="0001-01-01" max="9999-12-31" />
          </label>
        </div>
        <div className="jlpt-muted">등급과 목표일은 AnkiWeb으로 동기화해요. 두 기기에서 바꾸면 마지막 설정이 남아요.</div>
        <h3 className="jlpt-title">이 기기에서만</h3>
        <div className="jlpt-muted">남은 분량을 복습 기간 전까지 나눠서 매일 다시 계산해요. 하루 최소량보다 많을 수 있어요.</div>
        <div className="jlpt-fields">
          {dailyFields.map(({ label, key, min, max }) => (
            <label key={key}>{label}
              <input className="amgi-input" name={key} type="number" inputMode="numeric" required
                min={min} max={max} defaultValue={daily[key]} />
            </label>
          ))}
        </div>
        <div className="jlpt-muted">최소량을 0으로 두면 필요한 분량만 추천해요. 복습 기간에는 새 학습을 쉬고 덱 한도는 그대로 둬요.</div>
        <div className="jlpt-line">
          <label htmlFor="jlpt-show-home">학습 홈에 오늘의 JLPT 표시</label>
          <Switch id="jlpt-show-home" checked={showHome} onChange={setShowHome} />
        </div>
        {!showHome && <div className="jlpt-muted">설정 › 학습에서 다시 켤 수 있어요.</div>}
      </form>
    </SheetOrDialog>
  );
}
