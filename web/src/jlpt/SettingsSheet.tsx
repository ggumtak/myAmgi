import { useState, type FormEvent } from 'react';
import { useApp } from '../context/AppContext';
import { SheetOrDialog, Switch, useToast } from '../ui';
import { sittingSize } from './plan';
import { waitingSave } from '../context/waitingSaves';
import { copy } from '../copy/remaining';
import { dailyFields, dailyPatch, LEVELS, openGoalDraft, saveSettings, syncGoalDraft, type DailySettings, type Goal } from './settings';

interface Props {
  goal: Goal;
  daily: DailySettings;
  close: () => void;
}

export function SettingsSheet({ goal, daily, close }: Props) {
  const { bumpCollection, setPrefs } = useApp();
  const { showToast } = useToast();
  const [draft, setDraft] = useState(() => openGoalDraft(goal));
  // A goal that syncs in while the sheet is open refreshes the fields unless the user already edited them.
  const synced = syncGoalDraft(draft, goal);
  if (synced !== draft) setDraft(synced);
  const { level, examDate } = synced;
  // An unrelated prefs response may bring a newer pace while the form is open.
  // Track edits only, including an empty number input while the user types.
  const [inputs, setInputs] = useState<Partial<Record<typeof dailyFields[number]['key'], string>>>({});
  const [homeEdit, setHomeEdit] = useState<boolean>();
  const showHome = homeEdit ?? daily.showHome;
  const weekly = Number(inputs.kanjiWeekly ?? daily.kanjiWeekly);
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const next: Partial<DailySettings> = { showHome: homeEdit };
    for (const { key } of dailyFields) if (inputs[key] !== undefined) next[key] = Number(inputs[key]);
    const patch = dailyPatch(daily, next);
    setSaving(true);
    try {
      const saved = await waitingSave(saveSettings(goal, { level, examDate },
        patch, bumpCollection, setPrefs, synced.opened));
      if (saved) {
        showToast(copy['jlpt.settingsSaved'], 'success');
        close();
      }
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
      <form className="jlpt-section jlpt-form" id="jlpt-settings" onSubmit={save}
        onKeyDown={event => {
          if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
        }}>
        <div className="jlpt-section">
          <div>
            <div>목표 등급</div>
            <div className="amgi-seg amgi-seg-block" role="group" aria-label="목표 등급">
              {LEVELS.map(value => <button key={value} type="button" disabled={saving} aria-pressed={value === level}
                onClick={() => setDraft(d => ({ ...d, level: value }))}>{value}</button>)}
            </div>
            {goal.level !== level && <strong role="status">{goal.level} → {level} · 저장하면 목표가 바뀌어요.</strong>}
          </div>
          <label>목표일 (시험일)
            <input className="amgi-input" name="examDate" type="date" required disabled={saving} value={examDate}
              onChange={e => { const value = e.currentTarget.value; setDraft(d => ({ ...d, examDate: value })); }}
              min="0001-01-01" max="9999-12-31" />
          </label>
        </div>
        <div className="jlpt-muted">{copy['jlpt.goalSyncHelp']}</div>
        <h3 className="jlpt-title">이 기기 설정</h3>
        <div className="jlpt-muted">{copy['jlpt.settingsDevice']}</div>
        <div className="jlpt-muted">단어와 문법은 하루 최소량이에요. 목표까지 필요한 양이 더 많으면 그만큼 추천해요. 한자는 복습 기간에도 계속해요.</div>
        <div className="jlpt-fields">
          {dailyFields.map(({ label, key, min, max }) => (
            <label key={key}>{label}
              <input className="amgi-input" name={key} type="number" inputMode="numeric" required
                min={min} max={max} disabled={saving} value={inputs[key] ?? daily[key]}
                onChange={event => {
                  const { value, valueAsNumber } = event.currentTarget;
                  setInputs(old => ({ ...old, [key]: valueAsNumber === daily[key] ? undefined : value }));
                }} />
              {key === 'kanjiWeekly' && weekly > 0 && weekly <= max && (
                <span className="jlpt-muted" aria-live="polite">이틀에 한 번 {sittingSize(weekly)}자씩</span>
              )}
            </label>
          ))}
        </div>
        <div className="jlpt-muted">{copy['jlpt.portion.help']}</div>
        <div className="jlpt-muted">단어·문법 최소량이 0이면 필요한 양만 추천해요. 덱 한도는 바뀌지 않아요.</div>
        <div className="jlpt-line">
          <label htmlFor="jlpt-show-home">학습 홈에 오늘의 JLPT 표시</label>
          <Switch id="jlpt-show-home" checked={showHome} disabled={saving}
            onChange={value => setHomeEdit(value === daily.showHome ? undefined : value)} />
        </div>
        {!showHome && <div className="jlpt-muted">설정 › 학습에서 다시 켤 수 있어요.</div>}
      </form>
    </SheetOrDialog>
  );
}
