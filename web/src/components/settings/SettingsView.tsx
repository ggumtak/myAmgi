import { StudyReminderSettings } from './StudyReminderSettings';
import React from 'react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as anki from '../../anki';
import { useApp, useAppSync, type PrefTheme } from '../../context/AppContext';
import { useDroppedImport } from '../../useDroppedImport';
import { useMaterial } from '../../jlpt/availability';
import { HOME_PREF } from '../../jlpt/constants';
import { useStudyGame } from '../../gameGate';
import {
  host,
  HostApiError,
  uploadHostFile,
  type BackupEntry,
  type BackupListResponse,
  type CollectionStatus,
  type UpdateStatusResponse,
  type ReminderStatus,
} from '../../host';
import { busyUpdateMessage, readUpdateStatus, resolveUpdateAction, scheduleSettingsReload } from '../../updateNotice';
import {
  ActionMenu,
  IconArrowLeft,
  IconCheck,
  IconChevronRight,
  IconCopy,
  IconDownload,
  IconRefresh,
  IconSpark,
  IconUpload,
  SectionCard,
  SettingRow,
  SheetOrDialog,
  Switch,
  useToast,
} from '../../ui';
import { TagManagerSheet } from '../shared/TagManagerSheet';
import { EmptyCardsSummary } from '../shared/EmptyCardsSummary';
import { ConfirmDelete, ConfirmEmptyCards } from '../shared/ConfirmDelete';
import { useCollectionExport } from '../shared/useCollectionExport';
import {
  AUDIO_RATE_CHOICES,
  FONT_SCALE_MAX,
  FONT_SCALE_MIN,
  FONT_SCALE_PRESETS,
  FONT_SCALE_STEP,
  LINE_HEIGHT_PRESETS,
  SPEED_FOCUS_CHOICES,
  resolveAudioRate,
  resolveFontScale,
  resolveInterruptAudio,
  resolveKeepScreenOn,
  resolveLineHeight,
  resolveSpeedFocusAutoReveal,
  resolveSpeedFocusSecs,
  resolveSwipeGrading,
  resolveTapToFlip,
  resolveTwoButtonMode,
} from '../../studyPrefs';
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
import { copy } from '../../copy/remaining';
import { copy as editCopy } from '../../copy/edits';
import { UPDATE_AUTO_PREF } from '../../useUpdateNotice';
import { copyText } from '../../clipboard';
import { formatSyncTime, SyncCard } from '../sync/SyncCard';
import { countBoundKeys, resolveBindings, resolveVolumeKeysEnabled } from '../../keybindings';
import { KeyBindingsPage } from './KeyBindingsPage';
import { SettingsHome, type SettingsCategorySummary } from './SettingsHome';
import {
  backToSettingsList,
  isSettingsFromStudy,
  markEnteredFromList,
  parseSettingsSubPath,
  settingsPageHash,
  type SettingsPageId,
} from './settingsPages';
import {
  aboutSummary,
  backupSummary,
  buildBackupKeepChoices,
  buildLearnAheadChoices,
  formatAudioRateLabel,
  formatLearnAheadLabel,
  formatLineHeightLabel,
  formatSpeedFocusLabel,
  mediaTrashCount,
  stepFontScale,
  studySummary,
  syncSummary,
} from './settingsSummary';
import './settings.css';

const OfflineTransfer = lazy(() => import('./OfflineTransfer'));

const THEME_OPTIONS: Array<{ value: PrefTheme; label: string; desc: string }> = [
  { value: 'auto', label: '자동', desc: '기기 설정' },
  { value: 'light', label: '밝음', desc: '주간용' },
  { value: 'dark', label: '어둠', desc: '야간용' },
  { value: 'eink', label: '흑백', desc: '색상 없음' },
];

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

function getFlavorLabel(flavor: string | undefined, platform: string | undefined): string {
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
    setPrefs,
    prefTheme,
    resolvedTheme,
    bumpCollection,
    collectionVersion,
    navigate,
    registerBackHandler,
  } = useApp();
  const game = useStudyGame();
  const { syncStatus, updateProgress } = useAppSync();
  const { page, openUpdate } = parseSettingsSubPath(subPath);
  const hasJlpt = useMaterial(collectionVersion, page === 'study');
  const fromStudy = isSettingsFromStudy(subPath);
  const { showToast } = useToast();

  const isEinkTheme = resolvedTheme === 'eink';

  // Anki Preferences state (loaded independently so SettingsHome & host-pref screens never block)
  const [ankiPrefs, setAnkiPrefs] = useState<anki.Preferences | null>(null);
  const [ankiPrefsLoading, setAnkiPrefsLoading] = useState(true);
  const [ankiPrefsError, setAnkiPrefsError] = useState<string | null>(null);

  // Backups & Updates metadata
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [backupRead, setBackupRead] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [reminder, setReminder] = useState<ReminderStatus | null>(null);
  const [backupKeep, setBackupKeep] = useState<number>(20);
  const [autoBackup, setAutoBackup] = useState<{ keep?: number; failed: boolean }>({ failed: false });
  const [collectionStatus, setCollectionStatus] = useState<CollectionStatus | null>(null);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatusResponse | null>(null);
  const [updateUnsupported, setUpdateUnsupported] = useState(false);

  // Pickers
  const [lineHeightMenuOpen, setLineHeightMenuOpen] = useState(false);
  const [backupKeepMenuOpen, setBackupKeepMenuOpen] = useState(false);
  const [rolloverSheetOpen, setRolloverSheetOpen] = useState(false);
  const [rolloverCustomOpen, setRolloverCustomOpen] = useState(false);
  const [learnAheadMenuOpen, setLearnAheadMenuOpen] = useState(false);
  const [audioRateMenuOpen, setAudioRateMenuOpen] = useState(false);
  const [speedFocusMenuOpen, setSpeedFocusMenuOpen] = useState(false);
  const [pomodoroMenu, setPomodoroMenu] = useState<'focus' | 'break' | null>(null);
  const pomodoro = useMemo(() => pomodoroSettings(prefs), [prefs]);
  const [newMixMenuOpen, setNewMixMenuOpen] = useState(false);
  const [tagManagerOpen, setTagManagerOpen] = useState(false);

  // .colpkg full Anki settings + collection import
  const colpkgInputRef = useRef<HTMLInputElement | null>(null);
  const [colpkgPending, setColpkgPending] = useState<{ path: string; name: string } | null>(null);
  useDroppedImport(colpkgPending?.path);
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
  const [confirming, setConfirming] = useState<'trash' | 'empty' | null>(null);
  const { exporting: exportingColpkg, exportCollection } = useCollectionExport();

  const [updateSheetOpen, setUpdateSheetOpen] = useState(false);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateApplying, setUpdateApplying] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);
  const updateRequest = useRef(0);
  const closeUpdate = () => {
    updateRequest.current++;
    setUpdateChecking(false);
    setUpdateApplying(false);
    setUpdateSheetOpen(false);
  };
  useEffect(() => {
    window.addEventListener('hashchange', closeUpdate);
    return () => {
      updateRequest.current++;
      window.removeEventListener('hashchange', closeUpdate);
    };
  }, []);
  const beginUpdateRequest = () => {
    const request = ++updateRequest.current;
    const hash = window.location.hash;
    return () => request !== updateRequest.current || window.location.hash !== hash;
  };

  const [copyingLog, setCopyingLog] = useState(false);
  const [copyingDiagnostics, setCopyingDiagnostics] = useState(false);

  // Loads Anki preferences independently without blocking non-Anki settings pages.
  const hasLoadedAnkiRef = useRef(false);
  /** Counts the changes made here, so that an older read or write never covers a newer one. */
  const ankiPrefsChangeRef = useRef(0);
  const loadAnkiPrefs = useCallback(async () => {
    const change = ankiPrefsChangeRef.current;
    const firstLoad = !hasLoadedAnkiRef.current;
    if (firstLoad) setAnkiPrefsLoading(true);
    setAnkiPrefsError(null);
    try {
      const loadedAnkiPrefs = await anki.getPreferences();
      if (change === ankiPrefsChangeRef.current) setAnkiPrefs(loadedAnkiPrefs);
      hasLoadedAnkiRef.current = true;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Anki 설정을 불러오는 중 문제가 발생했습니다.';
      if (!firstLoad) {
        showToast(msg, 'error');
        return;
      }
      setAnkiPrefsError(msg);
    } finally {
      setAnkiPrefsLoading(false);
    }
  }, [showToast]);

  const showBackups = useCallback((res: BackupListResponse) => {
    setBackups(res.backups ?? []);
    setBackupRead('ready');
    // A `backup.keep` pref still wins at render time (effectiveBackupKeep).
    setBackupKeep(res.keep ?? 20);
    setAutoBackup({ keep: res.autoKeep, failed: Boolean(res.autoFailedAt) });
  }, []);

  const loadHostMeta = useCallback(async () => {
    const [, colRes] = await Promise.all([
      host.backupList().then(showBackups, () => setBackupRead('failed')),
      host.collectionStatus().catch(() => null),
    ]);
    if (colRes) setCollectionStatus(colRes);
  }, [showBackups]);

  const loadAll = useCallback(async () => {
    await Promise.all([loadAnkiPrefs(), loadHostMeta()]);
  }, [loadAnkiPrefs, loadHostMeta]);

  // A restore, an import or a sync can replace the stored preferences while this is open.
  useEffect(() => {
    void loadAnkiPrefs();
  }, [loadAnkiPrefs, collectionVersion]);

  const needsHostMeta =
    page === null || page === 'backup' || page === 'tools' || page === 'about';
  const hostMetaLoadedRef = useRef(false);
  useEffect(() => {
    if (!needsHostMeta || hostMetaLoadedRef.current) return;
    hostMetaLoadedRef.current = true;
    void loadHostMeta();
  }, [needsHostMeta, loadHostMeta]);

  const remindersSupported = info?.studyReminders === true;
  useEffect(() => {
    if (page !== null || !remindersSupported) return;
    let cancelled = false;
    host.reminderStatus().then((next) => {
      if (!cancelled) setReminder(next);
    }).catch(() => undefined); // The study page shows the failure and a retry.
    return () => {
      cancelled = true;
    };
  }, [page, remindersSupported]);

  const needsUpdateStatus = page === null || page === 'about' || openUpdate;
  const updateStatusLoadedRef = useRef(false);
  useEffect(() => {
    if (!info || !needsUpdateStatus) return;
    if (info.platform !== 'android') {
      setUpdateUnsupported(true);
      setUpdateStatus({ supported: false, currentVersion: info.appVersion });
      return;
    }
    if (updateStatusLoadedRef.current) return;
    let cancelled = false;
    readUpdateStatus(host.updateStatus, () => cancelled)
      .then((upd) => {
        if (cancelled || !upd) return;
        updateStatusLoadedRef.current = true;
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
  }, [info, needsUpdateStatus]);

  const refreshBackups = useCallback(async () => {
    try {
      showBackups(await host.backupList());
    } catch {
      setBackupRead('failed');
    }
  }, [showBackups]);

  const patchAnkiPrefs = async (
    group: 'reviewing' | 'scheduling' | 'editing',
    patch: Parameters<typeof anki.patchPreferences>[1],
    onSaved?: () => void
  ) => {
    if (!ankiPrefs) return;
    const change = ++ankiPrefsChangeRef.current;
    setAnkiPrefs((prev) => prev && anki.withPatch(prev, group, patch));
    try {
      const saved = await anki.patchPreferences(group, patch);
      if (change === ankiPrefsChangeRef.current) setAnkiPrefs(saved);
      onSaved?.();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '설정을 저장하지 못했습니다.',
        'error'
      );
      void loadAnkiPrefs();
    }
  };

  const updateAnkiReviewingPref = (
    patch: Partial<{
      showIntervalsOnButtons: boolean;
      showRemainingDueCounts: boolean;
      interruptAudioWhenAnswering: boolean;
    }>
  ) => patchAnkiPrefs('reviewing', patch);

  const updateAnkiSchedulingPref = (
    patch: Partial<{
      rollover: number;
      learnAheadSecs: number;
      newReviewMix: number;
      dayLearnFirst: boolean;
    }>,
    successMsg?: string
  ) =>
    patchAnkiPrefs('scheduling', patch, () => {
      bumpCollection();
      if (successMsg) showToast(successMsg, 'success');
    });

  const updateAnkiEditingPref = (
    patch: Partial<{
      pasteStripsFormatting: boolean;
      addingDefaultsToCurrentDeck: boolean;
    }>
  ) => patchAnkiPrefs('editing', patch);

  const updateRolloverHour = async (hour: number) => {
    const clamped = ((Math.round(hour) % 24) + 24) % 24;
    await updateAnkiSchedulingPref(
      { rollover: clamped },
      `하루 시작 시각을 ${formatRolloverLabel(clamped)}로 맞췄습니다.`
    );
  };

  const handleApplyAnkiDefaults = async () => {
    try {
      const saved = await setPrefs({
        'study.twoButton': false,
        'study.autoPlayAudio': true,
      });
      if (saved) showToast('4버튼 학습과 소리 자동 재생을 켰습니다.', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '설정을 적용하지 못했습니다.',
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
        void host.importDiscard(uploaded.path);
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
      bumpCollection();
      showToast(
        err instanceof Error ? err.message : '컬렉션을 가져오지 못했습니다.',
        'error'
      );
    } finally {
      setColpkgBusy(false);
    }
  };

  // Pref values resolved via shared studyPrefs contracts
  const twoButtonMode = resolveTwoButtonMode(prefs);
  const leftHandedMode = prefs['study.leftHanded'] === true;
  const tapToFlip = resolveTapToFlip(prefs);
  const swipeToGrade = resolveSwipeGrading(prefs);
  const keepScreenOn = resolveKeepScreenOn(prefs);
  const audioRate = resolveAudioRate(prefs);
  const speedFocusSecs = resolveSpeedFocusSecs(prefs);
  const speedFocusAutoReveal = resolveSpeedFocusAutoReveal(prefs);
  const volumeKeys = resolveVolumeKeysEnabled(prefs);
  const autoPlayAudio = prefs['study.autoPlayAudio'] !== false;
  const hanjaTap = prefs['study.hanjaTap'] !== false;

  const fontScale = resolveFontScale(prefs);
  const fontScalePct = Math.round(fontScale * 100);
  const lineHeight = resolveLineHeight(prefs);
  const lineHeightLabel = formatLineHeightLabel(lineHeight, LINE_HEIGHT_PRESETS);

  const ankiPrefsReady = ankiPrefs !== null;
  const showIntervals = ankiPrefs?.reviewing?.showIntervalsOnButtons !== false;
  const showRemaining = ankiPrefs?.reviewing?.showRemainingDueCounts !== false;
  const interruptAudio = resolveInterruptAudio(ankiPrefs?.reviewing);
  const rolloverHour = ankiPrefs?.scheduling?.rollover ?? 4;
  const learnAheadSecs = ankiPrefs?.scheduling?.learnAheadSecs ?? 1200;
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
      // It may have failed after the collection was replaced.
      bumpCollection();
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
    const cancelled = beginUpdateRequest();
    try {
      const res = await resolveUpdateAction(await host.updateCheck(), host.updateStatus, cancelled);
      if (!res) return;
      if (!res?.inProgress) setUpdateStatus(res);
      if (res?.inProgress) {
        setUpdateMessage(busyUpdateMessage(res));
      } else if (res?.supported === false) {
        setUpdateUnsupported(true);
        setUpdateMessage('최신 버전은 GitHub 릴리스에서 확인할 수 있습니다.');
      } else if (res?.available) {
        setUpdateMessage(`새 버전(${res.version || '최신'})이 준비되었습니다.`);
      } else if (res?.error || res?.message) {
        setUpdateMessage(res.error || res.message || null);
      } else {
        setUpdateMessage(null);
        setUpdateSheetOpen(false);
        showToast('이미 최신 버전을 사용 중입니다.', 'success');
      }
    } catch (err) {
      if (cancelled()) return;
      if (err instanceof HostApiError && err.status === 501) {
        setUpdateUnsupported(true);
        setUpdateMessage('최신 버전은 GitHub 릴리스에서 확인할 수 있습니다.');
      } else {
        setUpdateMessage(
          err instanceof Error && err.message ? err.message : '업데이트를 확인하지 못했습니다.'
        );
      }
    } finally {
      if (!cancelled()) setUpdateChecking(false);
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
    const cancelled = beginUpdateRequest();
    let reloading = false;
    try {
      const result = await host.updateApply();
      if (cancelled()) return;
      if (result.inProgress && result.supported == null) {
        setUpdateApplying(false);
        setUpdateChecking(true);
        setUpdateMessage(busyUpdateMessage(result));
      }
      const res = await resolveUpdateAction(result, host.updateStatus, cancelled);
      if (!res) return;
      if (res?.inProgress && !(res.started && res.kind === 'apk')) {
        setUpdateMessage(busyUpdateMessage(res));
        return;
      }
      setUpdateStatus(res);
      if (result.applied && res.reloadRequired) {
        // UI bundle written to the OTA directory: reload to use it.
        reloading = true;
        setUpdateMessage('화면 업데이트를 적용했습니다. 앱을 다시 불러옵니다.');
        scheduleSettingsReload(cancelled);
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
      } else if (result.inProgress) {
        setUpdateMessage(`새 버전(${res.version || '최신'})이 준비되었습니다.`);
      } else {
        setUpdateMessage('업데이트를 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      }
    } catch (err) {
      if (cancelled()) return;
      if (err instanceof HostApiError && err.status === 501) {
        setUpdateUnsupported(true);
        setUpdateMessage('최신 버전은 GitHub 릴리스에서 확인할 수 있습니다.');
      } else {
        setUpdateMessage(
          err instanceof Error && err.message ? err.message : '업데이트를 적용하지 못했습니다.'
        );
      }
    } finally {
      // Keep the button disabled while the page is about to reload.
      if (!cancelled()) {
        setUpdateChecking(false);
        if (!reloading) setUpdateApplying(false);
      }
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

  // Back from a category page returns to the list (or straight back to Study when opened
  // via `?from=study`). Deep links without list history replace the hash with the list.
  useEffect(() => {
    if (!page) return;
    return registerBackHandler(() => {
      backToSettingsList({ fromStudy });
      return true;
    });
  }, [page, fromStudy, registerBackHandler]);

  const openCategory = useCallback(
    (id: SettingsPageId) => {
      navigate(settingsPageHash(id));
      markEnteredFromList();
    },
    [navigate]
  );

  const flavorLabel = getFlavorLabel(info?.flavor, info?.platform);
  const appVersionLabel = info?.appVersion || '—';
  const engineVersionLabel = info?.backendVersion || '—';
  const uiVersionLabel = info?.uiVersion || '내장 버전';
  const canCheckUpdate = info?.platform === 'android' && !updateUnsupported;
  const updateAvailable = canCheckUpdate && Boolean(updateStatus?.available);
  const lastBackup = backupSummary(
    backupRead === 'ready' || backups.length > 0 ? backups : backupRead === 'failed' ? 'failed' : null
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

  const handleCopyDiagnostics = async () => {
    if (copyingDiagnostics) return;
    setCopyingDiagnostics(true);
    try {
      const lines = [
        `myAmgi 진단 정보`,
        `- 앱 버전: ${appVersionLabel}${info?.build ? ` (빌드 ${info.build})` : ''}`,
        `- 버전 구분: ${flavorLabel}`,
        `- 화면 버전: ${uiVersionLabel}`,
        `- 학습 엔진: ${engineVersionLabel}`,
        `- 기기: ${info?.device || '—'}`,
        `- 테마: ${prefTheme} (적용: ${resolvedTheme})`,
        `- 마지막 동기화: ${formatSyncTime(syncStatus?.lastSync)}`,
        `- 보관 파일 크기: ${collectionStatus ? formatSize(collectionStatus.size) : '—'}`,
      ];
      await copyText(lines.join('\n'));
      showToast('진단 정보를 클립보드에 복사했습니다.', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '진단 정보를 복사하지 못했습니다.',
        'error'
      );
    } finally {
      setCopyingDiagnostics(false);
    }
  };

  const summaries: Record<SettingsPageId, SettingsCategorySummary> = {
    sync: syncSummary(syncStatus),
    study: studySummary({
      twoButton: twoButtonMode,
      tapToFlip,
      swipeToGrade: isEinkTheme ? false : swipeToGrade,
      pomodoroEnabled: pomodoro.enabled,
      pomodoroFocusMin: pomodoro.focusMin,
      reminder,
    }),
    keys: {
      text: `단축키 ${countBoundKeys(resolveBindings(prefs))}개${volumeKeys ? ' · 볼륨 키 켬' : ''}`,
    },
    display: {
      text: `${THEME_OPTIONS.find((o) => o.value === prefTheme)?.label ?? '자동'} · 글자 ${fontScalePct}%`,
    },
    backup: autoBackup.failed ? { text: '최근 자동 백업에 실패했어요', alert: true }
      : info?.offlineTransfer ? { ...lastBackup, text: `${lastBackup.text} · 기기 옮기기` } : lastBackup,
    tools: { text: '노트 편집 · 태그 · 점검 · 정리' },
    about: aboutSummary(appVersionLabel, updateAvailable, updateStatus?.version),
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
    description?: string,
    disabled = false
  ) => {
    const row = (
      <SettingRow
        label={label}
        description={description}
        htmlFor={id}
        disabled={disabled}
        control={<Switch id={id} checked={checked} disabled={disabled} onChange={onChange} />}
      />
    );
    return disabled ? <div className="amgi-setting-row-dimmed">{row}</div> : row;
  };

  const maybeDimmed = (disabled: boolean, content: React.ReactNode) =>
    disabled ? <div className="amgi-setting-row-dimmed">{content}</div> : content;

  const ankiInlineBanner = ankiPrefsError ? (
    <div className="amgi-settings-inline-banner is-error" role="alert">
      <span className="amgi-settings-inline-banner-text">
        컬렉션 설정을 불러오지 못했어요 ({ankiPrefsError})
      </span>
      <button
        type="button"
        className="amgi-btn amgi-btn-secondary amgi-btn-sm"
        onClick={() => void loadAnkiPrefs()}
      >
        다시 시도
      </button>
    </div>
  ) : ankiPrefsLoading && !ankiPrefsReady ? (
    <div className="amgi-settings-inline-banner" role="status" aria-live="polite">
      <span className="amgi-settings-inline-banner-text">컬렉션 설정을 불러오는 중…</span>
    </div>
  ) : null;

  const learnAheadChoices = useMemo(
    () => buildLearnAheadChoices(learnAheadSecs),
    [learnAheadSecs]
  );

  const backupKeepChoices = useMemo(
    () => buildBackupKeepChoices(effectiveBackupKeep),
    [effectiveBackupKeep]
  );

  const audioRateChoices = useMemo(() => {
    const base = AUDIO_RATE_CHOICES.map((rate) => ({
      rate: rate as number,
      label: formatAudioRateLabel(rate),
      selected: Math.abs(audioRate - rate) < 0.02,
    }));
    if (!base.some((c) => c.selected)) {
      base.push({
        rate: audioRate,
        label: `${formatAudioRateLabel(audioRate)} (현재 설정)`,
        selected: true,
      });
      base.sort((a, b) => a.rate - b.rate);
    }
    return base;
  }, [audioRate]);

  const speedFocusChoices = useMemo(() => {
    const base = SPEED_FOCUS_CHOICES.map((secs) => ({
      secs: secs as number,
      label: secs === 0 ? '끔' : `${secs}초`,
      selected: speedFocusSecs === secs,
    }));
    if (!base.some((c) => c.selected)) {
      base.push({
        secs: speedFocusSecs,
        label: `${speedFocusSecs}초 (현재 설정)`,
        selected: true,
      });
      base.sort((a, b) => a.secs - b.secs);
    }
    return base;
  }, [speedFocusSecs]);

  const lineHeightChoices = useMemo(() => {
    const base = LINE_HEIGHT_PRESETS.map((opt) => ({
      value: opt.value as number,
      label: `${opt.label} (${opt.value})`,
      selected: Math.abs(lineHeight - opt.value) < 0.02,
    }));
    if (!base.some((c) => c.selected)) {
      base.push({
        value: lineHeight,
        label: `사용자 지정 (${Number(lineHeight.toFixed(2))})`,
        selected: true,
      });
      base.sort((a, b) => a.value - b.value);
    }
    return base;
  }, [lineHeight]);

  const missingMedia = mediaResult?.missing ?? [];
  const unusedMedia = mediaResult?.unused ?? [];
  const trashCount = mediaTrashCount(mediaResult?.report);

  return (
    <div className="amgi-settings-page">
      {page === null && (
        <>
          {canCheckUpdate && (
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary amgi-btn-block"
              disabled={updateChecking || updateApplying || apkDownloading}
              onClick={() => void handleCheckUpdate()}
            >
              <IconRefresh size={20} aria-hidden="true" />
              {updateChecking ? '업데이트 확인 중…' : '업데이트 확인'}
              {updateAvailable && (
                <span className="amgi-setting-pill amgi-setting-pill--accent">새 버전</span>
              )}
            </button>
          )}
          <SettingsHome summaries={summaries} onOpen={openCategory} />
        </>
      )}

      {page === 'sync' && (
        <SectionCard>
          <SyncCard />
        </SectionCard>
      )}

      {page === 'study' && (
        <>
          <StudyReminderSettings />
          <SectionCard title="학습 화면">
            {hasJlpt && switchRow(
              'pref-jlpt-home', '학습 홈에 오늘의 JLPT 표시', prefs[HOME_PREF] !== false,
              (next) => void setPref(HOME_PREF, next)
            )}
            {switchRow(
              'pref-study-twobutton',
              '2버튼 학습',
              twoButtonMode,
              (next) => void setPref('study.twoButton', next),
              '모름 · 암기 완료 두 버튼만 보여줘요'
            )}
            {switchRow(
              'pref-study-lefthanded',
              '왼손 모드',
              leftHandedMode,
              (next) => void setPref('study.leftHanded', next),
              '추가 버튼과 2버튼 위치를 왼손에 맞게 바꿔요'
            )}
            {switchRow(
              'pref-study-taptoflip',
              '카드 탭해서 뒤집기',
              tapToFlip,
              (next) => void setPref('study.tapToFlip', next),
              '앞면 빈 곳을 가볍게 눌러 정답을 확인해요'
            )}
            {switchRow(
              'pref-study-swipe',
              '스와이프 채점',
              isEinkTheme ? false : swipeToGrade,
              (next) => void setPref('study.swipeToGrade', next),
              isEinkTheme
                ? '흑백 테마에서는 자동으로 꺼져요'
                : '정답 화면에서 오른쪽은 알맞음, 왼쪽은 다시로 채점해요',
              isEinkTheme
            )}
            {switchRow(
              'pref-study-hanjatap',
              '한자 바로보기',
              hanjaTap,
              (next) => void setPref('study.hanjaTap', next),
              '카드 속 한자를 누르면 뜻과 읽기를 바로 보여줘요'
            )}
            {switchRow(
              'pref-study-keepscreen',
              '학습 중 화면 꺼짐 방지',
              keepScreenOn,
              (next) => void setPref('study.keepScreenOn', next),
              '카드를 보는 동안 화면이 자동으로 꺼지지 않게 유지해요'
            )}
            {ankiInlineBanner}
            {switchRow(
              'pref-anki-intervals',
              '버튼에 다음 복습 간격',
              showIntervals,
              (next) => void updateAnkiReviewingPref({ showIntervalsOnButtons: next }),
              '채점 버튼 위에 다음 복습까지 남은 기간을 표시해요',
              !ankiPrefsReady
            )}
            {switchRow(
              'pref-anki-remaining',
              '남은 카드 수 표시',
              showRemaining,
              (next) => void updateAnkiReviewingPref({ showRemainingDueCounts: next }),
              '상단에 오늘 남은 새·학습·복습 카드 수를 보여줘요',
              !ankiPrefsReady
            )}
            <SettingRow
              label="Anki 기본 4버튼 적용"
              description="4버튼 채점과 소리 자동 재생을 한 번에 켜요"
              onClick={() => void handleApplyAnkiDefaults()}
              control={<IconSpark size={20} />}
            />
          </SectionCard>

          <SectionCard title={game ? game.soundTitle : '카드 소리'}>
            {switchRow(
              'pref-study-autoplay',
              '소리 자동 재생',
              autoPlayAudio,
              (next) => void setPref('study.autoPlayAudio', next),
              '카드가 열릴 때 앞면·뒷면 음성을 자동으로 들려줘요'
            )}
            {switchRow(
              'pref-anki-interrupt-audio',
              '답하면 소리 멈추기',
              interruptAudio,
              (next) => void updateAnkiReviewingPref({ interruptAudioWhenAnswering: next }),
              '채점하고 다음 카드로 넘어가면 재생 중인 소리를 바로 멈춰요',
              !ankiPrefsReady
            )}
            <SettingRow
              label="오디오 재생 속도"
              description="카드 음성과 읽어주기 재생 속도를 조절해요"
              onClick={() => setAudioRateMenuOpen(true)}
              control={valueTrigger(formatAudioRateLabel(audioRate))}
            />
            {game && game.feedbackSettings(prefs, isEinkTheme).map(row => (
              <React.Fragment key={row.id}>
                {switchRow(row.id, row.label, row.checked, next => void setPref(row.key, next), row.description, isEinkTheme)}
              </React.Fragment>
            ))}
          </SectionCard>

          <SectionCard title="집중 · 타이머">
            <SettingRow
              label="스피드 포커스 알림"
              description="한 카드에서 오래 머물면 가볍게 알려줘요"
              onClick={() => setSpeedFocusMenuOpen(true)}
              control={valueTrigger(formatSpeedFocusLabel(speedFocusSecs))}
            />
            {switchRow(
              'pref-study-speedfocus-reveal',
              '알림 시 정답 자동 보기',
              speedFocusAutoReveal,
              (next) => void setPref('study.speedFocusAutoReveal', next),
              '설정한 시간이 지나면 정답 화면을 자동으로 펼쳐줘요',
              speedFocusSecs <= 0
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
            {maybeDimmed(
              !pomodoro.enabled,
              <SettingRow
                label="집중 시간"
                description="카드를 보고 있는 시간만 세요"
                disabled={!pomodoro.enabled}
                onClick={() => setPomodoroMenu('focus')}
                control={valueTrigger(`${pomodoro.focusMin}분`)}
              />
            )}
            {maybeDimmed(
              !pomodoro.enabled,
              <SettingRow
                label="쉬는 시간"
                description="집중이 끝나면 이 시간만큼 쉬어요"
                disabled={!pomodoro.enabled}
                onClick={() => setPomodoroMenu('break')}
                control={valueTrigger(`${pomodoro.breakMin}분`)}
              />
            )}
          </SectionCard>

          <SectionCard title="일정">
            {ankiInlineBanner}
            {maybeDimmed(
              !ankiPrefsReady,
              <SettingRow
                label="하루 시작 시각"
                description="새 날의 복습 카드가 열리는 기준 시각이에요"
                disabled={!ankiPrefsReady}
                onClick={() => {
                  setRolloverCustomOpen(false);
                  setRolloverSheetOpen(true);
                }}
                control={valueTrigger(ankiPrefsReady ? formatRolloverLabel(rolloverHour) : '—')}
              />
            )}
            {maybeDimmed(
              !ankiPrefsReady,
              <SettingRow
                label="예정 시간 전 미리 보기"
                description="다음 학습 카드가 설정 시간 내에 예정되어 있으면 바로 보여줘요"
                disabled={!ankiPrefsReady}
                onClick={() => setLearnAheadMenuOpen(true)}
                control={valueTrigger(ankiPrefsReady ? formatLearnAheadLabel(learnAheadSecs) : '—')}
              />
            )}
            {maybeDimmed(
              !ankiPrefsReady,
              <SettingRow
                label="새 카드와 복습 순서"
                description="오늘의 새 카드와 복습 카드를 섞어 보여줄 순서예요"
                disabled={!ankiPrefsReady}
                onClick={() => setNewMixMenuOpen(true)}
                control={valueTrigger(ankiPrefsReady ? newReviewMixLabel : '—')}
              />
            )}
            {switchRow(
              'pref-anki-daylearn',
              '하루 넘긴 학습 카드 먼저',
              dayLearnFirst,
              (next) => void updateAnkiSchedulingPref({ dayLearnFirst: next }),
              '간격이 하루 이상인 학습 카드를 일반 복습보다 먼저 보여줘요',
              !ankiPrefsReady
            )}
          </SectionCard>
        </>
      )}

      {page === 'keys' && <KeyBindingsPage />}

      {page === 'display' && (
        <>
          <section className="amgi-card amgi-display-preview" aria-label="카드 미리보기">
            <div className="amgi-display-preview-head">
              <span className="amgi-display-preview-badge">카드 미리보기</span>
              <span className="amgi-display-preview-meta">
                글자 {fontScalePct}% · 줄 간격 {lineHeight}
              </span>
            </div>
            <div
              className="amgi-display-preview-card"
              style={
                {
                  '--preview-scale': fontScale,
                  '--preview-lh': lineHeight,
                } as React.CSSProperties
              }
            >
              <div className="amgi-display-preview-front" lang="ja">約束</div>
              <hr className="amgi-display-preview-divider" />
              <div className="amgi-display-preview-back"><span lang="ja">やくそく</span> · 약속</div>
              <p className="amgi-display-preview-example">
                <span lang="ja">友だちと約束した。</span>
                <br />
                친구와 약속했어요.
              </p>
            </div>
          </section>

          <SectionCard>
            <div className="amgi-scale-row">
              <div className="amgi-scale-row-top">
                <span className="amgi-setting-text">
                  <span className="amgi-setting-label">카드 글자 크기</span>
                  <span className="amgi-setting-desc">75% ~ 175% 범위에서 세밀하게 조절해요</span>
                </span>
                <div className="amgi-scale-stepper">
                  <button
                    type="button"
                    className="amgi-btn amgi-btn-icon amgi-btn-sm amgi-btn-secondary amgi-scale-btn"
                    aria-label="글자 크기 작게"
                    disabled={fontScale <= FONT_SCALE_MIN + 0.001}
                    onClick={() =>
                      void setPref(
                        'study.fontScale',
                        stepFontScale(fontScale, -FONT_SCALE_STEP, FONT_SCALE_MIN, FONT_SCALE_MAX)
                      )
                    }
                    data-compact="true"
                  >
                    −
                  </button>
                  <span className="amgi-scale-val">{fontScalePct}%</span>
                  <button
                    type="button"
                    className="amgi-btn amgi-btn-icon amgi-btn-sm amgi-btn-secondary amgi-scale-btn"
                    aria-label="글자 크기 크게"
                    disabled={fontScale >= FONT_SCALE_MAX - 0.001}
                    onClick={() =>
                      void setPref(
                        'study.fontScale',
                        stepFontScale(fontScale, FONT_SCALE_STEP, FONT_SCALE_MIN, FONT_SCALE_MAX)
                      )
                    }
                    data-compact="true"
                  >
                    +
                  </button>
                </div>
              </div>
              <div className="amgi-scale-presets" role="group" aria-label="글자 크기 빠른 선택">
                {FONT_SCALE_PRESETS.map((preset) => {
                  const active = Math.abs(fontScale - preset) < 0.015;
                  return (
                    <button
                      key={preset}
                      type="button"
                      className="amgi-chip amgi-scale-preset-chip"
                      aria-pressed={active}
                      onClick={() => void setPref('study.fontScale', preset)}
                    >
                      {Math.round(preset * 100)}%
                    </button>
                  );
                })}
              </div>
            </div>
            <SettingRow
              label="카드 줄 간격"
              description="예문이나 설명이 긴 카드의 줄 사이 여백을 조절해요"
              onClick={() => setLineHeightMenuOpen(true)}
              control={valueTrigger(lineHeightLabel)}
            />
          </SectionCard>

          <SectionCard>
            <div className="amgi-theme-picker-wrap">
              <div className="amgi-theme-picker-head">
                <span className="amgi-theme-picker-title" id="settings-theme-label">
                  테마
                </span>
                <span className="amgi-theme-picker-subtitle">
                  선택하면 화면이 바로 바뀌어요
                </span>
              </div>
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
                      <span className="amgi-theme-picker-desc">{opt.desc}</span>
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
          </SectionCard>
        </>
      )}

      {page === 'backup' && (
        <>
          {info?.offlineTransfer && (
            <Suspense fallback={<p role="status">불러오는 중…</p>}>
              <OfflineTransfer formatDate={formatBackupDate} formatSize={formatSize} />
            </Suspense>
          )}
          {autoBackup.failed && (
            <p className="amgi-settings-footnote" role="status">
              최근 자동 백업에 실패해서 나중에 다시 시도하겠지만, 저장 공간에 여유가 있는지도 확인해 보세요.
            </p>
          )}
          <SectionCard title="이 기기의 Anki 백업">
            {backupRead === 'failed' && (
              <div className="amgi-settings-inline-banner is-error" role="alert">
                <span className="amgi-settings-inline-banner-text">
                  백업 목록을 불러오지 못했어요. 백업은 그대로 남아 있을 수 있어요.
                </span>
                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm"
                  onClick={() => void refreshBackups()}
                >
                  다시 시도
                </button>
              </div>
            )}
            <input
              ref={colpkgInputRef}
              type="file"
              accept=".colpkg"
              hidden
              onChange={(e) => void handlePickColpkgFile(e)}
            />
            <SettingRow
              label="지금 백업 만들기"
              description={backupRead === 'failed' ? '카드와 학습 기록만 저장' : `${lastBackup.text} · 카드와 학습 기록만 저장`}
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
              description="저장된 시점으로 카드와 학습 기록을 되돌려요"
              onClick={() => void handleOpenBackupManager()}
              control={
                <span className="amgi-setting-value-trigger">
                  {backupRead === 'ready' && (
                    <span className="amgi-setting-pill">{backups.length}개</span>
                  )}
                  {chevron}
                </span>
              }
            />
            <SettingRow
              label="백업 보관 개수"
              description={autoBackup.keep
                ? `자동 백업은 하루 한 번 만들어져요. 최근 ${autoBackup.keep}개는 설정한 개수와는 따로 보관해요.`
                : '직접 만들 때와 복원, 전체 가져오기, 서버 전체 받기 전에만 저장돼요. 넘으면 오래된 것부터 지워져요.'}
              onClick={() => setBackupKeepMenuOpen(true)}
              control={valueTrigger(`${effectiveBackupKeep}개`)}
            />
            <SettingRow
              label="전체 컬렉션 내보내기 (.colpkg)"
              description="모든 덱, 학습 기록, 미디어를 하나로 백업"
              onClick={() => void exportCollection()}
              disabled={exportingColpkg}
              control={
                exportingColpkg ? (
                  <span className="amgi-setting-pill">내보내는 중</span>
                ) : (
                  <IconUpload size={20} />
                )
              }
            />
            <SettingRow
              label=".colpkg 통째로 가져오기"
              description="덱과 기록, Anki 설정, 파일에 담긴 미디어"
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
          <p className="amgi-settings-footnote">
            이 기기의 일반 백업에는 미디어와 myAmgi {game ? game.backupLabel : '설정'}이 포함되지 않아요.
          </p>
        </>
      )}

      {page === 'tools' && (
        <>
          <SectionCard title="정리">
            <SettingRow
              label="태그 관리"
              description="태그 이름 바꾸기 · 안 쓰는 태그 정리"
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
              description="카드에서 쓰지 않거나 빠진 미디어 파일을 확인해요"
              onClick={handleOpenMediaCheck}
              control={chevron}
            />
            <SettingRow
              label="빈 카드 정리"
              description="앞면이 비어 있어 풀 수 없는 카드를 찾아 정리해요"
              onClick={handleOpenEmptyCards}
              control={chevron}
            />
          </SectionCard>

          <SectionCard title="노트 편집">
            {ankiInlineBanner}
            {switchRow(
              'pref-anki-strip-paste',
              '붙여넣을 때 서식 지우기',
              pasteStrips,
              (next) => void updateAnkiEditingPref({ pasteStripsFormatting: next }),
              '복사한 글의 글꼴·색상 같은 서식을 빼고 텍스트만 붙여넣어요',
              !ankiPrefsReady
            )}
            {switchRow(
              'pref-anki-add-current',
              '지금 보는 덱에 노트 추가',
              addToCurrentDeck,
              (next) => void updateAnkiEditingPref({ addingDefaultsToCurrentDeck: next }),
              '새 노트를 추가할 때 최근 선택한 덱 대신 현재 덱으로 맞춰요',
              !ankiPrefsReady
            )}
          </SectionCard>
        </>
      )}

      {page === 'about' && (
        <>
          <SectionCard title="앱 및 기기 정보">
            <div className="amgi-setting-row amgi-info-row">
              <span className="amgi-setting-label">앱 버전</span>
              <span className="amgi-info-value">
                {appVersionLabel}
                {info?.build ? ` (빌드 ${info.build})` : ''}
              </span>
            </div>
            <div className="amgi-setting-row amgi-info-row">
              <span className="amgi-setting-label">버전 구분</span>
              <span className="amgi-info-value">{flavorLabel}</span>
            </div>
            <div className="amgi-setting-row amgi-info-row">
              <span className="amgi-setting-label">화면 버전</span>
              <span className="amgi-info-value">{uiVersionLabel}</span>
            </div>
            <div className="amgi-setting-row amgi-info-row">
              <span className="amgi-setting-label">학습 엔진</span>
              <span className="amgi-info-value">{engineVersionLabel}</span>
            </div>
            {info?.engineSource && (
              <SettingRow
                label={copy['engine.source']}
                description={copy['engine.notice']}
                onClick={() => void host.platformOpenExternal(info.engineSource!)
                  .catch(() => showToast(copy['engine.openFail'], 'error'))}
                control={chevron}
              />
            )}
            <div className="amgi-setting-row amgi-info-row">
              <span className="amgi-setting-label">기기</span>
              <span className="amgi-info-value">{info?.device || '—'}</span>
            </div>
            <div className="amgi-setting-row amgi-info-row">
              <span className="amgi-setting-label">보관 파일 크기</span>
              <span className="amgi-info-value">
                {collectionStatus ? formatSize(collectionStatus.size) : '—'}
              </span>
            </div>
            <div className="amgi-setting-row amgi-info-row">
              <span className="amgi-setting-label">마지막 동기화</span>
              <span className="amgi-info-value">{formatSyncTime(syncStatus?.lastSync)}</span>
            </div>
            {canCheckUpdate && (
              <SettingRow
                label="업데이트 확인"
                description={
                  updateAvailable
                    ? `새 버전(${updateStatus?.version || '최신'})을 설치할 수 있어요`
                    : '최신 버전 여부를 확인해요'
                }
                disabled={updateChecking || updateApplying || apkDownloading}
                onClick={() => void handleCheckUpdate()}
                control={
                  updateAvailable ? (
                    <span className="amgi-setting-value-trigger">
                      <span className="amgi-setting-pill amgi-setting-pill--accent">새 버전</span>
                      {chevron}
                    </span>
                  ) : (
                    chevron
                  )
                }
              />
            )}
            {canCheckUpdate && switchRow(
              'pref-update-auto',
              editCopy['update.auto'],
              prefs[UPDATE_AUTO_PREF] !== false,
              (next) => void setPref(UPDATE_AUTO_PREF, next),
              editCopy[info?.autoInstall ? 'update.autoAll' : 'update.autoScreens']
            )}
          </SectionCard>

          <SectionCard title="지원 · 진단">
            <SettingRow
              label="진단 정보 복사"
              description="버전·기기·저장소 요약 정보를 한 번에 복사해요"
              onClick={() => void handleCopyDiagnostics()}
              disabled={copyingDiagnostics}
              control={
                <span className="amgi-setting-value-trigger">
                  <IconCopy size={16} aria-hidden="true" />
                  <span className="amgi-setting-value-text">
                    {copyingDiagnostics ? '복사 중' : '복사'}
                  </span>
                </span>
              }
            />
            <SettingRow
              label="오류 기록 복사"
              description="문제 해결에 필요한 최근 앱 로그를 복사해요"
              onClick={() => void handleCopyErrorLog()}
              disabled={copyingLog}
              control={valueTrigger(copyingLog ? '복사 중' : '복사')}
            />
          </SectionCard>
        </>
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
            selected,
            onSelect: () =>
              void setPref(isBreak ? POMODORO_BREAK_PREF : POMODORO_FOCUS_PREF, mins),
          };
        })}
      />

      <ActionMenu
        open={audioRateMenuOpen}
        onClose={() => setAudioRateMenuOpen(false)}
        title="오디오 재생 속도"
        items={audioRateChoices.map((item) => ({
          id: String(item.rate),
          label: item.label,
          selected: item.selected,
          onSelect: () => void setPref('study.audioRate', item.rate),
        }))}
      />

      <ActionMenu
        open={speedFocusMenuOpen}
        onClose={() => setSpeedFocusMenuOpen(false)}
        title="스피드 포커스 알림"
        subtitle="한 카드에 머무는 시간이 기준을 넘으면 가볍게 알려줘요"
        items={speedFocusChoices.map((item) => ({
          id: String(item.secs),
          label: item.label,
          selected: item.selected,
          onSelect: () => void setPref('study.speedFocusSecs', item.secs),
        }))}
      />

      <ActionMenu
        open={learnAheadMenuOpen}
        onClose={() => setLearnAheadMenuOpen(false)}
        title="예정 시간 전 미리 보기"
        subtitle="다음 학습 카드가 설정 시간 내에 예정되어 있으면 바로 보여줘요"
        items={learnAheadChoices.map((item) => ({
          id: String(item.secs),
          label: item.label,
          selected: item.selected,
          onSelect: () => {
            void updateAnkiSchedulingPref(
              { learnAheadSecs: item.secs },
              `예정 시간 전 미리 보기를 ${item.secs === 0 ? '사용 안 함' : formatLearnAheadLabel(item.secs)}으로 설정했습니다.`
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
          selected: newReviewMix === item.val,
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
        items={lineHeightChoices.map((opt) => ({
          id: String(opt.value),
          label: opt.label,
          selected: opt.selected,
          onSelect: () => {
            void setPref('study.lineHeight', opt.value);
          },
        }))}
      />

      <ActionMenu
        open={backupKeepMenuOpen}
        onClose={() => setBackupKeepMenuOpen(false)}
        title="백업 보관 개수"
        items={backupKeepChoices.map((opt) => ({
          id: String(opt.value),
          label: opt.label,
          selected: opt.selected,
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
            ].map((item) => {
              const selected = rolloverHour === item.hour;
              return (
                <button
                  key={item.hour}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  className={`amgi-action-item ${selected ? 'is-selected' : ''}`.trim()}
                  onClick={() => {
                    setRolloverSheetOpen(false);
                    void updateRolloverHour(item.hour);
                  }}
                >
                  <span className="amgi-action-item-text">{item.label}</span>
                  {selected && (
                    <span className="amgi-action-item-check" aria-hidden="true">
                      <IconCheck size={20} />
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              className="amgi-action-item"
              onClick={() => setRolloverCustomOpen(true)}
            >
              <span className="amgi-action-item-text">
                직접 선택 (0~23시)
                {![0, 3, 4, 5].includes(rolloverHour) && (
                  <span className="amgi-action-item-desc">
                    현재 설정: {formatRolloverLabel(rolloverHour)}
                  </span>
                )}
              </span>
              <IconChevronRight size={18} />
            </button>
          </div>
        ) : (
          <div className="amgi-stack">
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rollover-back-btn"
              onClick={() => setRolloverCustomOpen(false)}
            >
              <IconArrowLeft size={16} aria-hidden="true" />
              <span>기본 선택으로</span>
            </button>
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
        subtitle="복원하기 전 현재 상태도 자동으로 백업됩니다. (사진·음성 파일은 별도 유지)"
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
          {backupRead === 'failed' ? (
            <p className="amgi-sheet-note" role="alert">
              백업 목록을 불러오지 못했어요. 백업은 그대로 남아 있을 수 있어요.
            </p>
          ) : backups.length === 0 ? (
            <p className="amgi-sheet-note">
              아직 저장된 백업이 없습니다. ‘지금 백업 만들기’를 눌러 첫 백업을 만들어 보세요.
            </p>
          ) : (
            <div className="amgi-card amgi-card-list amgi-backup-list">
              {backups.map((entry) => (
                <div key={entry.name} className="amgi-row amgi-backup-row">
                  <div className="amgi-backup-meta">
                    <span className="amgi-backup-date">{formatBackupDate(entry.time)}</span>
                    <span className="amgi-backup-size">{entry.auto && '자동 · '}{formatSize(entry.size)}</span>
                  </div>
                  <button
                    type="button"
                    className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-backup-restore-btn"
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
                <span className="amgi-stat-pair-label">카드에서 참조하지만 없는 파일</span>
                <span className="amgi-stat-pair-val">{missingMedia.length}개</span>
              </div>
              <div className="amgi-card amgi-card-flat amgi-stat-pair-box">
                <span className="amgi-stat-pair-label">사용하지 않는 파일</span>
                <span className="amgi-stat-pair-val">{unusedMedia.length}개</span>
              </div>
            </div>

            {missingMedia.length === 0 && unusedMedia.length === 0 && !mediaResult.haveTrash && (
              <p className="amgi-sheet-note">
                정리할 파일이 없습니다. 모든 사진과 음성이 깔끔하게 연결되어 있어요.
              </p>
            )}

            {missingMedia.length > 0 && (
              <div className="amgi-stack amgi-media-group">
                <p className="amgi-sheet-note">
                  <strong>없는 파일 목록</strong> — 카드에 적혀 있지만 기기에 없는 파일이에요.
                  동기화를 다시 해 보거나 원본 덱을 확인해 주세요.
                </p>
                <ul className="amgi-file-sample-list">
                  {missingMedia.slice(0, 30).map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                  {missingMedia.length > 30 && <li>외 {missingMedia.length - 30}개</li>}
                </ul>
              </div>
            )}

            {unusedMedia.length > 0 && (
              <div className="amgi-stack amgi-media-group">
                <p className="amgi-sheet-note">
                  <strong>사용하지 않는 파일 목록</strong> — 어떤 카드에서도 참조하지 않는 파일이에요.
                </p>
                <ul className="amgi-file-sample-list">
                  {unusedMedia.slice(0, 30).map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                  {unusedMedia.length > 30 && <li>외 {unusedMedia.length - 30}개</li>}
                </ul>
                <button
                  type="button"
                  className="amgi-btn amgi-btn-danger"
                  disabled={mediaActionBusy}
                  onClick={() => void handleTrashUnusedMedia()}
                >
                  {mediaActionBusy ? '옮기는 중...' : '안 쓰는 파일 휴지통으로 옮기기'}
                </button>
              </div>
            )}

            {mediaResult.haveTrash && (
              <div className="amgi-stack">
                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary"
                  disabled={mediaActionBusy}
                  onClick={() => setConfirming('trash')}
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
              <button
                type="button"
                className="amgi-btn amgi-btn-danger"
                disabled={emptyRemoving}
                onClick={() => setConfirming('empty')}
              >
                {emptyRemoving
                  ? '삭제하는 중...'
                  : `빈 카드 ${emptyCardIds.length}장 삭제하기`}
              </button>
            )}
          </div>
        ) : null}
      </SheetOrDialog>

      <ConfirmDelete
        open={confirming === 'trash'}
        title={
          trashCount === null
            ? '파일을 완전히 삭제할까요?'
            : `파일 ${trashCount.toLocaleString('ko-KR')}개를 완전히 삭제할까요?`
        }
        body="휴지통의 사진과 소리가 완전히 삭제돼요. 삭제하면 되돌릴 수 없어요."
        action="완전 삭제"
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          setConfirming(null);
          void handleEmptyMediaTrash();
        }}
      />
      <ConfirmEmptyCards
        open={confirming === 'empty'}
        count={emptyCardIds.length}
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          setConfirming(null);
          void handleDeleteEmptyCards();
        }}
      />

      {/* Update Sheet */}
      <SheetOrDialog
        open={updateSheetOpen}
        onClose={closeUpdate}
        dismissible={!updateApplying}
        title="업데이트 확인"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={updateApplying}
              onClick={closeUpdate}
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
    </div>
  );
};
