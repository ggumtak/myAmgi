import type { SyncStatus } from '../../host';
import type { SettingsCategorySummary } from './SettingsHome';

/* Short live status lines for the settings category list (≤ ~20 Korean characters). */

function startOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function hhmm(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "방금" · "3분 전" · "2시간 전" · "어제" · "11월 3일" · "2025년 11월". */
export function shortAgo(ms: number, now = Date.now()): string {
  const diff = now - ms;
  if (diff < 0) return '방금';
  if (diff < 60_000) return '방금';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}분 전`;
  const today = startOfDay(now);
  if (ms >= today) return `${Math.floor(diff / 3_600_000)}시간 전`;
  if (ms >= today - 86_400_000) return '어제';
  const d = new Date(ms);
  if (d.getFullYear() === new Date(now).getFullYear()) {
    return `${d.getMonth() + 1}월 ${d.getDate()}일`;
  }
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월`;
}

/** "오늘 08:12" · "어제 21:03" · "11월 3일" · "2025년 11월 3일". */
export function shortDateTime(ms: number, now = Date.now()): string {
  const today = startOfDay(now);
  if (ms >= today) return `오늘 ${hhmm(ms)}`;
  if (ms >= today - 86_400_000) return `어제 ${hhmm(ms)}`;
  const d = new Date(ms);
  if (d.getFullYear() === new Date(now).getFullYear()) {
    return `${d.getMonth() + 1}월 ${d.getDate()}일`;
  }
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
}

export function syncSummary(st: SyncStatus | null): SettingsCategorySummary {
  if (!st) return { text: '상태 확인 중' };
  if (st.running) return { text: '동기화 중…' };
  if (st.lastError) return { text: '오류 – 눌러서 확인', alert: true };
  if (!st.loggedIn) return { text: '로그인 필요' };
  if (st.needsFullSync) return { text: '전체 동기화 필요', alert: true };
  if (st.lastSync && st.lastSync > 0) return { text: `AnkiWeb 연결됨 · ${shortAgo(st.lastSync)}` };
  return { text: 'AnkiWeb 연결됨' };
}

export function backupSummary(backups: ReadonlyArray<{ time: number }>): SettingsCategorySummary {
  let last = 0;
  for (const b of backups) if (typeof b.time === 'number' && b.time > last) last = b.time;
  if (last <= 0) return { text: '아직 백업 없음' };
  return { text: `마지막 백업 ${shortDateTime(last)}` };
}
