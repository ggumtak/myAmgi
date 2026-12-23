import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as anki from '../../anki';
import { useApp } from '../../context/AppContext';
import { ChangeNotetypeDialog } from '../notetypes/ChangeNotetypeDialog';
import { appendTagToken } from './browserLogic';
import { copy } from '../../copy/edits';
import { type OwnUndo, withOwnUndo } from '../shared/ownUndo';
import {
  ActionMenu,
  IconClock,
  IconClose,
  IconFlag,
  IconFolder,
  IconMore,
  IconSearch,
  IconTag,
  IconTrash,
  SheetOrDialog,
  Switch,
  useToast,
} from '../../ui';

export interface BatchActionBarProps {
  selectedIds: Set<number>;
  isNotesMode: boolean;
  onClearSelection: () => void;
  onMutated: () => void;
}

type BatchModal =
  | null
  | 'menu'
  | 'deck'
  | 'tags'
  | 'flag'
  | 'suspend'
  | 'bury'
  | 'forget'
  | 'due'
  | 'reposition'
  | 'findReplace'
  | 'changeNotetype'
  | 'delete';

const FLAG_LIST = [
  { flag: 0, label: '깃발 해제' },
  { flag: 1, label: '1 빨강' },
  { flag: 2, label: '2 주황' },
  { flag: 3, label: '3 초록' },
  { flag: 4, label: '4 파랑' },
  { flag: 5, label: '5 분홍' },
  { flag: 6, label: '6 청록' },
  { flag: 7, label: '7 보라' },
];

export function BatchActionBar({
  selectedIds,
  isNotesMode,
  onClearSelection,
  onMutated,
}: BatchActionBarProps) {
  const { bumpCollection } = useApp();
  const { showToast } = useToast();

  const [modal, setModal] = useState<BatchModal>(null);
  const [busy, setBusy] = useState(false);

  // Move Deck state
  const [decks, setDecks] = useState<anki.DeckNameId[]>([]);
  const [deckSearch, setDeckSearch] = useState('');

  // Tags state
  const [tagInput, setTagInput] = useState('');
  const [allTags, setAllTags] = useState<string[]>([]);
  const [tagOpMode, setTagOpMode] = useState<'add' | 'remove'>('add');

  // Forget defaults
  const [forgetRestorePos, setForgetRestorePos] = useState(true);
  const [forgetResetCounts, setForgetResetCounts] = useState(false);

  // Set due date
  const [dueDays, setDueDays] = useState('0');

  // Reposition new cards
  const [repoStart, setRepoStart] = useState(0);
  const [repoStep, setRepoStep] = useState(1);
  const [repoRandomize, setRepoRandomize] = useState(false);
  const [repoShift, setRepoShift] = useState(true);

  // Find & Replace
  const [frSearch, setFrSearch] = useState('');
  const [frReplace, setFrReplace] = useState('');
  const [frField, setFrField] = useState('');
  const [frFields, setFrFields] = useState<string[]>([]);
  const [frMatchCase, setFrMatchCase] = useState(false);
  const [frRegex, setFrRegex] = useState(false);

  // Change notetype
  const [oldNtId, setOldNtId] = useState('');
  const [resolvedNtNoteIds, setResolvedNtNoteIds] = useState<number[]>([]);

  // Delete counts (null while resolving selected notes & sibling cards)
  const [deleteCounts, setDeleteCounts] = useState<{ notes: number; cards: number } | null>(null);

  const selectedArray = useMemo(() => Array.from(selectedIds), [selectedIds]);
  const count = selectedArray.length;

  // Card<->note resolution is one search per 1000 ids, cached per selection (a dialog's
  // count and its action reuse the same result).
  const resolvedRef = useRef<{
    key: Set<number> | null;
    mode: boolean;
    notes?: Promise<number[]>;
    cards?: Promise<number[]>;
  }>({ key: null, mode: false });
  const resolvedFor = () => {
    const r = resolvedRef.current;
    if (r.key !== selectedIds || r.mode !== isNotesMode) {
      resolvedRef.current = { key: selectedIds, mode: isNotesMode };
    }
    return resolvedRef.current;
  };
  const dropResolved = () => {
    resolvedRef.current = { key: null, mode: false };
  };

  const resolveCardIds = (): Promise<number[]> => {
    if (!isNotesMode) return Promise.resolve(selectedArray);
    const r = resolvedFor();
    r.cards ??= anki.cardIdsOfNotes(selectedArray);
    r.cards.catch(dropResolved);
    return r.cards;
  };

  const resolveNoteIds = (): Promise<number[]> => {
    if (isNotesMode) return Promise.resolve(selectedArray);
    const r = resolvedFor();
    r.notes ??= anki.noteIdsOfCards(selectedArray);
    r.notes.catch(dropResolved);
    return r.notes;
  };

  /** Every card of the selected notes (what deleting the notes removes). */
  const resolveAllCardsOfNotes = async (): Promise<number[]> => {
    if (isNotesMode) return resolveCardIds();
    const r = resolvedFor();
    r.cards ??= resolveNoteIds().then((nids) => anki.cardIdsOfNotes(nids));
    r.cards.catch(dropResolved);
    return r.cards;
  };

  useEffect(() => {
    let cancelled = false;
    if (modal === 'deck') {
      anki
        .getDeckNames(false, true)
        .then((res) => {
          if (!cancelled) setDecks(res);
        })
        .catch(() => {
          if (!cancelled) setDecks([]);
        });
    } else if (modal === 'tags') {
      anki
        .getAllTags()
        .then((res) => {
          if (!cancelled) setAllTags(res);
        })
        .catch(() => {
          if (!cancelled) setAllTags([]);
        });
    } else if (modal === 'forget') {
      anki
        .scheduleCardsAsNewDefaults(anki.ScheduleCardsAsNewContext.BROWSER)
        .then((def) => {
          if (cancelled) return;
          setForgetRestorePos(Boolean(def.restorePosition));
          setForgetResetCounts(Boolean(def.resetCounts));
        })
        .catch(() => undefined);
    } else if (modal === 'due') {
      anki
        .getConfigString(anki.ConfigKeyString.SET_DUE_BROWSER)
        .then((val) => {
          if (!cancelled && val) setDueDays(val);
        })
        .catch(() => undefined);
    } else if (modal === 'findReplace') {
      resolveNoteIds()
        .then((nids) => anki.fieldNamesForNotes(nids))
        .then((res) => {
          if (!cancelled) setFrFields(res);
        })
        .catch(() => {
          if (!cancelled) setFrFields([]);
        });
    } else if (modal === 'delete') {
      setDeleteCounts(null);
      Promise.all([resolveNoteIds(), resolveAllCardsOfNotes()])
        .then(([nids, cids]) => {
          if (!cancelled) setDeleteCounts({ notes: nids.length, cards: cids.length });
        })
        .catch(() => {
          if (!cancelled) {
            setDeleteCounts({ notes: selectedArray.length, cards: selectedArray.length });
          }
        });
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modal]);

  const undoOwn = async (undo: OwnUndo) => {
    try {
      if (!await undo()) {
        showToast(copy['undo.tooLate'], 'info');
        return;
      }
      showToast('되돌렸습니다.', 'info');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '작업을 되돌리지 못했습니다.',
        'error'
      );
    }
    // Also after an error: the undo may have been stored although its reply was lost.
    dropResolved();
    bumpCollection();
    onMutated();
  };

  const finishSuccess = (message: string, undo?: OwnUndo) => {
    dropResolved();
    setModal(null);
    bumpCollection();
    onMutated();
    showToast(
      message,
      'success',
      undo && { label: '되돌리기', onClick: () => void undoOwn(undo) }
    );
  };

  const handleMoveDeck = async (deckId: number, deckName: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const cardIds = await resolveCardIds();
      const { undo } = await withOwnUndo(() => anki.setDeck(cardIds, deckId));
      finishSuccess(`카드 ${cardIds.length}장을 "${deckName}" 덱으로 이동했습니다.`, undo);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '덱 이동에 실패했습니다.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSetFlag = async (flag: number) => {
    if (busy) return;
    setBusy(true);
    try {
      const cardIds = await resolveCardIds();
      const { undo } = await withOwnUndo(() => anki.setFlag(cardIds, flag));
      finishSuccess(
        flag === 0
          ? `카드 ${cardIds.length}장의 깃발을 해제했습니다.`
          : `카드 ${cardIds.length}장에 깃발 ${flag}번을 지정했습니다.`,
        undo
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '깃발 변경에 실패했습니다.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyTags = async () => {
    const clean = tagInput.trim();
    if (!clean || busy) return;
    setBusy(true);
    try {
      const noteIds = await resolveNoteIds();
      if (tagOpMode === 'add') {
        const { undo } = await withOwnUndo(() => anki.addNoteTags(noteIds, clean));
        finishSuccess(`노트 ${noteIds.length}개에 태그를 추가했습니다.`, undo);
      } else {
        const { undo } = await withOwnUndo(() => anki.removeNoteTags(noteIds, clean));
        finishSuccess(`노트 ${noteIds.length}개에서 태그를 제거했습니다.`, undo);
      }
      setTagInput('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '태그 변경에 실패했습니다.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSuspend = async (suspend: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const cardIds = await resolveCardIds();
      if (suspend) {
        const { undo } = await withOwnUndo(() => anki.buryOrSuspendCards(cardIds, [], anki.BuryOrSuspendMode.SUSPEND));
        finishSuccess(`카드 ${cardIds.length}장을 일시중단했습니다.`, undo);
      } else {
        const { undo } = await withOwnUndo(() => anki.restoreBuriedAndSuspendedCards(cardIds));
        finishSuccess(`카드 ${cardIds.length}장의 일시중단을 해제했습니다.`, undo);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '상태 변경에 실패했습니다.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleBury = async (bury: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const cardIds = await resolveCardIds();
      if (bury) {
        const { undo } = await withOwnUndo(() => anki.buryOrSuspendCards(cardIds, [], anki.BuryOrSuspendMode.BURY_USER));
        finishSuccess(`카드 ${cardIds.length}장을 내일로 미뤘습니다.`, undo);
      } else {
        const { undo } = await withOwnUndo(() => anki.restoreBuriedAndSuspendedCards(cardIds));
        finishSuccess(`카드 ${cardIds.length}장의 미룸을 해제했습니다.`, undo);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '미루기를 바꾸지 못했습니다.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleForget = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const cardIds = await resolveCardIds();
      const { undo } = await withOwnUndo(() => anki.scheduleCardsAsNew({
        cardIds,
        log: true,
        restorePosition: forgetRestorePos,
        resetCounts: forgetResetCounts,
        context: anki.ScheduleCardsAsNewContext.BROWSER,
      }));
      finishSuccess(`카드 ${cardIds.length}장을 새 카드로 되돌렸습니다.`, undo);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '초기화에 실패했습니다.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSetDueDate = async () => {
    const clean = dueDays.trim();
    if (!clean || busy) return;
    setBusy(true);
    try {
      const cardIds = await resolveCardIds();
      const { undo } = await withOwnUndo(() => anki.setDueDate(cardIds, clean, anki.ConfigKeyString.SET_DUE_BROWSER));
      finishSuccess(`카드 ${cardIds.length}장의 복습 날짜를 지정했습니다.`, undo);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '복습 날짜를 지정하지 못했습니다.',
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleFindAndReplace = async () => {
    if (!frSearch || busy) return;
    setBusy(true);
    try {
      const nids = await resolveNoteIds();
      const { result: res, undo } = await withOwnUndo(() => anki.findAndReplace({
        nids,
        search: frSearch,
        replacement: frReplace,
        regex: frRegex,
        matchCase: frMatchCase,
        fieldName: frField,
      }));
      finishSuccess(`${res.count ?? nids.length}개 항목에서 내용을 바꾸었습니다.`, undo);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '찾아 바꾸기에 실패했습니다.',
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleOpenChangeNotetype = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const nids = await resolveNoteIds();
      const singleNt = await anki.getSingleNotetypeOfNotes(nids);
      if (!singleNt) {
        showToast(
          '노트 유형 변경은 같은 노트 유형을 선택한 경우에만 사용할 수 있습니다.',
          'error'
        );
        return;
      }
      setResolvedNtNoteIds(nids);
      setOldNtId(singleNt);
      setModal('changeNotetype');
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : '노트 유형 변경은 같은 노트 유형을 선택한 경우에만 사용할 수 있습니다.',
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (busy || deleteCounts === null) return;
    setBusy(true);
    try {
      const [nids, cids] = await Promise.all([
        resolveNoteIds(),
        resolveAllCardsOfNotes().catch(() => null),
      ]);
      const { undo } = await withOwnUndo(() => anki.removeNotes(nids, []));
      const deletedNotes = deleteCounts.notes > 0 ? deleteCounts.notes : nids.length;
      const deletedCards =
        cids !== null ? cids.length : deleteCounts.cards > 0 ? deleteCounts.cards : nids.length;
      onClearSelection();
      finishSuccess(
        `노트 ${deletedNotes.toLocaleString()}개(카드 ${deletedCards.toLocaleString()}장)를 삭제했습니다.`,
        undo
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '삭제에 실패했습니다.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const filteredDecks = useMemo(() => {
    const q = deckSearch.trim().toLowerCase();
    if (!q) return decks;
    return decks.filter((d) => (d.name ?? '').toLowerCase().includes(q));
  }, [decks, deckSearch]);

  const enteredTagTokens = useMemo(
    () => new Set(tagInput.trim().split(/\s+/).filter(Boolean)),
    [tagInput]
  );

  const tagSuggestions = useMemo(() => {
    const pieces = tagInput.split(/\s+/);
    const q = (pieces[pieces.length - 1] ?? '').trim().toLowerCase();
    if (!q) return allTags.slice(0, 10);
    return allTags.filter((t) => t.toLowerCase().includes(q)).slice(0, 10);
  }, [allTags, tagInput]);

  const actionsScrollRef = useRef<HTMLDivElement | null>(null);
  const [fadeLeft, setFadeLeft] = useState(false);
  const [fadeRight, setFadeRight] = useState(false);

  const updateActionFades = useCallback(() => {
    const el = actionsScrollRef.current;
    if (!el) return;
    setFadeLeft(el.scrollLeft > 2);
    setFadeRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);

  useEffect(() => {
    if (count === 0) return;
    updateActionFades();
    const el = actionsScrollRef.current;
    if (!el) return;
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateActionFades);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateActionFades);
    return () => window.removeEventListener('resize', updateActionFades);
  }, [count, updateActionFades]);

  useEffect(() => {
    const root = document.documentElement;
    if (count > 0) {
      root.dataset.hasBatchBar = '1';
    } else {
      delete root.dataset.hasBatchBar;
    }
    return () => {
      delete root.dataset.hasBatchBar;
    };
  }, [count]);

  if (count === 0) return null;

  return (
    <>
      <div className="amgi-batch-bar" role="region" aria-label="선택 항목 일괄 작업">
        <div className="amgi-batch-count">
          <button
            type="button"
            className="amgi-btn amgi-btn-ghost amgi-btn-icon"
            aria-label={`선택 해제 (${count})`}
            onClick={onClearSelection}
          >
            <IconClose size={20} />
          </button>
          <span className="amgi-batch-count-text tabular">
            {count.toLocaleString()}개
            <span className="amgi-batch-count-sub">선택</span>
          </span>
        </div>

        <div
          className="amgi-batch-actions-wrap"
          data-fade-left={fadeLeft || undefined}
          data-fade-right={fadeRight || undefined}
        >
          <div
            ref={actionsScrollRef}
            className="amgi-batch-actions"
            onScroll={updateActionFades}
          >
            <button
              type="button"
              className="amgi-batch-action"
              onClick={() => setModal('suspend')}
            >
              <IconClock size={20} />
              <span>일시중단</span>
            </button>

            <button type="button" className="amgi-batch-action" onClick={() => setModal('flag')}>
              <IconFlag size={20} />
              <span>깃발</span>
            </button>

            <button
              type="button"
              className="amgi-batch-action"
              onClick={() => {
                setDeckSearch('');
                setModal('deck');
              }}
            >
              <IconFolder size={20} />
              <span>덱 이동</span>
            </button>

            <button
              type="button"
              className="amgi-batch-action"
              onClick={() => {
                setTagOpMode('add');
                setTagInput('');
                setModal('tags');
              }}
            >
              <IconTag size={20} />
              <span>태그</span>
            </button>

            <button type="button" className="amgi-batch-action" onClick={() => setModal('menu')}>
              <IconMore size={20} />
              <span>더보기</span>
            </button>

            <button
              type="button"
              className="amgi-batch-action is-danger"
              onClick={() => setModal('delete')}
            >
              <IconTrash size={20} />
              <span>삭제</span>
            </button>
          </div>
        </div>
      </div>

      {/* Secondary Batch Action Menu (actions not directly on the main bar) */}
      <ActionMenu
        open={modal === 'menu'}
        onClose={() => setModal(null)}
        title={`추가 일괄 작업 (${count.toLocaleString()}개 선택됨)`}
        items={[
          {
            id: 'bury',
            label: '내일로 미루기 / 해제',
            description: '카드를 내일로 미루거나 오늘 다시 봅니다',
            onSelect: () => setModal('bury'),
          },
          {
            id: 'forget',
            label: '잊기 (새 카드로 되돌리기)',
            description: '복습 기록과 간격을 초기 상태로 돌립니다',
            onSelect: () => setModal('forget'),
          },
          {
            id: 'due',
            label: '복습 날짜 지정',
            description: '다음 복습 예정일을 직접 입력합니다',
            onSelect: () => setModal('due'),
          },
          {
            id: 'reposition',
            label: '새 카드 순서 변경 (위치 재지정)',
            description: '선택한 새 카드의 학습 시작 순서를 바꿉니다',
            onSelect: () => {
              setRepoStart(0);
              setRepoStep(1);
              setRepoRandomize(false);
              setRepoShift(true);
              setModal('reposition');
            },
          },
          {
            id: 'notetype',
            label: '노트 유형 변경',
            description: '같은 노트 유형의 필드·카드를 새 유형으로 바꿉니다',
            onSelect: () => void handleOpenChangeNotetype(),
          },
          {
            id: 'findReplace',
            label: '찾아 바꾸기',
            description: '선택한 노트의 필드 텍스트를 일괄 수정합니다',
            onSelect: () => {
              setFrSearch('');
              setFrReplace('');
              setFrField('');
              setModal('findReplace');
            },
          },
        ]}
      />

      {/* Move Deck */}
      <SheetOrDialog
        open={modal === 'deck'}
        onClose={() => setModal(null)}
        title="덱 이동"
        subtitle={`선택한 ${count}개 항목 이동`}
      >
        <div className="amgi-stack">
          <label className="amgi-search">
            <IconSearch size={20} />
            <input
              type="search"
              className="amgi-input"
              placeholder="이동할 덱 찾기..."
              value={deckSearch}
              onChange={(e) => setDeckSearch(e.target.value)}
            />
          </label>
          <div className="amgi-filter-list">
            {filteredDecks.map((d) => {
              const id = anki.toNumber(d.id);
              const name = d.name ?? '';
              const depth = Math.max(0, name.split('::').length - 1);
              return (
                <button
                  key={id}
                  type="button"
                  disabled={busy}
                  className="amgi-filter-option"
                  style={{ paddingInlineStart: 16 + Math.min(depth, 4) * 16 }}
                  onClick={() => void handleMoveDeck(id, name)}
                >
                  <span className="amgi-filter-option-label">{name}</span>
                </button>
              );
            })}
          </div>
        </div>
      </SheetOrDialog>

      {/* Flag */}
      <SheetOrDialog
        open={modal === 'flag'}
        onClose={() => setModal(null)}
        title="깃발 변경"
        subtitle={`선택한 ${count}개 항목`}
      >
        <div className="amgi-filter-list">
          {FLAG_LIST.map((item) => (
            <button
              key={item.flag}
              type="button"
              disabled={busy}
              className="amgi-filter-option"
              onClick={() => void handleSetFlag(item.flag)}
            >
              <span className="amgi-filter-option-lead">
                {item.flag > 0 ? (
                  <span className={`amgi-flag-badge amgi-flag-${item.flag}`}>
                    {item.flag}
                  </span>
                ) : (
                  <span className="amgi-flag-dot is-none" aria-hidden="true" />
                )}
                <span>{item.label}</span>
              </span>
            </button>
          ))}
        </div>
      </SheetOrDialog>

      {/* Tags Add/Remove */}
      <SheetOrDialog
        open={modal === 'tags'}
        onClose={() => setModal(null)}
        title="태그 추가 / 제거"
        subtitle={`선택한 ${count}개 항목`}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              onClick={() => setModal(null)}
            >
              취소
            </button>
            <button
              type="button"
              disabled={!tagInput.trim() || busy}
              className="amgi-btn amgi-btn-primary"
              onClick={() => void handleApplyTags()}
            >
              {tagOpMode === 'add' ? '태그 추가' : '태그 제거'}
            </button>
          </>
        }
      >
        <div className="amgi-stack">
          <div className="amgi-seg amgi-seg-block" role="group" aria-label="태그 작업">
            <button
              type="button"
              className={`amgi-seg-item ${tagOpMode === 'add' ? 'is-active' : ''}`.trim()}
              aria-pressed={tagOpMode === 'add'}
              onClick={() => setTagOpMode('add')}
            >
              태그 추가
            </button>
            <button
              type="button"
              className={`amgi-seg-item ${tagOpMode === 'remove' ? 'is-active' : ''}`.trim()}
              aria-pressed={tagOpMode === 'remove'}
              onClick={() => setTagOpMode('remove')}
            >
              태그 제거
            </button>
          </div>
          <label className="form-field">
            <span>태그 (띄어쓰기로 여러 개 입력)</span>
            <input
              type="text"
              className="amgi-input"
              placeholder="예: 중요 일본어::단어"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
            />
          </label>
          {tagSuggestions.length > 0 && (
            <div className="amgi-chip-wrap">
              {tagSuggestions.map((t) => {
                const alreadyAdded = enteredTagTokens.has(t);
                return (
                  <button
                    key={t}
                    type="button"
                    className="amgi-chip"
                    aria-pressed={alreadyAdded}
                    onClick={() => setTagInput((prev) => appendTagToken(prev, t))}
                  >
                    {alreadyAdded ? `✓ ${t}` : `+ ${t}`}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </SheetOrDialog>

      {/* Suspend / Unsuspend */}
      <SheetOrDialog
        open={modal === 'suspend'}
        onClose={() => setModal(null)}
        title="일시중단 / 해제"
        subtitle={`선택한 ${count}개 항목`}
      >
        <div className="amgi-filter-list">
          <button
            type="button"
            disabled={busy}
            className="amgi-filter-option"
            onClick={() => void handleSuspend(true)}
          >
            <span>일시중단하기</span>
          </button>
          <button
            type="button"
            disabled={busy}
            className="amgi-filter-option"
            onClick={() => void handleSuspend(false)}
          >
            <span>일시중단 해제하기</span>
          </button>
        </div>
      </SheetOrDialog>

      {/* Bury / Unbury */}
      <SheetOrDialog
        open={modal === 'bury'}
        onClose={() => setModal(null)}
        title="내일로 미루기 / 해제"
        subtitle={`선택한 ${count}개 항목`}
      >
        <div className="amgi-filter-list">
          <button
            type="button"
            disabled={busy}
            className="amgi-filter-option"
            onClick={() => void handleBury(true)}
          >
            <span>내일로 미루기</span>
          </button>
          <button
            type="button"
            disabled={busy}
            className="amgi-filter-option"
            onClick={() => void handleBury(false)}
          >
            <span>미룸 해제</span>
          </button>
        </div>
      </SheetOrDialog>

      {/* Forget */}
      <SheetOrDialog
        open={modal === 'forget'}
        onClose={() => setModal(null)}
        title="잊기 (새 카드로 되돌리기)"
        subtitle={`선택한 ${count}개 항목`}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              onClick={() => setModal(null)}
            >
              취소
            </button>
            <button
              type="button"
              disabled={busy}
              className="amgi-btn amgi-btn-danger"
              onClick={() => void handleForget()}
            >
              새 카드로 되돌리기
            </button>
          </>
        }
      >
        <div className="amgi-sheet-rows">
          <div className="amgi-setting-row">
            <div className="amgi-setting-text">
              <span className="amgi-setting-label">원래 순서 위치 복원</span>
              <span className="amgi-setting-desc">추가된 순서 번호를 원래대로 돌립니다</span>
            </div>
            <Switch checked={forgetRestorePos} onChange={setForgetRestorePos} />
          </div>
          <div className="amgi-setting-row">
            <div className="amgi-setting-text">
              <span className="amgi-setting-label">복습·실패 횟수 초기화</span>
              <span className="amgi-setting-desc">카드에 표시되는 누적 횟수를 0으로 초기화합니다</span>
            </div>
            <Switch checked={forgetResetCounts} onChange={setForgetResetCounts} />
          </div>
        </div>
      </SheetOrDialog>

      {/* Set Due Date */}
      <SheetOrDialog
        open={modal === 'due'}
        onClose={() => setModal(null)}
        title="복습 날짜 지정"
        subtitle={`선택한 ${count}개 항목`}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              onClick={() => setModal(null)}
            >
              취소
            </button>
            <button
              type="button"
              disabled={!dueDays.trim() || busy}
              className="amgi-btn amgi-btn-primary"
              onClick={() => void handleSetDueDate()}
            >
              적용
            </button>
          </>
        }
      >
        <div className="amgi-stack">
          <label className="form-field">
            <span>며칠 후 복습할까요?</span>
            <input
              type="text"
              className="amgi-input tabular"
              placeholder="예: 0, 3, 1-7, 7!"
              value={dueDays}
              onChange={(e) => setDueDays(e.target.value)}
            />
          </label>
          <div className="amgi-chip-wrap">
            {[
              { val: '0', label: '오늘 (0)' },
              { val: '3', label: '3일 후 (3)' },
              { val: '1-7', label: '1~7일 무작위 (1-7)' },
              { val: '7!', label: '간격도 재설정 (7!)' },
            ].map((p) => (
              <button
                key={p.val}
                type="button"
                className="amgi-chip"
                aria-pressed={dueDays === p.val}
                onClick={() => setDueDays(p.val)}
              >
                {p.label}
              </button>
            ))}
          </div>
          <p className="amgi-field-hint amgi-sheet-text">
            숫자만 입력하면(예: 7) 복습 예정일만 바꿉니다. 뒤에 !를 붙이면(예: 7!) 다음 복습 간격도
            해당 일수로 함께 재설정됩니다.
          </p>
        </div>
      </SheetOrDialog>

      {/* Find and Replace */}
      <SheetOrDialog
        open={modal === 'findReplace'}
        onClose={() => setModal(null)}
        title="찾아 바꾸기"
        subtitle={`선택한 ${count}개 항목에서 텍스트를 바꿉니다`}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              onClick={() => setModal(null)}
            >
              취소
            </button>
            <button
              type="button"
              disabled={!frSearch || busy}
              className="amgi-btn amgi-btn-danger"
              onClick={() => void handleFindAndReplace()}
            >
              모두 바꾸기
            </button>
          </>
        }
      >
        <div className="amgi-stack">
          <label className="form-field">
            <span>대상 필드</span>
            <select
              className="amgi-select"
              value={frField}
              onChange={(e) => setFrField(e.target.value)}
            >
              <option value="">모든 필드</option>
              {frFields.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          <label className="form-field">
            <span>찾을 내용</span>
            <input
              type="text"
              className="amgi-input"
              value={frSearch}
              onChange={(e) => setFrSearch(e.target.value)}
            />
          </label>
          <label className="form-field">
            <span>바꿀 내용</span>
            <input
              type="text"
              className="amgi-input"
              value={frReplace}
              onChange={(e) => setFrReplace(e.target.value)}
            />
          </label>
          <div className="amgi-sheet-rows">
            <div className="amgi-setting-row">
              <div className="amgi-setting-text">
                <span className="amgi-setting-label">대소문자 구분</span>
                <span className="amgi-setting-desc">영문 대문자와 소문자를 다르게 취급합니다</span>
              </div>
              <Switch
                checked={frMatchCase}
                onChange={setFrMatchCase}
                aria-label="대소문자 구분"
              />
            </div>
            <div className="amgi-setting-row">
              <div className="amgi-setting-text">
                <span className="amgi-setting-label">정규식 사용</span>
                <span className="amgi-setting-desc">찾을 내용을 정규 표현식 패턴으로 해석합니다</span>
              </div>
              <Switch
                checked={frRegex}
                onChange={setFrRegex}
                aria-label="정규식 사용"
              />
            </div>
          </div>
        </div>
      </SheetOrDialog>

      {/* Change Notetype */}
      <ChangeNotetypeDialog
        open={modal === 'changeNotetype'}
        onClose={() => setModal(null)}
        noteIds={resolvedNtNoteIds}
        oldNotetypeId={oldNtId}
        onChanged={() => {
          dropResolved();
          setModal(null);
          bumpCollection();
          onMutated();
        }}
      />

      {/* Delete Confirm */}
      <SheetOrDialog
        open={modal === 'delete'}
        onClose={() => {
          if (!busy) setModal(null);
        }}
        title="선택 항목 삭제"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busy}
              onClick={() => setModal(null)}
            >
              취소
            </button>
            <button
              type="button"
              disabled={busy || deleteCounts === null}
              className="amgi-btn amgi-btn-danger"
              onClick={() => void handleDelete()}
            >
              {busy ? '삭제 중...' : deleteCounts === null ? '계산 중...' : '삭제'}
            </button>
          </>
        }
      >
        {deleteCounts === null ? (
          <p className="amgi-prose amgi-sheet-text">
            선택한 항목의 노트와 카드 수를 확인하는 중…
          </p>
        ) : (
          <p className="amgi-prose amgi-sheet-text">
            노트 <strong className="tabular">{deleteCounts.notes.toLocaleString()}개</strong>와
            그 노트의 카드 <strong className="tabular">{deleteCounts.cards.toLocaleString()}장</strong>
            (선택하지 않은 형제 카드 포함)을 삭제합니다.
            삭제 후 알림의 되돌리기 버튼으로 복구할 수 있습니다.
          </p>
        )}
      </SheetOrDialog>
      {/* Reposition New Cards Modal */}
      <SheetOrDialog
        open={modal === 'reposition'}
        onClose={() => {
          if (!busy) setModal(null);
        }}
        title="새 카드 순서 변경"
        subtitle={`선택한 ${count.toLocaleString()}개 항목 중 새 카드 순서를 재지정합니다`}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busy}
              onClick={() => setModal(null)}
            >
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const cids = await resolveCardIds();
                  const { undo } = await withOwnUndo(() => anki.repositionNewCards({
                    cardIds: cids,
                    startingFrom: Math.max(0, repoStart),
                    stepSize: Math.max(1, repoStep),
                    randomize: repoRandomize,
                    shiftExisting: repoShift,
                  }));
                  finishSuccess(`새 카드 ${cids.length.toLocaleString()}장의 순서를 변경했습니다.`, undo);
                } catch (err) {
                  showToast(
                    err instanceof Error ? err.message : '순서를 변경하지 못했습니다.',
                    'error'
                  );
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? '적용 중...' : '적용'}
            </button>
          </>
        }
      >
        <div className="amgi-stack">
          <div className="form-field">
            <label htmlFor="batch-repo-start">
              시작 위치 번호
            </label>
            <input
              id="batch-repo-start"
              type="number"
              min={0}
              className="amgi-input tabular"
              value={repoStart}
              onChange={(e) => setRepoStart(Math.max(0, Number(e.target.value) || 0))}
            />
          </div>
          <div className="form-field">
            <label htmlFor="batch-repo-step">
              간격 (Step)
            </label>
            <input
              id="batch-repo-step"
              type="number"
              min={1}
              className="amgi-input tabular"
              value={repoStep}
              onChange={(e) => setRepoStep(Math.max(1, Number(e.target.value) || 1))}
            />
          </div>
          <div className="amgi-setting-row">
            <div className="amgi-setting-text">
              <span className="amgi-setting-label">순서 무작위 섞기</span>
              <span className="amgi-setting-desc">선택한 새 카드들을 무작위 순서로 배치합니다</span>
            </div>
            <Switch
              checked={repoRandomize}
              onChange={setRepoRandomize}
              aria-label="순서 무작위 섞기"
            />
          </div>
          <div className="amgi-setting-row">
            <div className="amgi-setting-text">
              <span className="amgi-setting-label">기존 카드 뒤로 밀기</span>
              <span className="amgi-setting-desc">겹치는 번호가 있으면 기존 새 카드를 뒤로 이동합니다</span>
            </div>
            <Switch
              checked={repoShift}
              onChange={setRepoShift}
              aria-label="기존 카드 뒤로 밀기"
            />
          </div>
        </div>
      </SheetOrDialog>
    </>
  );
}
