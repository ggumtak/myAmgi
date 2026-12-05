import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as anki from '../../anki';
import * as host from '../../host';
import { useApp } from '../../context/AppContext';
import {
  ActionMenu,
  type ActionMenuItem,
  IconCheck,
  IconClose,
  IconDeck,
  IconDownload,
  IconEdit,
  IconFolder,
  IconMove,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconSpark,
  IconStats,
  IconTrash,
  SheetOrDialog,
  Switch,
  useToast,
} from '../../ui';
import { findDeckParentId } from './deckListLogic';
import { type DeckMenuTarget, type FlatDeckRow, flattenDeckTree } from './deckTree';

export interface UseDeckActionsOptions {
  /**
   * Where the menu opens from. `list` (home card long-press) also offers 학습 시작 and
   * 덱 정보 보기; the overview already shows both, so its ⋮ menu leaves them out.
   */
  context: 'list' | 'overview';
  /** 덱 정보 보기 (list only): select the deck in the split view instead of navigating. */
  onShowOverview?: (deckId: number) => void;
  /** Replaces the built-in quick custom-study sheet (the overview has a fuller one). */
  onCustomStudy?: (deck: DeckMenuTarget) => void;
  /** Extra items, inserted after 이름 바꾸기 / 덱 위치 옮기기 (e.g. 설명 편집). */
  extraItems?: (deck: DeckMenuTarget) => ActionMenuItem[];
  /** Called after the deck was deleted. */
  onDeleted?: (deckId: number) => void;
}

export interface DeckActions {
  /** Opens the deck action menu for `deck`. */
  openMenu: (deck: DeckMenuTarget) => void;
  /** Opens the export sheet directly. */
  openExport: (deck: DeckMenuTarget) => void;
  /** The menu and every sheet it can open; render once. */
  element: React.ReactElement;
}

type QuickPreset =
  | 'newLimitDelta'
  | 'reviewLimitDelta'
  | 'forgotDays'
  | 'reviewAheadDays'
  | 'previewDays';

/**
 * The deck action menu (rename, options, custom study, subdeck, move, browse, export,
 * delete, …) and its sheets. One definition for the home list (long-press / right-click
 * on a deck) and the deck overview header (⋮).
 */
export function useDeckActions(options: UseDeckActionsOptions): DeckActions {
  const { context, onShowOverview, onCustomStudy, extraItems, onDeleted } = options;
  const { info, bumpCollection, navigate, registerBackHandler } = useApp();
  const { showToast } = useToast();

  const [busy, setBusy] = useState(false);
  const [menuDeck, setMenuDeck] = useState<DeckMenuTarget | null>(null);
  const [renameTarget, setRenameTarget] = useState<DeckMenuTarget | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [moveTarget, setMoveTarget] = useState<DeckMenuTarget | null>(null);
  const [moveParentId, setMoveParentId] = useState<number>(0);
  const [moveCandidates, setMoveCandidates] = useState<FlatDeckRow[]>([]);
  const [subdeckParent, setSubdeckParent] = useState<DeckMenuTarget | null>(null);
  const [subdeckName, setSubdeckName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<DeckMenuTarget | null>(null);

  // Quick custom study (list); the overview passes its own sheet via onCustomStudy.
  const [customDeck, setCustomDeck] = useState<DeckMenuTarget | null>(null);
  const [customLoading, setCustomLoading] = useState(false);
  const [customAvail, setCustomAvail] = useState<{ newAvail: number; revAvail: number }>({
    newAvail: 0,
    revAvail: 0,
  });
  const [customPreset, setCustomPreset] = useState<QuickPreset>('newLimitDelta');
  const [customValue, setCustomValue] = useState('10');

  // Export
  const [exportDeck, setExportDeck] = useState<DeckMenuTarget | null>(null);
  const [exportScheduling, setExportScheduling] = useState(true);
  const [exportMedia, setExportMedia] = useState(true);
  const [exportLegacy, setExportLegacy] = useState(false);
  const [exportResult, setExportResult] = useState<host.ExportResult | null>(null);

  const anyOpen = Boolean(
    menuDeck || renameTarget || moveTarget || subdeckParent || deleteTarget || customDeck || exportDeck
  );

  useEffect(() => {
    if (!anyOpen) return;
    return registerBackHandler(() => {
      if (busy) return true;
      if (exportDeck) {
        setExportDeck(null);
        return true;
      }
      if (customDeck) {
        setCustomDeck(null);
        return true;
      }
      if (deleteTarget) {
        setDeleteTarget(null);
        return true;
      }
      if (subdeckParent) {
        setSubdeckParent(null);
        return true;
      }
      if (moveTarget) {
        setMoveTarget(null);
        return true;
      }
      if (renameTarget) {
        setRenameTarget(null);
        return true;
      }
      if (menuDeck) {
        setMenuDeck(null);
        return true;
      }
      return false;
    });
  }, [
    anyOpen,
    busy,
    exportDeck,
    customDeck,
    deleteTarget,
    subdeckParent,
    moveTarget,
    renameTarget,
    menuDeck,
    registerBackHandler,
  ]);

  const openMenu = useCallback((deck: DeckMenuTarget) => setMenuDeck(deck), []);
  const openExport = useCallback((deck: DeckMenuTarget) => {
    setExportDeck(deck);
    setExportResult(null);
  }, []);

  const moveGenRef = useRef(0);

  const openMove = (deck: DeckMenuTarget) => {
    const gen = ++moveGenRef.current;
    setMoveTarget(deck);
    setMoveParentId(0);
    setMoveCandidates([]);
    void anki
      .deckTree()
      .then((tree) => {
        if (gen !== moveGenRef.current) return;
        const flat = flattenDeckTree(tree, 0, '', [], true);
        setMoveCandidates(flat);
        setMoveParentId(findDeckParentId(deck.fullName, flat));
      })
      .catch(() => {
        if (gen !== moveGenRef.current) return;
        setMoveCandidates([]);
      });
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget) return;
    const trimmed = renameValue.trim();
    if (!trimmed) {
      showToast('새 이름을 입력해 주세요.', 'error');
      return;
    }
    setBusy(true);
    try {
      await anki.renameDeck(renameTarget.deckId, trimmed);
      setRenameTarget(null);
      bumpCollection();
      showToast('덱 이름을 변경했습니다.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '덱 이름을 변경하지 못했습니다.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSubdeck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subdeckParent) return;
    const trimmed = subdeckName.trim();
    if (!trimmed) {
      showToast('하위 덱 이름을 입력해 주세요.', 'error');
      return;
    }
    const targetFullName = trimmed.includes('::')
      ? trimmed
      : `${subdeckParent.fullName}::${trimmed}`;
    setBusy(true);
    try {
      await anki.createSimpleDeck(targetFullName);
      if (subdeckParent.collapsed) {
        await anki
          .setDeckCollapsed(subdeckParent.deckId, false, anki.SetDeckCollapsedScope.REVIEWER)
          .catch(() => undefined);
      }
      setSubdeckParent(null);
      setSubdeckName('');
      bumpCollection();
      showToast(`'${targetFullName}' 하위 덱을 만들었습니다.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '하위 덱을 만들지 못했습니다.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleMoveDeckSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveTarget) return;
    setBusy(true);
    try {
      await anki.reparentDecks([moveTarget.deckId], moveParentId);
      const movedName = moveTarget.shortName;
      setMoveTarget(null);
      bumpCollection();
      showToast(`'${movedName}' 덱의 위치를 변경했습니다.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '덱을 이동하지 못했습니다.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await anki.removeDecks([deleteTarget.deckId]);
      const deletedName = deleteTarget.shortName;
      const deletedId = deleteTarget.deckId;
      setDeleteTarget(null);
      onDeleted?.(deletedId);
      bumpCollection();
      showToast(`'${deletedName}' 덱을 삭제했습니다.`, 'success', {
        label: '되돌리기',
        onClick: async () => {
          try {
            await anki.undo();
            bumpCollection();
            showToast('덱 삭제를 되돌렸습니다.', 'info');
          } catch {
            showToast('되돌리지 못했습니다.', 'error');
          }
        },
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '덱을 삭제하지 못했습니다.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const openQuickCustomStudy = async (deck: DeckMenuTarget) => {
    setCustomDeck(deck);
    setCustomPreset('newLimitDelta');
    setCustomValue('10');
    setCustomLoading(true);
    try {
      const defaults = await anki.customStudyDefaults(deck.deckId);
      setCustomAvail({
        newAvail: defaults.availableNew ?? 0,
        revAvail: defaults.availableReview ?? 0,
      });
      setCustomValue(String(Math.max(1, defaults.extendNew || 10)));
    } catch {
      setCustomAvail({ newAvail: 0, revAvail: 0 });
    } finally {
      setCustomLoading(false);
    }
  };

  const handleSubmitQuickCustom = async () => {
    if (!customDeck) return;
    const parsed = Math.floor(Number(customValue.trim()));
    if (!customValue.trim() || !Number.isFinite(parsed) || parsed < 1) {
      showToast('1 이상의 숫자를 입력해 주세요.', 'error');
      return;
    }
    setBusy(true);
    try {
      const val = Math.min(9999, parsed);
      const deckId = customDeck.deckId;
      const req: Parameters<typeof anki.customStudy>[0] =
        customPreset === 'newLimitDelta'
          ? { deckId, newLimitDelta: val }
          : customPreset === 'reviewLimitDelta'
            ? { deckId, reviewLimitDelta: val }
            : customPreset === 'forgotDays'
              ? { deckId, forgotDays: val }
              : customPreset === 'reviewAheadDays'
                ? { deckId, reviewAheadDays: val }
                : { deckId, previewDays: val };

      await anki.customStudy(req);
      setCustomDeck(null);
      bumpCollection();
      if (customPreset === 'newLimitDelta' || customPreset === 'reviewLimitDelta') {
        await anki.setCurrentDeck(deckId);
        showToast('오늘 학습 한도를 늘렸습니다.', 'success');
        navigate(`#/study/${deckId}`);
      } else {
        const filteredId = await anki.customStudySessionDeckId();
        showToast('맞춤 학습 세션을 준비했습니다.', 'success');
        if (filteredId && filteredId !== deckId) {
          await anki.setCurrentDeck(filteredId);
          navigate(`#/study/${filteredId}`);
        }
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '맞춤 학습을 시작하지 못했습니다.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRunExport = async () => {
    if (!exportDeck) return;
    setBusy(true);
    try {
      const res = await host.host.exportPackage({
        deckId: exportDeck.deckId,
        withScheduling: exportScheduling,
        withMedia: exportMedia,
        legacy: exportLegacy,
      });
      setExportResult(res);
      showToast(`내보내기 준비 완료 (${res.notes ?? 0}개 노트)`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '내보내기에 실패했습니다.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const buildMenuItems = (deck: DeckMenuTarget): ActionMenuItem[] => {
    const items: ActionMenuItem[] = [];

    if (context === 'list') {
      items.push(
        {
          id: 'study',
          label: '학습 시작',
          icon: <IconPlay size={18} />,
          onSelect: () => {
            void anki.getStudyDeck(deck.deckId).catch(() => undefined).finally(() => {
              navigate(`#/study/${deck.deckId}`);
            });
          },
        },
        {
          id: 'overview',
          label: '덱 정보 보기',
          icon: <IconDeck size={18} />,
          onSelect: () => {
            if (onShowOverview) {
              onShowOverview(deck.deckId);
            } else {
              navigate(`#/deck/${deck.deckId}`);
            }
          },
        }
      );
    }

    if (deck.filtered) {
      items.push(
        {
          id: 'rebuild',
          label: '다시 만들기',
          icon: <IconRefresh size={18} />,
          onSelect: () => {
            void anki
              .rebuildFilteredDeck(deck.deckId)
              .then(() => {
                bumpCollection();
                showToast('맞춤 학습 덱을 다시 만들었습니다.', 'success');
              })
              .catch((err) =>
                showToast(err instanceof Error ? err.message : '다시 만들지 못했습니다.', 'error')
              );
          },
        },
        {
          id: 'empty',
          label: '비우기',
          icon: <IconClose size={18} />,
          onSelect: () => {
            void anki
              .emptyFilteredDeck(deck.deckId)
              .then(() => {
                bumpCollection();
                showToast('맞춤 학습 덱을 비웠습니다.', 'success');
              })
              .catch((err) =>
                showToast(err instanceof Error ? err.message : '비우지 못했습니다.', 'error')
              );
          },
        }
      );
    } else {
      items.push(
        {
          id: 'add-note',
          label: '이 덱에 노트 추가',
          icon: <IconPlus size={18} />,
          onSelect: () => navigate(`#/note/new?deck=${deck.deckId}`),
        },
        {
          id: 'options',
          label: '덱 설정',
          icon: <IconSettings size={18} />,
          onSelect: () => navigate(`#/deck-options/${deck.deckId}`),
        },
        {
          id: 'custom',
          label: '맞춤 학습',
          icon: <IconSpark size={18} />,
          onSelect: () => {
            if (onCustomStudy) onCustomStudy(deck);
            else void openQuickCustomStudy(deck);
          },
        },
        {
          id: 'subdeck',
          label: '하위 덱 만들기',
          icon: <IconFolder size={18} />,
          onSelect: () => {
            setSubdeckParent(deck);
            setSubdeckName('');
          },
        }
      );
    }

    items.push(
      {
        id: 'stats',
        label: '이 덱 통계 보기',
        icon: <IconStats size={18} />,
        onSelect: () => navigate(`#/stats?deck=${deck.deckId}`),
      },
      {
        id: 'rename',
        label: '이름 바꾸기',
        icon: <IconEdit size={18} />,
        onSelect: () => {
          setRenameTarget(deck);
          setRenameValue(deck.fullName);
        },
      },
      {
        id: 'move',
        label: '덱 위치 옮기기',
        icon: <IconMove size={18} />,
        onSelect: () => openMove(deck),
      },
      ...(extraItems ? extraItems(deck) : []),
      {
        id: 'browse',
        label: '카드 찾아보기',
        icon: <IconSearch size={18} />,
        onSelect: () =>
          navigate(`#/browse?q=${encodeURIComponent(anki.buildSearchTerm('deck', deck.fullName))}`),
      },
      {
        id: 'export',
        label: '내보내기',
        icon: <IconDownload size={18} />,
        onSelect: () => openExport(deck),
      },
      {
        id: 'delete',
        label: '삭제',
        icon: <IconTrash size={18} />,
        destructive: true,
        onSelect: () => setDeleteTarget(deck),
      }
    );

    return items;
  };

  const element = (
    <>
      <ActionMenu
        open={menuDeck !== null}
        onClose={() => setMenuDeck(null)}
        title={menuDeck?.fullName ?? '덱 메뉴'}
        subtitle={menuDeck ? `총 ${menuDeck.totalIncludingChildren.toLocaleString()}장` : undefined}
        items={menuDeck ? buildMenuItems(menuDeck) : []}
      />

      {/* Rename */}
      <SheetOrDialog
        open={renameTarget !== null}
        dismissible={!busy}
        onClose={() => {
          if (!busy) setRenameTarget(null);
        }}
        title="덱 이름 바꾸기"
        subtitle={renameTarget?.fullName}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busy}
              onClick={() => setRenameTarget(null)}
            >
              취소
            </button>
            <button
              type="submit"
              form="amgi-rename-deck-form"
              className="amgi-btn amgi-btn-primary"
              disabled={busy}
            >
              {busy ? '저장 중...' : '저장'}
            </button>
          </>
        }
      >
        <form
          id="amgi-rename-deck-form"
          className="amgi-modal-form"
          onSubmit={(e) => void handleRenameSubmit(e)}
        >
          <div className="amgi-field-group">
            <label className="amgi-field-label" htmlFor="rename-deck-input">
              새 덱 이름
            </label>
            <input
              id="rename-deck-input"
              type="text"
              className="amgi-input"
              autoFocus
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
            />
            <span className="amgi-field-hint">
              <code>::</code>를 사용해 상위 덱 경로를 함께 바꿀 수 있습니다.
            </span>
          </div>
        </form>
      </SheetOrDialog>

      {/* Move / reparent */}
      <SheetOrDialog
        open={moveTarget !== null}
        dismissible={!busy}
        onClose={() => {
          if (!busy) setMoveTarget(null);
        }}
        title="덱 위치 옮기기"
        subtitle={moveTarget?.fullName}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busy}
              onClick={() => setMoveTarget(null)}
            >
              취소
            </button>
            <button
              type="submit"
              form="amgi-move-deck-form"
              className="amgi-btn amgi-btn-primary"
              disabled={busy}
            >
              {busy ? '이동 중...' : '이동'}
            </button>
          </>
        }
      >
        <form
          id="amgi-move-deck-form"
          className="amgi-modal-form"
          onSubmit={(e) => void handleMoveDeckSubmit(e)}
        >
          <div className="amgi-field-group">
            <label className="amgi-field-label" htmlFor="move-deck-parent-select">
              이동할 상위 덱
            </label>
            <select
              id="move-deck-parent-select"
              className="amgi-select"
              value={moveParentId}
              onChange={(e) => setMoveParentId(Number(e.target.value))}
            >
              <option value={0}>최상위 (상위 덱 없음)</option>
              {moveCandidates
                .filter(
                  (r) =>
                    !r.filtered &&
                    moveTarget &&
                    r.deckId !== moveTarget.deckId &&
                    !r.fullName.startsWith(`${moveTarget.fullName}::`)
                )
                .map((r) => (
                  <option key={r.deckId} value={r.deckId}>
                    {r.fullName}
                  </option>
                ))}
            </select>
          </div>
        </form>
      </SheetOrDialog>

      {/* Create subdeck */}
      <SheetOrDialog
        open={subdeckParent !== null}
        dismissible={!busy}
        onClose={() => {
          if (!busy) setSubdeckParent(null);
        }}
        title="하위 덱 만들기"
        subtitle={subdeckParent ? `상위 덱: ${subdeckParent.fullName}` : undefined}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busy}
              onClick={() => setSubdeckParent(null)}
            >
              취소
            </button>
            <button
              type="submit"
              form="amgi-subdeck-form"
              className="amgi-btn amgi-btn-primary"
              disabled={busy}
            >
              {busy ? '만드는 중...' : '만들기'}
            </button>
          </>
        }
      >
        <form
          id="amgi-subdeck-form"
          className="amgi-modal-form"
          onSubmit={(e) => void handleCreateSubdeck(e)}
        >
          <div className="amgi-field-group">
            <label className="amgi-field-label" htmlFor="subdeck-name-input">
              하위 덱 이름
            </label>
            <input
              id="subdeck-name-input"
              type="text"
              className="amgi-input"
              autoFocus
              value={subdeckName}
              onChange={(e) => setSubdeckName(e.target.value)}
              placeholder="예: 문법 또는 1단원"
            />
          </div>
        </form>
      </SheetOrDialog>

      {/* Delete confirmation */}
      <SheetOrDialog
        open={deleteTarget !== null}
        dismissible={!busy}
        onClose={() => {
          if (!busy) setDeleteTarget(null);
        }}
        title="덱 삭제"
        subtitle={deleteTarget?.fullName}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busy}
              onClick={() => setDeleteTarget(null)}
            >
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-danger"
              disabled={busy}
              onClick={() => void handleConfirmDelete()}
            >
              {busy ? '삭제 중...' : '삭제'}
            </button>
          </>
        }
      >
        {deleteTarget?.filtered ? (
          <p className="amgi-prose amgi-sheet-text">
            &apos;{deleteTarget.fullName}&apos; 맞춤 학습 덱을 삭제합니다. 이 덱의 카드{' '}
            <strong className="tabular">
              {deleteTarget.totalIncludingChildren.toLocaleString()}장
            </strong>
            은 삭제되지 않고 원래 덱으로 돌아갑니다.
          </p>
        ) : (
          <p className="amgi-prose amgi-sheet-text">
            &apos;{deleteTarget?.fullName}&apos; 덱과 포함된 카드{' '}
            <strong className="tabular">
              {(deleteTarget?.totalIncludingChildren ?? 0).toLocaleString()}장
            </strong>
            을 삭제합니다. 되돌리기(Ctrl+Z)로 복구할 수 있습니다.
          </p>
        )}
      </SheetOrDialog>

      {/* Quick custom study */}
      <SheetOrDialog
        open={customDeck !== null}
        dismissible={!busy}
        onClose={() => {
          if (!busy) setCustomDeck(null);
        }}
        title="맞춤 학습"
        subtitle={customDeck?.fullName}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busy}
              onClick={() => setCustomDeck(null)}
            >
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-primary"
              disabled={busy || customLoading}
              onClick={() => void handleSubmitQuickCustom()}
            >
              {busy ? '준비 중...' : '맞춤 학습 시작'}
            </button>
          </>
        }
      >
        {customLoading ? (
          <p className="amgi-field-hint">선택지를 불러오는 중입니다...</p>
        ) : (
          <div className="amgi-modal-form">
            <button
              type="button"
              className={`amgi-radio-card ${customPreset === 'newLimitDelta' ? 'active' : ''}`}
              onClick={() => {
                setCustomPreset('newLimitDelta');
                setCustomValue('10');
              }}
            >
              <span className="amgi-radio-card-title">오늘 새 카드 더 공부하기</span>
              <span className="amgi-radio-card-desc">더 공부 가능: {customAvail.newAvail}장</span>
            </button>
            <button
              type="button"
              className={`amgi-radio-card ${customPreset === 'reviewLimitDelta' ? 'active' : ''}`}
              onClick={() => {
                setCustomPreset('reviewLimitDelta');
                setCustomValue('20');
              }}
            >
              <span className="amgi-radio-card-title">오늘 복습 카드 더 공부하기</span>
              <span className="amgi-radio-card-desc">더 공부 가능: {customAvail.revAvail}장</span>
            </button>
            <button
              type="button"
              className={`amgi-radio-card ${customPreset === 'forgotDays' ? 'active' : ''}`}
              onClick={() => {
                setCustomPreset('forgotDays');
                setCustomValue('1');
              }}
            >
              <span className="amgi-radio-card-title">최근 틀린 카드 다시 보기</span>
              <span className="amgi-radio-card-desc">최근 N일 내 틀린 카드 모아 복습</span>
            </button>
            <button
              type="button"
              className={`amgi-radio-card ${customPreset === 'reviewAheadDays' ? 'active' : ''}`}
              onClick={() => {
                setCustomPreset('reviewAheadDays');
                setCustomValue('1');
              }}
            >
              <span className="amgi-radio-card-title">미리 복습하기</span>
              <span className="amgi-radio-card-desc">N일 이내 복습할 카드 당겨서 보기</span>
            </button>
            <button
              type="button"
              className={`amgi-radio-card ${customPreset === 'previewDays' ? 'active' : ''}`}
              onClick={() => {
                setCustomPreset('previewDays');
                setCustomValue('1');
              }}
            >
              <span className="amgi-radio-card-title">최근 새 카드 미리 보기</span>
              <span className="amgi-radio-card-desc">일정 변경 없이 새 카드 훑어보기</span>
            </button>

            <div className="amgi-field-group">
              <label className="amgi-field-label" htmlFor="quick-cs-val">
                {customPreset === 'newLimitDelta' || customPreset === 'reviewLimitDelta'
                  ? '추가할 카드 수'
                  : '일수 (일)'}
              </label>
              <input
                id="quick-cs-val"
                type="number"
                min={1}
                max={9999}
                className="amgi-input tabular"
                value={customValue}
                onChange={(e) => setCustomValue(e.target.value)}
              />
            </div>
          </div>
        )}
      </SheetOrDialog>

      {/* Export .apkg */}
      <SheetOrDialog
        open={exportDeck !== null}
        dismissible={!busy}
        onClose={() => {
          if (!busy) setExportDeck(null);
        }}
        title="덱 내보내기 (.apkg)"
        subtitle={exportDeck?.fullName}
        footer={
          exportResult ? (
            <>
              <a
                className="amgi-btn amgi-btn-primary"
                href={host.getHostDownloadUrl(exportResult.path, exportResult.name)}
                download={exportResult.name}
              >
                <IconDownload size={16} />
                <span>파일 저장</span>
              </a>
              {info?.platform === 'android' && (
                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary"
                  onClick={() => {
                    void host.host
                      .platformShare({ path: exportResult.path, name: exportResult.name })
                      .catch((err) =>
                        showToast(
                          err instanceof Error ? err.message : '공유하지 못했습니다.',
                          'error'
                        )
                      );
                  }}
                >
                  공유하기
                </button>
              )}
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary"
                onClick={() => setExportDeck(null)}
              >
                닫기
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary"
                disabled={busy}
                onClick={() => setExportDeck(null)}
              >
                취소
              </button>
              <button
                type="button"
                className="amgi-btn amgi-btn-primary"
                disabled={busy}
                onClick={() => void handleRunExport()}
              >
                {busy ? '만드는 중...' : '내보내기 파일 만들기'}
              </button>
            </>
          )
        }
      >
        {exportResult ? (
          <div className="amgi-congrats-box">
            <div className="amgi-inline-row">
              <IconCheck size={18} />
              <strong>{exportResult.name}</strong>
            </div>
            <p className="amgi-congrats-sub tabular">
              노트 {(exportResult.notes ?? 0).toLocaleString()}개 ·{' '}
              {(exportResult.size / 1024).toFixed(1)} KB
            </p>
          </div>
        ) : (
          <div className="amgi-modal-form">
            <div className="amgi-switch-row">
              <div>
                <div className="amgi-field-label">학습 기록 포함</div>
                <div className="amgi-field-hint">복습 날짜와 학습 횟수를 함께 저장합니다</div>
              </div>
              <Switch
                checked={exportScheduling}
                onChange={setExportScheduling}
                aria-label="학습 기록 포함"
              />
            </div>
            <div className="amgi-switch-row">
              <div>
                <div className="amgi-field-label">사진·음성 포함</div>
                <div className="amgi-field-hint">카드 안의 이미지와 오디오 파일을 묶습니다</div>
              </div>
              <Switch checked={exportMedia} onChange={setExportMedia} aria-label="사진·음성 포함" />
            </div>
            <div className="amgi-switch-row">
              <div>
                <div className="amgi-field-label">구버전 Anki 호환</div>
                <div className="amgi-field-hint">오래된 Anki 버전에서도 열 수 있게 저장합니다</div>
              </div>
              <Switch
                checked={exportLegacy}
                onChange={setExportLegacy}
                aria-label="구버전 Anki 호환"
              />
            </div>
          </div>
        )}
      </SheetOrDialog>
    </>
  );

  return { openMenu, openExport, element };
}
