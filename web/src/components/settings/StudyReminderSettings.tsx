import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { host, type ReminderStatus } from '../../host';
import { SectionCard, SettingRow, Switch, useToast } from '../../ui';

/** Older APKs can still receive the web bundle. Only show controls when the host advertises them. */
export function StudyReminderSettings() {
  const { info } = useApp();
  return info?.studyReminders ? <ReminderControls /> : null;
}

function ReminderControls() {
  const [status, setStatus] = useState<ReminderStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const { showToast } = useToast();
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    try {
      const result = await host.reminderStatus();
      if (id === request.current) {
        setStatus(result);
        setFailed(false);
      }
    } catch {
      if (id === request.current) setFailed(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
    window.addEventListener('amgi-reminder-change', refresh);
    return () => {
      request.current++;
      window.removeEventListener('amgi-reminder-change', refresh);
    };
  }, [refresh]);

  const save = async (enabled: boolean, minuteOfDay: number) => {
    const id = ++request.current;
    setBusy(true);
    try {
      const result = await host.setReminder(enabled, minuteOfDay);
      if (id === request.current) setStatus(result);
    } catch {
      showToast('학습 알림을 저장하지 못했어요. 다시 시도해 주세요.', 'error');
      void refresh();
    } finally {
      setBusy(false);
    }
  };

  if (failed) {
    return (
      <button type="button" className="amgi-btn amgi-btn-secondary" onClick={refresh}>
        학습 알림 설정 다시 불러오기
      </button>
    );
  }
  if (!status) return null;
  const time = [Math.floor(status.minuteOfDay / 60), status.minuteOfDay % 60]
    .map((value) => String(value).padStart(2, '0')).join(':');

  return (
    <SectionCard title="학습 알림">
      <SettingRow
        label="아직 학습하지 않은 날만"
        htmlFor="daily-reminder"
        description="예정된 카드가 있고 한 장도 풀지 않았다면 하루 한 번 알려드려요."
        control={
          <Switch
            id="daily-reminder"
            aria-label="학습 알림"
            checked={status.enabled}
            disabled={busy}
            onChange={(enabled) => void save(enabled, status.minuteOfDay)}
          />
        }
      />
      {status.enabled && (
        <>
          <SettingRow
            label="알림 시간"
            htmlFor="reminder-time"
            description="기기 절전 설정에 따라 조금 늦을 수 있어요."
            control={
              <input
                id="reminder-time"
                className="amgi-input amgi-reminder-time"
                type="time"
                required
                value={time}
                disabled={busy}
                onChange={(event) => {
                  const value = event.currentTarget.valueAsNumber;
                  if (Number.isFinite(value)) void save(true, value / 60000);
                }}
              />
            }
          />
          {!status.allowed && (
            <SettingRow
              label="기기에서 알림이 차단됐어요"
              description="알림을 허용하면 설정한 시간에 받을 수 있어요."
              onClick={() => void host.openReminderSettings().catch(() =>
                showToast('기기 설정에서 myAmgi 알림을 허용해 주세요.', 'info')
              )}
              control={<span className="amgi-reminder-permission">설정 열기</span>}
            />
          )}
        </>
      )}
    </SectionCard>
  );
}
