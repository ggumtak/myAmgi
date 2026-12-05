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

export interface StudySummaryInput {
  twoButton: boolean;
  tapToFlip: boolean;
  swipeToGrade: boolean;
  pomodoroEnabled: boolean;
  pomodoroFocusMin: number;
}

/** Concise live status line for the `학습` row on SettingsHome. */
export function studySummary(input: StudySummaryInput): SettingsCategorySummary {
  const parts: string[] = [input.twoButton ? '2버튼' : '4버튼'];
  if (input.swipeToGrade) {
    parts.push('스와이프');
  } else {
    parts.push(`탭 뒤집기 ${input.tapToFlip ? '켬' : '끔'}`);
  }
  if (input.pomodoroEnabled) {
    parts.push(`뽀모도로 ${input.pomodoroFocusMin}분`);
  }
  return { text: parts.join(' · ') };
}

/** Concise live status line for the `정보` row on SettingsHome (surfaces update alerts). */
export function aboutSummary(
  appVersionLabel: string,
  updateAvailable: boolean,
  updateVersion?: string | null
): SettingsCategorySummary {
  if (updateAvailable) {
    const suffix = updateVersion ? `새 버전 ${updateVersion}` : '새 버전 있음';
    return { text: `v${appVersionLabel} · ${suffix}`, alert: true };
  }
  return { text: `v${appVersionLabel}` };
}

/** Adjusts font scale by `delta` within `[min, max]`, rounded to 2 decimals. */
export function stepFontScale(current: number, delta: number, min: number, max: number): number {
  const raw = Math.round((current + delta) * 100) / 100;
  return Math.min(max, Math.max(min, raw));
}

/** Human-friendly label for a card line-height value. */
export function formatLineHeightLabel(
  lineHeight: number,
  presets: ReadonlyArray<{ value: number; label: string }>
): string {
  const match = presets.find((p) => Math.abs(p.value - lineHeight) < 0.02);
  if (match) return `${match.label} (${match.value})`;
  return `사용자 지정 (${Number(lineHeight.toFixed(2))})`;
}

/** Human-friendly label for Anki's `learnAheadSecs` (handles arbitrary imported values). */
export function formatLearnAheadLabel(secs: number): string {
  const safe = Number.isFinite(secs) ? Math.max(0, Math.round(secs)) : 1200;
  if (safe <= 0) return '안 함';
  if (safe < 60) return `${safe}초`;
  if (safe % 60 === 0) return `${safe / 60}분`;
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${mins}분 ${rem}초`;
}

export const LEARN_AHEAD_PRESETS: ReadonlyArray<{ secs: number; label: string }> = [
  { secs: 0, label: '미리 보지 않음 (0분)' },
  { secs: 10 * 60, label: '10분' },
  { secs: 20 * 60, label: '20분 (기본값)' },
  { secs: 30 * 60, label: '30분' },
  { secs: 60 * 60, label: '60분' },
];

/** Builds Learn Ahead picker choices, preserving any custom imported Anki value. */
export function buildLearnAheadChoices(
  currentSecs: number
): Array<{ secs: number; label: string; selected: boolean }> {
  const safe = Number.isFinite(currentSecs) ? Math.max(0, Math.round(currentSecs)) : 1200;
  const list = LEARN_AHEAD_PRESETS.map((p) => ({
    secs: p.secs,
    label: p.label,
    selected: safe === p.secs,
  }));
  if (!list.some((item) => item.selected)) {
    list.push({
      secs: safe,
      label: `${formatLearnAheadLabel(safe)} (현재 설정)`,
      selected: true,
    });
    list.sort((a, b) => a.secs - b.secs);
  }
  return list;
}

export const BACKUP_KEEP_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 10, label: '10개' },
  { value: 20, label: '20개 (권장)' },
  { value: 30, label: '30개' },
  { value: 50, label: '50개' },
];

/** Builds backup retention picker choices, preserving any custom `backup.keep` value. */
export function buildBackupKeepChoices(
  currentKeep: number
): Array<{ value: number; label: string; selected: boolean }> {
  const safe = Number.isFinite(currentKeep) ? Math.max(1, Math.round(currentKeep)) : 20;
  const list = BACKUP_KEEP_PRESETS.map((p) => ({
    value: p.value,
    label: p.label,
    selected: safe === p.value,
  }));
  if (!list.some((item) => item.selected)) {
    list.push({
      value: safe,
      label: `${safe}개 (현재 설정)`,
      selected: true,
    });
    list.sort((a, b) => a.value - b.value);
  }
  return list;
}

export function formatAudioRateLabel(rate: number): string {
  const formatted = Number(rate.toFixed(2));
  return formatted === 1 ? '1.0x (보통)' : `${formatted}x`;
}

export function formatSpeedFocusLabel(secs: number): string {
  if (secs <= 0) return '끔';
  return `${secs}초`;
}
