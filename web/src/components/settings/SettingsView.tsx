import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as anki from '../../anki';
import { useApp, type PrefTheme } from '../../context/AppContext';
import {
  host,
  HostApiError,
  uploadHostFile,
  type BackupEntry,
  type CollectionStatus,
  type UpdateStatusResponse,
} from '../../host';
import {
  ActionMenu,
  ErrorState,
  IconCheck,
  IconChevronRight,
  IconDownload,
  IconRefresh,
  IconSpark,
  LoadingState,
  SectionCard,
  SettingRow,
  SheetOrDialog,
  Switch,
  useToast,
} from '../../ui';
import { TagManagerSheet } from '../shared/TagManagerSheet';
import { EmptyCardsSummary } from '../shared/EmptyCardsSummary';
import { resolveTwoButtonMode } from '../../studyPrefs';
import {
  BREAK_MIN_CHOICES,
  DEFAULT_BREAK_MIN,
  DEFAULT_FOCUS_MIN,
  FOCUS_MIN_CHOICES,
  POMODORO_BREAK_PREF,
  POMODORO_ENABLED_PREF,
  POMODORO_FOCUS_PREF,
  pomodoroSettings,
} from '../study/pomodoro';
import {
  RAID_ENABLED_PREF,
  RAID_MOTION_PREF,
  RAID_SOUND_PREF,
  raidSettings,
  useReducedMotion,
} from '../raid/raidStore';
import { copyText } from '../../clipboard';
import { formatSyncTime, SyncCard } from '../sync/SyncCard';
import { countBoundKeys, resolveBindings, resolveVolumeKeysEnabled } from '../../keybindings';
import { KeyBindingsPage } from './KeyBindingsPage';
import { SettingsHome, type SettingsCategorySummary } from './SettingsHome';
import {
  backToSettingsList,
  markEnteredFromList,
  parseSettingsSubPath,
  settingsPageHash,
  type SettingsPageId,
} from './settingsPages';
import { backupSummary, syncSummary } from './settingsSummary';
import './settings.css';

const FONT_SCALES = [0.9, 1.0, 1.15, 1.3] as const;

const LINE_HEIGHT_OPTIONS = [
  { value: 1.4, label: '좁게 (1.4)' },
  { value: 1.65, label: '보통 (1.65)' },
  { value: 1.9, label: '넓게 (1.9)' },
] as const;

const THEME_OPTIONS: Array<{ value: PrefTheme; label: string }> = [
  { value: 'auto', label: '자동' },
  { value: 'light', label: '밝음' },
  { value: 'dark', label: '어둠' },
  { value: 'eink', label: '흑백' },
];

const BACKUP_KEEP_OPTIONS = [
  { value: 10, label: '10개' },
  { value: 20, label: '20개 (권장)' },
  { value: 30, label: '30개' },
  { value: 50, label: '50개' },
] as const;

function formatRolloverLabel(hour: number): string {
  const h = ((Math.round(hour) % 24) + 24) % 24;
  if (h === 0) return '자정 (0시)';
  if (h < 6) return `새벽 ${h}시`;
  if (h < 12) return `오전 ${h}시`;
  if (h === 12) return '정오 (12시)';
  return `오후 ${h - 12}시`;
}

function formatBackupDate(ms: number): string {
  const d = new Date(ms);
  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const timeStr = d.toLocaleTimeString('ko-KR', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return `${year}년 ${month}월 ${day}일 ${timeStr}`;
}

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function closestFontScaleIndex(raw: unknown): number {
  const num = typeof raw === 'number' && Number.isFinite(raw) ? raw : 1.0;
  let bestIdx = 1;
  let bestDiff = Infinity;
  FONT_SCALES.forEach((v, idx) => {
    const diff = Math.abs(v - num);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = idx;
    }
  });
  return bestIdx;
}

function getLineHeightLabel(raw: unknown): string {
  const num = typeof raw === 'number' && Number.isFinite(raw) ? raw : 1.65;
  let best: (typeof LINE_HEIGHT_OPTIONS)[number] = LINE_HEIGHT_OPTIONS[1];
  let bestDiff = Infinity;
  for (const opt of LINE_HEIGHT_OPTIONS) {
    const diff = Math.abs(opt.value - num);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = opt;
    }
  }
  return best.label;
}

function getFlavorLabel(flavor: string | undefined, platform: string | undefined): string {
  if (flavor === 'comet') return '코멧 전자책 전용';
  if (flavor === 'pro') return '안드로이드 기본';
  if (platform === 'desktop') return '데스크톱';
  return flavor || '기본';
}

export interface SettingsViewProps {
  /** Path after `/settings/` (`sync`, `about`, `update`, …); empty = the category list. */
  subPath?: string;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ subPath }) => {
  const {
    info,
    prefs,
    setPref,
    prefTheme,
    resolvedTheme,
    syncStatus,
    bumpCollection,
    updateProgress,
    navigate,
    registerBackHandler,
  } = useApp();
  const { page, openUpdate } = parseSettingsSubPath(subPath);
  const { showToast } = useToast();

  const isEinkTheme = resolvedTheme === 'eink';

  // Anki Preferences state
  const [ankiPrefs, setAnkiPrefs] = useState<anki.Preferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorLog, setLoadErrorLog] = useState<string | undefined>(undefined);

  // Backups & Updates metadata
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [backupKeep, setBackupKeep] = useState<number>(20);
  const [collectionStatus, setCollectionStatus] = useState<CollectionStatus | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusResponse | null>(null);
  const [updateUnsupported, setUpdateUnsupported] = useState(false);

  // Pickers
  const [lineHeightMenuOpen, setLineHeightMenuOpen] = useState(false);
  const [backupKeepMenuOpen, setBackupKeepMenuOpen] = useState(false);
  const [rolloverSheetOpen, setRolloverSheetOpen] = useState(false);
  const [rolloverCustomOpen, setRolloverCustomOpen] = useState(false);
  const [learnAheadMenuOpen, setLearnAheadMenuOpen] = useState(false);
  const [pomodoroMenu, setPomodoroMenu] = useState<'focus' | 'break' | null>(null);
  const pomodoro = useMemo(() => pomodoroSettings(prefs), [prefs]);
  const reducedMotion = useReducedMotion();
  const raid = useMemo(
    () => raidSettings(prefs, info, resolvedTheme === 'eink', reducedMotion),
    [prefs, info, resolvedTheme, reducedMotion]
  );
  const [newMixMenuOpen, setNewMixMenuOpen] = useState(false);
  const [tagManagerOpen, setTagManagerOpen] = useState(false);

  // .colpkg full Anki settings + collection import
  const colpkgInputRef = useRef<HTMLInputElement | null>(null);
  const [colpkgPending, setColpkgPending] = useState<{ path: string; name: string } | null>(null);
  const [colpkgBusy, setColpkgBusy] = useState(false);

  // Action busy flags & sub-sheets
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [backupSheetOpen, setBackupSheetOpen] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<BackupEntry | null>(null);
  const [restoring, setRestoring] = useState(false);

  const [checkingDb, setCheckingDb] = useState(false);
  const [dbProblems, setDbProblems] = useState<string[] | null>(null);

  const [mediaSheetOpen, setMediaSheetOpen] = useState(false);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaResult, setMediaResult] = useState<anki.CheckMediaResponse | null>(null);
  const [mediaActionBusy, setMediaActionBusy] = useState(false);

  const [emptySheetOpen, setEmptySheetOpen] = useState(false);
  const [emptyLoading, setEmptyLoading] = useState(false);
  const [emptyReport, setEmptyReport] = useState<anki.EmptyCardsReport | null>(null);
  const [emptyRemoving, setEmptyRemoving] = useState(false);

  const [updateSheetOpen, setUpdateSheetOpen] = useState(false);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateApplying, setUpdateApplying] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);

  const [copyingLog, setCopyingLog] = useState(false);
  const [infoSheetOpen, setInfoSheetOpen] = useState(false);

  // Loads Anki preferences, backups and collection status. The full-page loader is
  // shown only until the first successful load; later refreshes keep the page (and
  // its scroll position / SyncCard) mounted.
  const hasLoadedRef = useRef(false);
  const loadAll = useCallback(async () => {
    const firstLoad = !hasLoadedRef.current;
    if (firstLoad) setLoading(true);
    setLoadError(null);
    setLoadErrorLog(undefined);
    try {
      const [loadedAnkiPrefs, backupRes, colRes] = await Promise.all([
        anki.getPreferences(),
        host.backupList().catch(() => ({ keep: 20, backups: [] })),
        host.collectionStatus().catch(() => null),
      ]);
      setAnkiPrefs(loadedAnkiPrefs);
      setBackups(backupRes.backups ?? []);
      // A `backup.keep` pref still wins at render time (effectiveBackupKeep).
      setBackupKeep(backupRes.keep ?? 20);
      if (colRes) setCollectionStatus(colRes);
      hasLoadedRef.current = true;
    } catch (err) {
      if (!firstLoad) {
        // Keep the loaded page; report the failed refresh only.
        showToast(
          err instanceof Error ? err.message : '설정을 다시 불러오지 못했습니다.',
          'error'
        );
        return;
      }
      setLoadError(
        err instanceof Error ? err.message : '설정을 불러오는 중 문제가 발생했습니다.'
      );
      setLoadErrorLog(err instanceof Error ? err.stack || err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!info) return;
    if (info.platform !== 'android') {
      setUpdateUnsupported(true);
      setUpdateStatus({ supported: false, currentVersion: info.appVersion });
      return;
    }

    let cancelled = false;
    host
      .updateStatus()
      .then((upd) => {
        if (cancelled) return;
        setUpdateStatus(upd);
        setUpdateUnsupported(upd?.supported === false);
      })
      .catch((updErr) => {
        if (cancelled) return;
        if (updErr instanceof HostApiError && updErr.status === 501) {
          setUpdateUnsupported(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [info]);

  const refreshBackups = useCallback(async () => {
    try {
      const res = await host.backupList();
      setBackups(res.backups ?? []);
      setBackupKeep(res.keep ?? 20);
    } catch {
      // Ignore background backup list error
    }
  }, []);

  const updateAnkiReviewingPref = async (
    patch: Partial<{
      showIntervalsOnButtons: boolean;
      showRemainingDueCounts: boolean;
      interruptAudioWhenAnswering: boolean;
    }>
  ) => {
    if (!ankiPrefs) return;
    const nextPrefs: anki.Preferences = {
      ...ankiPrefs,
      reviewing: {
        ...(ankiPrefs.reviewing ?? {}),
        ...patch,
      },
    };
    setAnkiPrefs(nextPrefs);
    try {
      await anki.setPreferences(nextPrefs);
    } catch (err) {
      setAnkiPrefs(ankiPrefs);
      showToast(
        err instanceof Error ? err.message : '설정을 저장하지 못했습니다.',
        'error'
      );
    }
  };

  const updateAnkiSchedulingPref = async (
    patch: Partial<{
      rollover: number;
      learnAheadSecs: number;
      newReviewMix: number;
      dayLearnFirst: boolean;
    }>,
    successMsg?: string
  ) => {
    if (!ankiPrefs) return;
    const nextPrefs: anki.Preferences = {
      ...ankiPrefs,
      scheduling: {
        ...(ankiPrefs.scheduling ?? {}),
        ...patch,
      },
    };
    setAnkiPrefs(nextPrefs);
    try {
      await anki.setPreferences(nextPrefs);
      bumpCollection();
      if (successMsg) showToast(successMsg, 'success');
    } catch (err) {
      setAnkiPrefs(ankiPrefs);
      showToast(
        err instanceof Error ? err.message : '설정을 저장하지 못했습니다.',
        'error'
      );
    }
  };

  const updateAnkiEditingPref = async (
    patch: Partial<{
      pasteStripsFormatting: boolean;
      addingDefaultsToCurrentDeck: boolean;
    }>
  ) => {
    if (!ankiPrefs) return;
    const nextPrefs: anki.Preferences = {
      ...ankiPrefs,
      editing: {
        ...(ankiPrefs.editing ?? {}),
        ...patch,
      },
    };
    setAnkiPrefs(nextPrefs);
    try {
      await anki.setPreferences(nextPrefs);
    } catch (err) {
      setAnkiPrefs(ankiPrefs);
      showToast(
        err instanceof Error ? err.message : '설정을 저장하지 못했습니다.',
        'error'
      );
    }
  };

  const updateRolloverHour = async (hour: number) => {
    const clamped = ((Math.round(hour) % 24) + 24) % 24;
    await updateAnkiSchedulingPref(
      { rollover: clamped },
      `하루 시작 시각을 ${formatRolloverLabel(clamped)}로 맞췄습니다.`
    );
  };

  const handleApplyAnkiDefaults = async () => {
    try {
      await setPref('study.twoButton', false);
      await setPref('study.autoPlayAudio', true);
      const fresh = await anki.getPreferences();
      setAnkiPrefs(fresh);
      bumpCollection();
      showToast('Anki 기본 4버튼 학습 방식과 컬렉션 설정을 그대로 적용했습니다.', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Anki 설정을 불러오지 못했습니다.',
        'error'
      );
    }
  };

  const handlePickColpkgFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setColpkgBusy(true);
    try {
      const uploaded = await uploadHostFile(file, file.name);
      const res = await host.importFile({ path: uploaded.path, name: file.name });
      if (res.kind === 'colpkg' && res.needsConfirm) {
        setColpkgPending({ path: res.path, name: file.name });
      } else {
        showToast('Anki 전체 백업(.colpkg) 파일을 선택해 주세요.', 'info');
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '파일을 올리지 못했습니다.',
        'error'
      );
    } finally {
      setColpkgBusy(false);
    }
  };

  const handleConfirmColpkgImport = async () => {
    if (!colpkgPending || colpkgBusy) return;
    setColpkgBusy(true);
    try {
      await host.importFile({
        path: colpkgPending.path,
        name: colpkgPending.name,
        replace: true,
      });
      setColpkgPending(null);
      await loadAll();
      bumpCollection();
      showToast('Anki 컬렉션과 모든 덱 옵션·환경설정을 그대로 가져왔습니다.', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '컬렉션을 가져오지 못했습니다.',
        'error'
      );
    } finally {
      setColpkgBusy(false);
    }
  };

  // Pref values with defaults matching spec
  const twoButtonMode = resolveTwoButtonMode(prefs, info);
  const leftHandedMode = prefs['study.leftHanded'] === true;
  const tapToFlip = prefs['study.tapToFlip'] === true;
  const volumeKeys = resolveVolumeKeysEnabled(prefs, info);
  const autoPlayAudio = prefs['study.autoPlayAudio'] !== false;
  const hanjaTap = prefs['study.hanjaTap'] !== false;

  const fontScaleIdx = closestFontScaleIndex(prefs['study.fontScale']);
  const fontScale = FONT_SCALES[fontScaleIdx];
  const fontScalePct = Math.round(fontScale * 100);

  const showIntervals = ankiPrefs?.reviewing?.showIntervalsOnButtons !== false;
  const showRemaining = ankiPrefs?.reviewing?.showRemainingDueCounts !== false;
  const interruptAudio = Boolean(ankiPrefs?.reviewing?.interruptAudioWhenAnswering);
  const rolloverHour = ankiPrefs?.scheduling?.rollover ?? 4;
  const learnAheadMins = Math.round((ankiPrefs?.scheduling?.learnAheadSecs ?? 1200) / 60);
  const newReviewMix = ankiPrefs?.scheduling?.newReviewMix ?? 0;
  const dayLearnFirst = Boolean(ankiPrefs?.scheduling?.dayLearnFirst);
  const pasteStrips = Boolean(ankiPrefs?.editing?.pasteStripsFormatting);
  const addToCurrentDeck = ankiPrefs?.editing?.addingDefaultsToCurrentDeck !== false;

  const newReviewMixLabel =
    newReviewMix === 1
      ? '복습 후 새 카드'
      : newReviewMix === 2
        ? '새 카드 먼저'
        : '복습과 섞어서';

  const effectiveBackupKeep =
    typeof prefs['backup.keep'] === 'number' ? (prefs['backup.keep'] as number) : backupKeep;

  // Section 4 actions
  const handleCreateBackup = async () => {
    if (creatingBackup) return;
    setCreatingBackup(true);
    try {
      await host.backupCreate();
      await refreshBackups();
      showToast('백업을 저장했습니다.', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '백업을 만들지 못했습니다.',
        'error'
      );
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleOpenBackupManager = async () => {
    setBackupSheetOpen(true);
    await refreshBackups();
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget || restoring) return;
    setRestoring(true);
    try {
      await host.backupRestore(restoreTarget.name);
      setRestoreTarget(null);
      setBackupSheetOpen(false);
      await refreshBackups();
      bumpCollection();
      showToast('선택한 백업으로 복원했습니다.', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '백업을 복원하지 못했습니다.',
        'error'
      );
    } finally {
      setRestoring(false);
    }
  };

  const handleCheckDatabase = async () => {
    if (checkingDb) return;
    setCheckingDb(true);
    try {
      const problems = await anki.checkDatabase();
      setDbProblems(problems);
      bumpCollection();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '학습 데이터 점검에 실패했습니다.',
        'error'
      );
    } finally {
      setCheckingDb(false);
    }
  };

  const runMediaCheck = async () => {
    setMediaLoading(true);
    try {
      const res = await anki.checkMedia();
      setMediaResult(res);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '사진·음성 점검에 실패했습니다.',
        'error'
      );
      setMediaSheetOpen(false);
    } finally {
      setMediaLoading(false);
    }
  };

  const handleOpenMediaCheck = () => {
    setMediaResult(null);
    setMediaSheetOpen(true);
    void runMediaCheck();
  };

  const handleTrashUnusedMedia = async () => {
    if (!mediaResult?.unused?.length || mediaActionBusy) return;
    setMediaActionBusy(true);
    try {
      await anki.trashMediaFiles(mediaResult.unused);
      showToast('사용하지 않는 파일을 휴지통으로 옮겼습니다.', 'success');
      await runMediaCheck();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '파일을 옮기지 못했습니다.',
        'error'
      );
    } finally {
      setMediaActionBusy(false);
    }
  };

  const handleEmptyMediaTrash = async () => {
    if (mediaActionBusy) return;
    setMediaActionBusy(true);
    try {
      await anki.emptyMediaTrash();
      showToast('휴지통을 비웠습니다.', 'success');
      await runMediaCheck();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '휴지통을 비우지 못했습니다.',
        'error'
      );
    } finally {
      setMediaActionBusy(false);
    }
  };

  const handleRestoreMediaTrash = async () => {
    if (mediaActionBusy) return;
    setMediaActionBusy(true);
    try {
      await anki.restoreMediaTrash();
      showToast('휴지통의 파일을 복구했습니다.', 'success');
      await runMediaCheck();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '파일을 복구하지 못했습니다.',
        'error'
      );
    } finally {
      setMediaActionBusy(false);
    }
  };

  const runEmptyCardsCheck = async () => {
    setEmptyLoading(true);
    try {
      const res = await anki.getEmptyCards();
      setEmptyReport(res);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '빈 카드를 확인하지 못했습니다.',
        'error'
      );
      setEmptySheetOpen(false);
    } finally {
      setEmptyLoading(false);
    }
  };

  const handleOpenEmptyCards = () => {
    setEmptyReport(null);
    setEmptySheetOpen(true);
    void runEmptyCardsCheck();
  };

  const emptyPlan = anki.planEmptyCardsRemoval(emptyReport);
  const emptyCardIds = emptyPlan.cardIds;

  const handleDeleteEmptyCards = async () => {
    if (emptyCardIds.length === 0 || emptyRemoving) return;
    setEmptyRemoving(true);
    try {
      // Keeps the first card of notes whose cards are all empty (Anki "keep notes").
      const plan = await anki.removeEmptyCards(emptyReport);
      bumpCollection();
      showToast(`빈 카드 ${plan.cardIds.length}장을 삭제했습니다.`, 'success');
      await runEmptyCardsCheck();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '빈 카드를 삭제하지 못했습니다.',
        'error'
      );
    } finally {
      setEmptyRemoving(false);
    }
  };

  // Section 5 actions
  const handleCheckUpdate = async () => {
    if (updateChecking) return;
    if (info?.platform !== 'android' || updateUnsupported) {
      setUpdateUnsupported(true);
      setUpdateMessage('최신 버전은 GitHub 릴리스에서 확인할 수 있습니다.');
      setUpdateSheetOpen(true);
      return;
    }
    setUpdateChecking(true);
    setUpdateMessage('새 업데이트가 있는지 확인하는 중…');
    setUpdateSheetOpen(true);
    try {
      const res = await host.updateCheck();
      setUpdateStatus(res);
      if (res?.supported === false) {
        setUpdateUnsupported(true);
        setUpdateMessage('최신 버전은 GitHub 릴리스에서 확인할 수 있습니다.');
      } else if (res?.available) {
        setUpdateMessage(`새 버전(${res.version || '최신'})이 준비되었습니다.`);
      } else {
        setUpdateMessage(null);
        setUpdateSheetOpen(false);
        showToast('이미 최신 버전을 사용 중입니다.', 'success');
      }
    } catch (err) {
      if (err instanceof HostApiError && err.status === 501) {
        setUpdateUnsupported(true);
        setUpdateMessage('최신 버전은 GitHub 릴리스에서 확인할 수 있습니다.');
      } else {
        setUpdateMessage(
          err instanceof Error ? err.message : '업데이트를 확인하지 못했습니다.'
        );
      }
    } finally {
      setUpdateChecking(false);
    }
  };

  // APK download started by update.apply keeps running on the host; its progress
  // arrives as `progress` events with op "update".
  const [apkDownloading, setApkDownloading] = useState(false);
  useEffect(() => {
    if (!updateProgress) return;
    if (updateProgress.phase === 'error') {
      setApkDownloading(false);
      setUpdateMessage(updateProgress.error || '업데이트를 내려받지 못했습니다.');
    } else if (updateProgress.phase === 'done') {
      setApkDownloading(false);
    } else if (updateProgress.kind === 'apk' && updateProgress.phase === 'running') {
      const total = updateProgress.total ?? 100;
      const current = updateProgress.current ?? 0;
      if (total > 0 && current >= total) {
        setApkDownloading(false);
        setUpdateMessage('다운로드를 마쳤습니다. 설치 화면에서 설치를 진행해 주세요.');
      } else {
        setApkDownloading(true);
        const pct = total > 0 ? Math.round((current / total) * 100) : 0;
        setUpdateMessage(`새 앱을 내려받는 중… ${pct}%`);
      }
    }
  }, [updateProgress]);

  const handleApplyUpdate = async () => {
    if (updateApplying || apkDownloading || info?.platform !== 'android') return;
    setUpdateApplying(true);
    setUpdateMessage('업데이트를 받는 중…');
    let reloading = false;
    try {
      const res = await host.updateApply();
      setUpdateStatus(res);
      if (res?.applied && res.reloadRequired) {
        // UI bundle written to the OTA directory: reload to use it.
        reloading = true;
        setUpdateMessage('화면 업데이트를 적용했습니다. 앱을 다시 불러옵니다.');
        window.setTimeout(() => window.location.reload(), 1200);
        return;
      }
      if (res?.needsPermission) {
        setUpdateMessage(
          res.message || "'출처를 알 수 없는 앱 설치' 권한을 허용한 뒤 다시 눌러 주세요."
        );
      } else if (res?.started && res.kind === 'apk') {
        setApkDownloading(true);
        setUpdateMessage(
          res.message ||
            '새 앱을 내려받는 중입니다. 다운로드가 끝나면 설치 화면이 열립니다.'
        );
      } else if (res?.error) {
        setUpdateMessage(res.error);
      } else if (res?.message) {
        setUpdateMessage(res.message);
      } else if (!res?.available) {
        setUpdateMessage('이미 최신 버전을 사용 중입니다.');
      } else {
        setUpdateMessage('업데이트를 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      }
    } catch (err) {
      if (err instanceof HostApiError && err.status === 501) {
        setUpdateUnsupported(true);
        setUpdateMessage('최신 버전은 GitHub 릴리스에서 확인할 수 있습니다.');
      } else {
        setUpdateMessage(
          err instanceof Error ? err.message : '업데이트를 적용하지 못했습니다.'
        );
      }
    } finally {
      // Keep the button disabled while the page is about to reload.
      if (!reloading) setUpdateApplying(false);
    }
  };

  // `#/settings/update` (e.g. from the startup update toast) = the settings home with the
  // update sheet open, once per visit of that hash.
  const openedFromHashRef = useRef(false);
  useEffect(() => {
    if (!openUpdate) {
      openedFromHashRef.current = false;
      return;
    }
    if (openedFromHashRef.current || !updateStatus) return;
    openedFromHashRef.current = true;
    if (updateStatus.available) {
      setUpdateMessage(`새 버전(${updateStatus.version || '최신'})이 준비되었습니다.`);
    }
    setUpdateSheetOpen(true);
  }, [openUpdate, updateStatus]);

  // Back from a category page returns to the list, also when the page was deep-linked
  // (then there is no list entry in history to go back to). Open sheets close first.
  useEffect(() => {
    if (!page) return;
    return registerBackHandler(() => {
      backToSettingsList();
      return true;
    });
  }, [page, registerBackHandler]);

  const openCategory = useCallback(
    (id: SettingsPageId) => {
      navigate(settingsPageHash(id));
      markEnteredFromList();
    },
    [navigate]
  );

  const handleCopyErrorLog = async () => {
    if (copyingLog) return;
    setCopyingLog(true);
    try {
      const snap = await host.logGet();
      const text = snap.text || snap.lines?.join('\n') || '기록된 로그가 없습니다.';
      await copyText(text);
      showToast('최근 오류 기록을 클립보드에 복사했습니다.', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '기록을 복사하지 못했습니다.',
        'error'
      );
    } finally {
      setCopyingLog(false);
    }
  };

  const settingsState = loading ? (
    <LoadingState label="설정을 불러오는 중…" className="amgi-settings-loading" />
  ) : loadError ? (
    <ErrorState
      title="설정을 불러오지 못했습니다"
      message={loadError}
      errorLog={loadErrorLog}
      onRetry={() => void loadAll()}
    />
  ) : null;

  if (page !== null && settingsState) {
    return <div className="amgi-settings-page">{settingsState}</div>;
  }

  const flavorLabel = getFlavorLabel(info?.flavor, info?.platform);
  const appVersionLabel = info?.appVersion || '—';
  const engineVersionLabel = info?.backendVersion || '—';
  const uiVersionLabel = info?.uiVersion || '내장 버전';
  const updateAvailable = info?.platform === 'android' && Boolean(updateStatus?.available);
  const lastBackup = backupSummary(backups);

  const summaries: Record<SettingsPageId, SettingsCategorySummary> = {
    sync: syncSummary(syncStatus),
    study: {
      text: `${twoButtonMode ? '2버튼' : '4버튼'} · 탭해서 뒤집기 ${tapToFlip ? '켬' : '끔'}`,
    },
    keys: {
      text: `단축키 ${countBoundKeys(resolveBindings(prefs))}개${volumeKeys ? ' · 볼륨 키 켬' : ''}`,
    },
    display: {
      text: `${THEME_OPTIONS.find((o) => o.value === prefTheme)?.label ?? '자동'} · 글자 ${fontScalePct}%`,
    },
    backup: lastBackup,
    tools: { text: '태그 · 점검 · 정리' },
    about: { text: `v${appVersionLabel}` },
  };

  const chevron = <IconChevronRight size={18} />;
  const valueTrigger = (text: string) => (
    <span className="amgi-setting-value-trigger">
      <span className="amgi-setting-value-text">{text}</span>
      {chevron}
    </span>
  );

  const switchRow = (
    id: string,
    label: string,
    checked: boolean,
    onChange: (next: boolean) => void,
    description?: string
  ) => (
    <SettingRow
      label={label}
      description={description}
      htmlFor={id}
      control={<Switch id={id} checked={checked} onChange={onChange} />}
    />
  );

  return (
    <div className="amgi-settings-page">
      {page === null && (
        <>
          <button
            type="button"
            className="amgi-btn amgi-btn-secondary amgi-btn-block"
            disabled={!info || updateChecking || updateApplying || apkDownloading}
            onClick={() => void handleCheckUpdate()}
          >
            <IconRefresh size={20} aria-hidden="true" />
            {updateChecking ? '업데이트 확인 중…' : '업데이트 확인'}
            {updateAvailable && (
              <span className="amgi-setting-pill amgi-setting-pill--accent">새 버전</span>
            )}
          </button>
          {settingsState ?? <SettingsHome summaries={summaries} onOpen={openCategory} />}
        </>
      )}

      {page === 'sync' && (
        <SectionCard>
          <SyncCard />
        </SectionCard>
      )}

      {page === 'study' && (
        <>
          <SectionCard title="학습 화면">
            {switchRow(
              'pref-study-twobutton',
              '2버튼 학습',
              twoButtonMode,
              (next) => void setPref('study.twoButton', next),
              '모름 · 암기 완료 두 버튼만 보여요'
            )}
            {switchRow(
              'pref-study-lefthanded',
              '왼손 모드',
              leftHandedMode,
              (next) => void setPref('study.leftHanded', next),
              '추가 버튼과 2버튼 순서를 반대로'
            )}
            {switchRow(
              'pref-study-taptoflip',
              '화면 탭해서 뒤집기',
              tapToFlip,
              (next) => void setPref('study.tapToFlip', next),
              '카드 빈 곳을 누르면 정답 보기'
            )}
            {switchRow('pref-study-autoplay', '소리 자동 재생', autoPlayAudio, (next) =>
              void setPref('study.autoPlayAudio', next)
            )}
            {switchRow('pref-anki-interrupt-audio', '답하면 소리 멈추기', interruptAudio, (next) =>
              void updateAnkiReviewingPref({ interruptAudioWhenAnswering: next })
            )}
            {switchRow(
              'pref-study-hanjatap',
              '한자 바로보기',
              hanjaTap,
              (next) => void setPref('study.hanjaTap', next),
              '카드 속 한자를 누르면 사전 열기'
            )}
            {switchRow('pref-anki-intervals', '버튼에 다음 복습 간격', showIntervals, (next) =>
              void updateAnkiReviewingPref({ showIntervalsOnButtons: next })
            )}
            {switchRow('pref-anki-remaining', '남은 카드 수 표시', showRemaining, (next) =>
              void updateAnkiReviewingPref({ showRemainingDueCounts: next })
            )}
          </SectionCard>

          <SectionCard title="뽀모도로">
            {switchRow(
              'pref-pomodoro-enabled',
              '뽀모도로 타이머',
              pomodoro.enabled,
              (next) => void setPref(POMODORO_ENABLED_PREF, next),
              '집중 시간만큼 공부하면 쉬는 시간을 알려 줘요'
            )}
            <SettingRow
              label="집중 시간"
              description="카드를 보고 있는 시간만 세요"
              onClick={() => setPomodoroMenu('focus')}
              control={valueTrigger(`${pomodoro.focusMin}분`)}
            />
            <SettingRow
              label="쉬는 시간"
              onClick={() => setPomodoroMenu('break')}
              control={valueTrigger(`${pomodoro.breakMin}분`)}
            />
          </SectionCard>

          <SectionCard title="기억 레이드">
            {switchRow(
              'pref-raid-enabled',
              '기억 레이드',
              raid.enabled,
              (next) => void setPref(RAID_ENABLED_PREF, next),
              '카드를 맞히면 영웅이 몬스터를 공격해요'
            )}
            {raid.enabled &&
              switchRow('pref-raid-sound', '효과음', raid.sound, (next) => void setPref(RAID_SOUND_PREF, next))}
            {raid.enabled &&
              switchRow(
                'pref-raid-motion',
                '연출',
                raid.motion,
                (next) => void setPref(RAID_MOTION_PREF, next),
                isEinkTheme || reducedMotion ? '이 화면에서는 움직이지 않아요' : '타격·처치·스킬 효과'
              )}
            {raid.enabled && (
              <SettingRow
                label="영웅 · 대장간 · 스킬"
                onClick={() => navigate('#/raid')}
                control={chevron}
              />
            )}
          </SectionCard>

          <SectionCard title="일정">
            <SettingRow
              label="하루 시작 시각"
              onClick={() => {
                setRolloverCustomOpen(false);
                setRolloverSheetOpen(true);
              }}
              control={valueTrigger(formatRolloverLabel(rolloverHour))}
            />
            <SettingRow
              label="미리 학습 (Learn Ahead)"
              description="남은 카드가 없을 때 앞당겨 볼 시간"
              onClick={() => setLearnAheadMenuOpen(true)}
              control={valueTrigger(learnAheadMins <= 0 ? '안 함' : `${learnAheadMins}분`)}
            />
            <SettingRow
              label="새 카드와 복습 순서"
              onClick={() => setNewMixMenuOpen(true)}
              control={valueTrigger(newReviewMixLabel)}
            />
            {switchRow(
              'pref-anki-daylearn',
              '하루 넘긴 학습 카드 먼저',
              dayLearnFirst,
              (next) => void updateAnkiSchedulingPref({ dayLearnFirst: next })
            )}
          </SectionCard>
        </>
      )}

      {page === 'keys' && <KeyBindingsPage />}

      {page === 'display' && (
        <SectionCard>
          <div className="amgi-theme-picker-wrap">
            <span className="amgi-theme-picker-title" id="settings-theme-label">
              테마
            </span>
            <div
              className="amgi-theme-cards"
              role="radiogroup"
              aria-labelledby="settings-theme-label"
            >
              {THEME_OPTIONS.map((opt) => {
                const selected = prefTheme === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`amgi-card amgi-card-flat amgi-theme-card ${selected ? 'active' : ''}`}
                    onClick={() => void setPref('theme', opt.value)}
                  >
                    <span
                      className={`amgi-theme-swatch amgi-theme-swatch--${opt.value}`}
                      aria-hidden="true"
                    >
                      <span className="amgi-theme-swatch-line" />
                      <span className="amgi-theme-swatch-line is-short" />
                      <span className="amgi-theme-swatch-bar" />
                    </span>
                    <span className="amgi-theme-card-label">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
          {typeof window.AndroidShell?.openFocusSettings === 'function' && (
            <SettingRow
              label="집중 모드"
              description="앱 사용 중 상태표시줄 숨기기 · 방해 금지"
              onClick={() => window.AndroidShell?.openFocusSettings?.()}
              control={chevron}
            />
          )}
          <SettingRow
            label="카드 글자 크기"
            control={
              <div className="amgi-scale-stepper">
                <button
                  type="button"
                  className="amgi-btn amgi-btn-icon amgi-btn-sm amgi-btn-secondary amgi-scale-btn"
                  aria-label="글자 크기 작게"
                  disabled={fontScaleIdx <= 0}
                  onClick={() => void setPref('study.fontScale', FONT_SCALES[fontScaleIdx - 1])}
                  data-compact="true"
                >
                  −
                </button>
                <span className="amgi-scale-val">{fontScalePct}%</span>
                <button
                  type="button"
                  className="amgi-btn amgi-btn-icon amgi-btn-sm amgi-btn-secondary amgi-scale-btn"
                  aria-label="글자 크기 크게"
                  disabled={fontScaleIdx >= FONT_SCALES.length - 1}
                  onClick={() => void setPref('study.fontScale', FONT_SCALES[fontScaleIdx + 1])}
                  data-compact="true"
                >
                  +
                </button>
              </div>
            }
          />
          <SettingRow
            label="카드 줄 간격"
            onClick={() => setLineHeightMenuOpen(true)}
            control={valueTrigger(getLineHeightLabel(prefs['study.lineHeight']))}
          />
        </SectionCard>
      )}

      {page === 'backup' && (
        <SectionCard>
          <input
            ref={colpkgInputRef}
            type="file"
            accept=".colpkg"
            hidden
            onChange={(e) => void handlePickColpkgFile(e)}
          />
          <SettingRow
            label="지금 백업 만들기"
            description={lastBackup.text}
            onClick={() => void handleCreateBackup()}
            disabled={creatingBackup}
            control={
              creatingBackup ? (
                <span className="amgi-setting-pill">
                  {!isEinkTheme && <IconRefresh size={14} className="amgi-spin" />}
                  <span>저장 중</span>
                </span>
              ) : (
                chevron
              )
            }
          />
          <SettingRow
            label="백업에서 복원"
            onClick={() => void handleOpenBackupManager()}
            control={
              <span className="amgi-setting-value-trigger">
                <span className="amgi-setting-pill">{backups.length}개</span>
                {chevron}
              </span>
            }
          />
          <SettingRow
            label="자동 백업 보관 개수"
            onClick={() => setBackupKeepMenuOpen(true)}
            control={valueTrigger(`${effectiveBackupKeep}개`)}
          />
          <SettingRow
            label=".colpkg 통째로 가져오기"
            description="PC Anki의 카드·덱 옵션·설정 전체"
            onClick={() => colpkgInputRef.current?.click()}
            disabled={colpkgBusy}
            control={
              colpkgBusy ? (
                <span className="amgi-setting-pill">불러오는 중</span>
              ) : (
                <IconDownload size={20} />
              )
            }
          />
        </SectionCard>
      )}

      {page === 'tools' && (
        <>
          <SectionCard title="정리">
            <SettingRow
              label="태그 관리"
              onClick={() => setTagManagerOpen(true)}
              control={chevron}
            />
            <SettingRow
              label="학습 데이터 점검"
              description="기록 오류 검사와 공간 정리"
              onClick={() => void handleCheckDatabase()}
              disabled={checkingDb}
              control={
                checkingDb ? <span className="amgi-setting-pill">점검 중</span> : chevron
              }
            />
            <SettingRow
              label="안 쓰는 사진·음성 정리"
              onClick={handleOpenMediaCheck}
              control={chevron}
            />
            <SettingRow label="빈 카드 정리" onClick={handleOpenEmptyCards} control={chevron} />
            <SettingRow
              label="Anki 기본 4버튼 적용"
              description="4버튼으로, 소리 자동 재생 켬"
              onClick={() => void handleApplyAnkiDefaults()}
              control={<IconSpark size={20} />}
            />
          </SectionCard>

          <SectionCard title="노트 편집">
            {switchRow('pref-anki-strip-paste', '붙여넣을 때 서식 지우기', pasteStrips, (next) =>
              void updateAnkiEditingPref({ pasteStripsFormatting: next })
            )}
            {switchRow(
              'pref-anki-add-current',
              '지금 보는 덱에 노트 추가',
              addToCurrentDeck,
              (next) => void updateAnkiEditingPref({ addingDefaultsToCurrentDeck: next })
            )}
          </SectionCard>
        </>
      )}

      {page === 'about' && (
        <SectionCard>
          <div className="amgi-setting-row amgi-info-row">
            <span className="amgi-setting-label">앱 버전</span>
            <span className="amgi-info-value">
              {appVersionLabel}
              {info?.build ? ` (빌드 ${info.build})` : ''}
            </span>
          </div>
          <div className="amgi-setting-row amgi-info-row">
            <span className="amgi-setting-label">화면 버전</span>
            <span className="amgi-info-value">{uiVersionLabel}</span>
          </div>
          <div className="amgi-setting-row amgi-info-row">
            <span className="amgi-setting-label">학습 엔진</span>
            <span className="amgi-info-value">{engineVersionLabel}</span>
          </div>
          <div className="amgi-setting-row amgi-info-row">
            <span className="amgi-setting-label">마지막 동기화</span>
            <span className="amgi-info-value">{formatSyncTime(syncStatus?.lastSync)}</span>
          </div>
          <SettingRow
            label="오류 기록 복사"
            onClick={() => void handleCopyErrorLog()}
            disabled={copyingLog}
            control={valueTrigger(copyingLog ? '복사 중' : '복사')}
          />
          <SettingRow
            label="기기 및 앱 정보"
            description={flavorLabel}
            onClick={() => setInfoSheetOpen(true)}
            control={chevron}
          />
        </SectionCard>
      )}

      {/* Pickers & Modals */}
      <TagManagerSheet open={tagManagerOpen} onClose={() => setTagManagerOpen(false)} />

      <ActionMenu
        open={pomodoroMenu !== null}
        onClose={() => setPomodoroMenu(null)}
        title={pomodoroMenu === 'break' ? '쉬는 시간' : '집중 시간'}
        items={(pomodoroMenu === 'break' ? BREAK_MIN_CHOICES : FOCUS_MIN_CHOICES).map((mins) => {
          const isBreak = pomodoroMenu === 'break';
          const selected = (isBreak ? pomodoro.breakMin : pomodoro.focusMin) === mins;
          const isDefault = mins === (isBreak ? DEFAULT_BREAK_MIN : DEFAULT_FOCUS_MIN);
          return {
            id: String(mins),
            label: `${mins}분${isDefault ? ' (기본값)' : ''}`,
            icon: selected ? <IconCheck size={18} /> : undefined,
            onSelect: () =>
              void setPref(isBreak ? POMODORO_BREAK_PREF : POMODORO_FOCUS_PREF, mins),
          };
        })}
      />

      <ActionMenu
        open={learnAheadMenuOpen}
        onClose={() => setLearnAheadMenuOpen(false)}
        title="미리 학습 제한 (Learn Ahead)"
        items={[
          { mins: 0, label: '미리 보지 않음 (0분)' },
          { mins: 10, label: '10분' },
          { mins: 20, label: '20분 (Anki 기본값)' },
          { mins: 30, label: '30분' },
          { mins: 60, label: '60분' },
        ].map((item) => ({
          id: String(item.mins),
          label: item.label,
          icon: learnAheadMins === item.mins ? <IconCheck size={18} /> : undefined,
          onSelect: () => {
            void updateAnkiSchedulingPref(
              { learnAheadSecs: item.mins * 60 },
              `미리 학습 제한을 ${item.mins === 0 ? '사용 안 함' : `${item.mins}분`}으로 설정했습니다.`
            );
          },
        }))}
      />

      <ActionMenu
        open={newMixMenuOpen}
        onClose={() => setNewMixMenuOpen(false)}
        title="새 카드와 복습 순서"
        items={[
          { val: 0, label: '복습과 섞어서 (기본)' },
          { val: 1, label: '복습 완료 후 새 카드' },
          { val: 2, label: '새 카드 먼저' },
        ].map((item) => ({
          id: String(item.val),
          label: item.label,
          icon: newReviewMix === item.val ? <IconCheck size={18} /> : undefined,
          onSelect: () => {
            void updateAnkiSchedulingPref({ newReviewMix: item.val });
          },
        }))}
      />

      <SheetOrDialog
        open={colpkgPending !== null}
        onClose={() => {
          if (!colpkgBusy) setColpkgPending(null);
        }}
        title="Anki 설정·컬렉션 그대로 가져오기"
        subtitle={colpkgPending?.name}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={colpkgBusy}
              onClick={() => setColpkgPending(null)}
            >
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-primary"
              disabled={colpkgBusy}
              onClick={() => void handleConfirmColpkgImport()}
            >
              {colpkgBusy ? '가져오는 중...' : '안전 백업 후 가져오기'}
            </button>
          </>
        }
      >
        <p className="amgi-prose amgi-sheet-text">
          선택한 <strong>{colpkgPending?.name}</strong> 파일의 모든 덱, 카드, 덱 옵션(FSRS 포함),
          Anki 환경설정을 이 기기에 그대로 적용합니다. 진행 전 현재 상태가 자동 백업됩니다.
        </p>
      </SheetOrDialog>

      <ActionMenu
        open={lineHeightMenuOpen}
        onClose={() => setLineHeightMenuOpen(false)}
        title="카드 줄 간격"
        items={LINE_HEIGHT_OPTIONS.map((opt) => ({
          id: String(opt.value),
          label: opt.label,
          icon:
            Math.abs(((prefs['study.lineHeight'] as number) ?? 1.65) - opt.value) < 0.05 ? (
              <IconCheck size={18} />
            ) : undefined,
          onSelect: () => {
            void setPref('study.lineHeight', opt.value);
          },
        }))}
      />

      <ActionMenu
        open={backupKeepMenuOpen}
        onClose={() => setBackupKeepMenuOpen(false)}
        title="자동 백업 보관 개수"
        items={BACKUP_KEEP_OPTIONS.map((opt) => ({
          id: String(opt.value),
          label: opt.label,
          icon: effectiveBackupKeep === opt.value ? <IconCheck size={18} /> : undefined,
          onSelect: () => {
            setBackupKeep(opt.value);
            void setPref('backup.keep', opt.value);
          },
        }))}
      />

      <SheetOrDialog
        open={rolloverSheetOpen}
        onClose={() => setRolloverSheetOpen(false)}
        title="하루 시작 시각"
        subtitle="다음 날 복습 카드가 새로 열리는 시간입니다"
      >
        {!rolloverCustomOpen ? (
          <div className="amgi-action-list">
            {[
              { hour: 4, label: '새벽 4시 (기본)' },
              { hour: 3, label: '새벽 3시' },
              { hour: 5, label: '새벽 5시' },
              { hour: 0, label: '자정 (0시)' },
            ].map((item) => (
              <button
                key={item.hour}
                type="button"
                className="amgi-action-item"
                onClick={() => {
                  setRolloverSheetOpen(false);
                  void updateRolloverHour(item.hour);
                }}
              >
                {rolloverHour === item.hour && <IconCheck size={18} />}
                <span className="amgi-action-item-text">{item.label}</span>
              </button>
            ))}
            <button
              type="button"
              className="amgi-action-item"
              onClick={() => setRolloverCustomOpen(true)}
            >
              <span className="amgi-action-item-text">직접 선택 (0~23시)</span>
              <IconChevronRight size={18} />
            </button>
          </div>
        ) : (
          <div className="amgi-stack">
            <div className="amgi-rollover-grid">
              {Array.from({ length: 24 }, (_, h) => (
                <button
                  key={h}
                  type="button"
                  className={`amgi-chip amgi-rollover-btn ${rolloverHour === h ? 'is-active' : ''}`}
                  aria-pressed={rolloverHour === h}
                  onClick={() => {
                    setRolloverSheetOpen(false);
                    void updateRolloverHour(h);
                  }}
                >
                  {formatRolloverLabel(h)}
                </button>
              ))}
            </div>
          </div>
        )}
      </SheetOrDialog>

      {/* Backup Manager Sheet */}
      <SheetOrDialog
        open={backupSheetOpen}
        onClose={() => {
          if (!restoring) setBackupSheetOpen(false);
        }}
        title="백업에서 복원하기"
        subtitle="복원하기 전 현재 상태도 자동으로 백업됩니다."
        footer={
          <button
            type="button"
            className="amgi-btn amgi-btn-secondary"
            onClick={() => setBackupSheetOpen(false)}
          >
            닫기
          </button>
        }
      >
        <div className="amgi-stack">
          {backups.length === 0 ? (
            <p className="amgi-sheet-note">
              아직 저장된 백업이 없습니다. '지금 백업 만들기'를 눌러 첫 백업을 만들어 보세요.
            </p>
          ) : (
            <div className="amgi-card amgi-card-list amgi-backup-list">
              {backups.map((entry) => (
                <div key={entry.name} className="amgi-row amgi-backup-row">
                  <div className="amgi-backup-meta">
                    <span className="amgi-backup-date">{formatBackupDate(entry.time)}</span>
                    <span className="amgi-backup-size">{formatSize(entry.size)}</span>
                  </div>
                  <button
                    type="button"
                    className="amgi-btn amgi-btn-secondary amgi-btn-sm"
                    onClick={() => setRestoreTarget(entry)}
                  >
                    이 시점으로 복원
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </SheetOrDialog>

      <SheetOrDialog
        open={restoreTarget !== null}
        onClose={() => {
          if (!restoring) setRestoreTarget(null);
        }}
        title="이 백업으로 되돌릴까요?"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={restoring}
              onClick={() => setRestoreTarget(null)}
            >
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-danger"
              disabled={restoring}
              onClick={() => void handleConfirmRestore()}
            >
              {restoring ? '되돌리는 중...' : '되돌리기'}
            </button>
          </>
        }
      >
        <p className="amgi-prose amgi-sheet-text">
          지금 기기의 카드 상태는 안전 백업으로 먼저 저장한 뒤, 선택한 시점(
          <strong>{restoreTarget ? formatBackupDate(restoreTarget.time) : ''}</strong>)으로
          바꿉니다.
        </p>
      </SheetOrDialog>

      {/* Database Check Result Dialog */}
      <SheetOrDialog
        open={dbProblems !== null}
        onClose={() => setDbProblems(null)}
        title="데이터 점검 완료"
        footer={
          <button
            type="button"
            className="amgi-btn amgi-btn-primary"
            onClick={() => setDbProblems(null)}
          >
            확인
          </button>
        }
      >
        {dbProblems && dbProblems.length === 0 ? (
          <p className="amgi-prose amgi-sheet-text">
            모든 카드와 학습 기록이 정상입니다. (불필요한 공간도 함께 정리했어요)
          </p>
        ) : (
          <div className="amgi-stack">
            <p className="amgi-sheet-note">다음 항목을 확인하고 복구했습니다:</p>
            <ul className="amgi-file-sample-list">
              {(dbProblems ?? []).map((p, idx) => (
                <li key={idx}>{p}</li>
              ))}
            </ul>
          </div>
        )}
      </SheetOrDialog>

      {/* Media Check Sheet */}
      <SheetOrDialog
        open={mediaSheetOpen}
        onClose={() => {
          if (!mediaActionBusy) setMediaSheetOpen(false);
        }}
        title="안 쓰는 사진·음성 정리"
        footer={
          <button
            type="button"
            className="amgi-btn amgi-btn-secondary"
            disabled={mediaActionBusy}
            onClick={() => setMediaSheetOpen(false)}
          >
            닫기
          </button>
        }
      >
        {mediaLoading ? (
          <p className="amgi-sheet-note">사진과 음성 파일을 확인하는 중...</p>
        ) : mediaResult ? (
          <div className="amgi-stack">
            <div className="amgi-stat-pair-grid">
              <div className="amgi-card amgi-card-flat amgi-stat-pair-box">
                <span className="amgi-stat-pair-label">카드에 없는 누락 파일</span>
                <span className="amgi-stat-pair-val">
                  {(mediaResult.missing ?? []).length}개
                </span>
              </div>
              <div className="amgi-card amgi-card-flat amgi-stat-pair-box">
                <span className="amgi-stat-pair-label">사용하지 않는 파일</span>
                <span className="amgi-stat-pair-val">
                  {(mediaResult.unused ?? []).length}개
                </span>
              </div>
            </div>

            {(mediaResult.missing ?? []).length === 0 &&
              (mediaResult.unused ?? []).length === 0 &&
              !mediaResult.haveTrash && (
                <p className="amgi-sheet-note">
                  정리할 파일이 없습니다. 모든 사진과 음성이 깔끔하게 연결되어 있어요.
                </p>
              )}

            {(mediaResult.unused ?? []).length > 0 && (
              <>
                <ul className="amgi-file-sample-list">
                  {mediaResult.unused.slice(0, 30).map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                  {mediaResult.unused.length > 30 && (
                    <li>외 {mediaResult.unused.length - 30}개</li>
                  )}
                </ul>
                <button
                  type="button"
                  className="amgi-btn amgi-btn-danger"
                  disabled={mediaActionBusy}
                  onClick={() => void handleTrashUnusedMedia()}
                >
                  {mediaActionBusy ? '옮기는 중...' : '안 쓰는 파일 휴지통으로 옮기기'}
                </button>
              </>
            )}

            {mediaResult.haveTrash && (
              <div className="amgi-stack">
                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary"
                  disabled={mediaActionBusy}
                  onClick={() => void handleEmptyMediaTrash()}
                >
                  휴지통 완전히 비우기
                </button>
                <button
                  type="button"
                  className="amgi-btn amgi-btn-ghost"
                  disabled={mediaActionBusy}
                  onClick={() => void handleRestoreMediaTrash()}
                >
                  휴지통 복구
                </button>
              </div>
            )}
          </div>
        ) : null}
      </SheetOrDialog>

      {/* Empty Cards Sheet */}
      <SheetOrDialog
        open={emptySheetOpen}
        onClose={() => setEmptySheetOpen(false)}
        dismissible={!emptyRemoving}
        title="빈 카드 정리"
        footer={
          <button
            type="button"
            className="amgi-btn amgi-btn-secondary"
            disabled={emptyRemoving}
            onClick={() => setEmptySheetOpen(false)}
          >
            닫기
          </button>
        }
      >
        {emptyLoading ? (
          <p className="amgi-sheet-note">비어 있는 카드가 있는지 찾는 중...</p>
        ) : emptyReport ? (
          <div className="amgi-stack">
            <EmptyCardsSummary plan={emptyPlan} />
            {emptyCardIds.length > 0 && (
              <>
                <button
                  type="button"
                  className="amgi-btn amgi-btn-danger"
                  disabled={emptyRemoving}
                  onClick={() => void handleDeleteEmptyCards()}
                >
                  {emptyRemoving
                    ? '삭제하는 중...'
                    : `빈 카드 ${emptyCardIds.length}장 삭제하기`}
                </button>
              </>
            )}
          </div>
        ) : null}
      </SheetOrDialog>

      {/* Update Sheet */}
      <SheetOrDialog
        open={updateSheetOpen}
        onClose={() => setUpdateSheetOpen(false)}
        dismissible={!updateApplying}
        title="업데이트 확인"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={updateApplying}
              onClick={() => setUpdateSheetOpen(false)}
            >
              닫기
            </button>
            {!updateUnsupported && updateStatus?.available && (
              <button
                type="button"
                className="amgi-btn amgi-btn-primary"
                disabled={updateApplying || updateChecking || apkDownloading}
                onClick={() => void handleApplyUpdate()}
              >
                {updateApplying || apkDownloading ? '업데이트 중...' : '지금 업데이트'}
              </button>
            )}
          </>
        }
      >
        <div className="amgi-stack">
          <p className="amgi-prose amgi-sheet-text">
            {updateMessage || `현재 버전 ${appVersionLabel}을 사용 중입니다.`}
          </p>
          {updateStatus?.notes && (
            <pre className="amgi-error-detail">{updateStatus.notes}</pre>
          )}
        </div>
      </SheetOrDialog>

      {/* Device & App Info Sheet */}
      <SheetOrDialog
        open={infoSheetOpen}
        onClose={() => setInfoSheetOpen(false)}
        title="기기 및 앱 정보"
        footer={
          <button
            type="button"
            className="amgi-btn amgi-btn-primary"
            onClick={() => setInfoSheetOpen(false)}
          >
            확인
          </button>
        }
      >
        <div className="amgi-card amgi-card-list amgi-info-kv-list">
          <div className="amgi-row amgi-info-kv-row">
            <span className="amgi-info-kv-key">앱 버전</span>
            <span className="amgi-info-kv-val">
              {appVersionLabel}
              {info?.build ? ` (${info.build})` : ''}
            </span>
          </div>
          <div className="amgi-row amgi-info-kv-row">
            <span className="amgi-info-kv-key">버전 구분</span>
            <span className="amgi-info-kv-val">{flavorLabel}</span>
          </div>
          <div className="amgi-row amgi-info-kv-row">
            <span className="amgi-info-kv-key">화면 버전</span>
            <span className="amgi-info-kv-val">{uiVersionLabel}</span>
          </div>
          <div className="amgi-row amgi-info-kv-row">
            <span className="amgi-info-kv-key">학습 엔진</span>
            <span className="amgi-info-kv-val">{engineVersionLabel}</span>
          </div>
          <div className="amgi-row amgi-info-kv-row">
            <span className="amgi-info-kv-key">기기</span>
            <span className="amgi-info-kv-val">{info?.device || '—'}</span>
          </div>
          <div className="amgi-row amgi-info-kv-row">
            <span className="amgi-info-kv-key">마지막 동기화</span>
            <span className="amgi-info-kv-val">{formatSyncTime(syncStatus?.lastSync)}</span>
          </div>
          <div className="amgi-row amgi-info-kv-row">
            <span className="amgi-info-kv-key">보관 파일 크기</span>
            <span className="amgi-info-kv-val">
              {collectionStatus ? formatSize(collectionStatus.size) : '—'}
            </span>
          </div>
        </div>
      </SheetOrDialog>
    </div>
  );
};
