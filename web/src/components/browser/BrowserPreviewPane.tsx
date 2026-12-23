import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as anki from '../../anki';
import { useApp } from '../../context/AppContext';
import { resolveAudioRate, resolveFontScale, resolveLineHeight } from '../../studyPrefs';
import {
  ActionMenu,
  IconCheck,
  IconEdit,
  IconExternal,
  IconFlag,
  IconFolder,
  IconMore,
  IconSearch,
  IconStar,
  IconTrash,
  SheetOrDialog,
  useToast,
} from '../../ui';
import { CardFrame, type CardFrameHandle } from '../shared/CardFrame';
import {
  backShowsFront,
  bothSidesHtml,
  previewSide,
  previewSoundUrl,
  usePreviewSound,
  type PreviewFace,
  type PreviewSide,
} from '../shared/cardPreview';
import { resolvePreviewFace } from './browserLogic';
import { type OwnUndo, withOwnUndo } from '../shared/ownUndo';
import { copy } from '../../copy/edits';

export interface BrowserPreviewContentProps {
  itemId: number;
  isNotesMode: boolean;
  cachedDecks?: anki.DeckNameId[];
  onMutated: () => void;
  onCloseSheet?: () => void;
}

export function BrowserPreviewContent({
  itemId,
  isNotesMode,
  cachedDecks,
  onMutated,
  onCloseSheet,
}: BrowserPreviewContentProps) {
  const { prefs, setPref, resolvedTheme, navigate, bumpCollection } = useApp();
  const { showToast } = useToast();
  const frameRef = useRef<CardFrameHandle | null>(null);
  const loadGenRef = useRef(0);
  const decksCacheRef = useRef<anki.DeckNameId[]>([]);
  if (cachedDecks && cachedDecks.length > 0) {
    decksCacheRef.current = cachedDecks;
  }

  const fontScale = resolveFontScale(prefs);
  const lineHeight = resolveLineHeight(prefs);

  // The tabs choose the side every card opens on. Tapping the card only flips this one.
  const chosenSide = resolvePreviewFace(prefs['browser.previewSide']);
  const chosenSideRef = useRef(chosenSide);
  const [side, setSide] = useState<PreviewFace>(chosenSide);
  const { play: playSound, stop: stopSound } = usePreviewSound(resolveAudioRate(prefs));
  const [loading, setLoading] = useState(true);
  /** The item on screen. The next one is chosen before it has loaded. */
  const [shownKey, setShownKey] = useState('');
  const [card, setCard] = useState<anki.Card | null>(null);
  const [note, setNote] = useState<anki.Note | null>(null);
  const [noteCardIds, setNoteCardIds] = useState<number[]>([]);
  const [noteCardIdx, setNoteCardIdx] = useState(0);
  const [notetypeName, setNotetypeName] = useState('');
  const [deckName, setDeckName] = useState('');
  const [rendered, setRendered] = useState<{
    front: PreviewSide;
    back: PreviewSide;
    frontInBack: boolean;
    css: string;
  } | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [flagOpen, setFlagOpen] = useState(false);
  const [moveDeckOpen, setMoveDeckOpen] = useState(false);
  const [moveDecks, setMoveDecks] = useState<anki.DeckNameId[]>([]);
  const [moveDeckSearch, setMoveDeckSearch] = useState('');
  const [movingDeck, setMovingDeck] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const getDecksCached = useCallback(async (): Promise<anki.DeckNameId[]> => {
    if (decksCacheRef.current.length > 0) return decksCacheRef.current;
    const fetched = await anki.getDeckNames(false, true).catch(() => [] as anki.DeckNameId[]);
    if (fetched.length > 0) decksCacheRef.current = fetched;
    return fetched;
  }, []);

  const itemIdRef = useRef(itemId);
  itemIdRef.current = itemId;
  const loadItem = useCallback(
    async (preferredNoteCardIdx?: number) => {
      // An action on the previous item can finish after the next one was chosen.
      if (itemIdRef.current !== itemId) return;
      const gen = ++loadGenRef.current;
      setLoading(true);
      try {
        let loadedCard: anki.Card | null = null;
        let loadedNote: anki.Note | null = null;
        let renderedRes: anki.RenderCardResponse | null = null;
        let nt: anki.Notetype | null = null;
        let decks: anki.DeckNameId[] = decksCacheRef.current;
        let shownIdx = 0;

        if (isNotesMode) {
          const [noteRes, cids] = await Promise.all([
            anki.getNote(itemId),
            anki.cardsOfNote(itemId),
          ]);
          if (gen !== loadGenRef.current) return;
          loadedNote = noteRes;
          setNoteCardIds(cids);
          const clampedIdx =
            cids.length > 0
              ? Math.max(0, Math.min(preferredNoteCardIdx ?? noteCardIdx, cids.length - 1))
              : 0;
          setNoteCardIdx(clampedIdx);
          shownIdx = clampedIdx;

          if (cids.length > 0) {
            const targetCardId = cids[clampedIdx];
            const [cardRes, renderRes, ntRes, decksRes] = await Promise.all([
              anki.getCard(targetCardId),
              anki.renderExistingCard(targetCardId, true, false),
              anki.getNotetype(loadedNote.notetypeId).catch(() => null),
              getDecksCached(),
            ]);
            if (gen !== loadGenRef.current) return;
            loadedCard = cardRes;
            renderedRes = renderRes;
            nt = ntRes;
            decks = decksRes;
          } else {
            nt = await anki.getNotetype(loadedNote.notetypeId).catch(() => null);
            if (gen !== loadGenRef.current) return;
          }
        } else {
          setNoteCardIds([]);
          setNoteCardIdx(0);
          const [cardRes, renderRes, decksRes] = await Promise.all([
            anki.getCard(itemId),
            anki.renderExistingCard(itemId, true, false),
            getDecksCached(),
          ]);
          if (gen !== loadGenRef.current) return;
          loadedCard = cardRes;
          renderedRes = renderRes;
          decks = decksRes;

          loadedNote = await anki.getNote(loadedCard.noteId);
          if (gen !== loadGenRef.current) return;
          nt = await anki.getNotetype(loadedNote.notetypeId).catch(() => null);
          if (gen !== loadGenRef.current) return;
        }

        const [front, back] = await Promise.all([
          previewSide(renderedRes?.questionNodes, true),
          previewSide(renderedRes?.answerNodes, false),
        ]);
        if (gen !== loadGenRef.current) return;
        setShownKey(`${itemId}:${shownIdx}`);
        setCard(loadedCard);
        setNote(loadedNote);
        setNotetypeName(nt?.name ?? '');
        if (loadedCard) {
          const dId = anki.toNumber(loadedCard.deckId);
          const foundDeck = decks.find((d) => anki.toNumber(d.id) === dId);
          setDeckName(foundDeck?.name ?? '');
          const template = nt?.templates?.[loadedCard.templateIdx] ?? nt?.templates?.[0];
          setRendered({
            front,
            back,
            frontInBack: backShowsFront(template?.config?.aFormat),
            css: renderedRes?.css ?? '',
          });
        } else {
          setDeckName('');
          setRendered(null);
        }
      } catch (err) {
        if (gen !== loadGenRef.current) return;
        showToast(
          err instanceof Error ? err.message : '카드 미리보기를 불러오지 못했습니다.',
          'error'
        );
      } finally {
        if (gen === loadGenRef.current) {
          setLoading(false);
        }
      }
    },
    // noteCardIdx is passed explicitly when switching cards inside a note
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [itemId, isNotesMode, getDecksCached, showToast]
  );

  useEffect(() => {
    setSide(chosenSideRef.current);
    stopSound();
    setActionsOpen(false);
    setFlagOpen(false);
    setMoveDeckOpen(false);
    setConfirmDeleteOpen(false);
    void loadItem(0);
  }, [loadItem, stopSound]);

  useEffect(() => {
    if (!moveDeckOpen) return;
    if (decksCacheRef.current.length > 0) {
      setMoveDecks(decksCacheRef.current);
      return;
    }
    anki
      .getDeckNames(false, true)
      .then((list) => {
        decksCacheRef.current = list;
        setMoveDecks(list);
      })
      .catch(() => setMoveDecks([]));
  }, [moveDeckOpen]);

  useEffect(() => {
    if (!rendered || !frameRef.current) return;
    const qHtml = rendered.front.html;
    const aHtml = rendered.back.html;

    if (side === 'question') {
      frameRef.current.render({
        side: 'question',
        html: qHtml,
        preloadAnswerHtml: aHtml,
        css: rendered.css ?? '',
        theme: resolvedTheme,
        fontScale,
        lineHeight,
        tapToFlip: true,
      });
    } else if (side === 'answer') {
      frameRef.current.render({
        side: 'answer',
        html: aHtml,
        css: rendered.css ?? '',
        theme: resolvedTheme,
        fontScale,
        lineHeight,
        tapToFlip: true,
      });
    } else {
      frameRef.current.render({
        side: 'answer',
        html: bothSidesHtml(rendered.front, rendered.back, rendered.frontInBack),
        css: rendered.css ?? '',
        theme: resolvedTheme,
        fontScale,
        lineHeight,
        tapToFlip: false,
      });
    }
  }, [rendered, side, resolvedTheme, fontScale, lineHeight]);

  // Until the chosen item is on screen there is nothing to act on.
  const ready = shownKey === `${itemId}:${noteCardIdx}`;
  const cardIdNum = ready && card ? anki.toNumber(card.id) : 0;
  const currentDeckIdNum = card ? anki.toNumber(card.deckId) : 0;
  const noteIdNum = ready && note ? anki.toNumber(note.id) : 0;
  const isSuspended = card ? card.queue === -1 : false;
  const isBuried = card ? card.queue === -2 || card.queue === -3 : false;
  const isMarked = note ? (note.tags ?? []).includes('marked') : false;
  const flagNum = card ? card.flags & 7 : 0;

  const chooseSide = (next: PreviewFace) => {
    chosenSideRef.current = next;
    setSide(next);
    void setPref('browser.previewSide', next).catch(() => undefined);
  };

  // The pane may show another card by the time the toast is tapped.
  const reloadShown = useRef(() => {});
  reloadShown.current = () => void loadItem(noteCardIdx);

  const undoAction = (undo?: OwnUndo) => undo && { label: '되돌리기', onClick: async () => {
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
    bumpCollection();
    onMutated();
    reloadShown.current();
  } };

  const handleToggleMark = async () => {
    if (!noteIdNum) return;
    try {
      if (isMarked) {
        const { undo } = await withOwnUndo(() => anki.removeNoteTags([noteIdNum], 'marked'));
        showToast('별표 표시를 해제했습니다.', 'info', undoAction(undo));
      } else {
        const { undo } = await withOwnUndo(() => anki.addNoteTags([noteIdNum], 'marked'));
        showToast('별표로 표시했습니다.', 'info', undoAction(undo));
      }
      bumpCollection();
      onMutated();
      void loadItem(noteCardIdx);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '작업에 실패했습니다.', 'error');
    }
  };

  const handleSetFlag = async (flag: number) => {
    if (!cardIdNum) return;
    try {
      const { undo } = await withOwnUndo(() => anki.setFlag([cardIdNum], flag));
      setFlagOpen(false);
      showToast(
        flag === 0 ? '깃발을 해제했습니다.' : `깃발 ${flag}번을 지정했습니다.`,
        'info',
        undoAction(undo)
      );
      bumpCollection();
      onMutated();
      void loadItem(noteCardIdx);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '깃발 변경에 실패했습니다.', 'error');
    }
  };

  const handleMoveDeck = async (targetDeckId: number, targetDeckName: string) => {
    if (!cardIdNum || movingDeck) return;
    setMovingDeck(true);
    try {
      const { undo } = await withOwnUndo(() => anki.setDeck([cardIdNum], targetDeckId));
      setMoveDeckOpen(false);
      showToast(`카드를 "${targetDeckName}" 덱으로 이동했습니다.`, 'success', undoAction(undo));
      bumpCollection();
      onMutated();
      void loadItem(noteCardIdx);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '덱 이동에 실패했습니다.', 'error');
    } finally {
      setMovingDeck(false);
    }
  };

  const handleToggleSuspend = async () => {
    if (!cardIdNum) return;
    try {
      if (isSuspended) {
        const { undo } = await withOwnUndo(() => anki.restoreBuriedAndSuspendedCards([cardIdNum]));
        showToast('일시중단을 해제했습니다.', 'info', undoAction(undo));
      } else {
        const { undo } = await withOwnUndo(() => anki.buryOrSuspendCards([cardIdNum], [], anki.BuryOrSuspendMode.SUSPEND));
        showToast('카드를 일시중단했습니다.', 'info', undoAction(undo));
      }
      bumpCollection();
      onMutated();
      void loadItem(noteCardIdx);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '작업에 실패했습니다.', 'error');
    }
  };

  const handleToggleBury = async () => {
    if (!cardIdNum) return;
    try {
      if (isBuried) {
        const { undo } = await withOwnUndo(() => anki.restoreBuriedAndSuspendedCards([cardIdNum]));
        showToast('미룸을 해제했습니다.', 'info', undoAction(undo));
      } else {
        const { undo } = await withOwnUndo(() => anki.buryOrSuspendCards([cardIdNum], [], anki.BuryOrSuspendMode.BURY_USER));
        showToast('카드를 내일로 미뤘습니다.', 'info', undoAction(undo));
      }
      bumpCollection();
      onMutated();
      void loadItem(noteCardIdx);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '작업에 실패했습니다.', 'error');
    }
  };

  const handleDeleteNote = async () => {
    if (!noteIdNum) return;
    try {
      const { undo } = await withOwnUndo(() => anki.removeNotes([noteIdNum], []));
      setConfirmDeleteOpen(false);
      onCloseSheet?.();
      showToast('노트를 삭제했습니다.', 'success', undoAction(undo));
      bumpCollection();
      onMutated();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '삭제하지 못했습니다.', 'error');
    }
  };

  const filteredMoveDecks = useMemo(() => {
    const q = moveDeckSearch.trim().toLowerCase();
    if (!q) return moveDecks;
    return moveDecks.filter((d) => (d.name ?? '').toLowerCase().includes(q));
  }, [moveDecks, moveDeckSearch]);

  const actionItems = useMemo(
    () => [
      {
        id: 'mark',
        label: isMarked ? '별표 표시 해제' : '별표 표시(★)',
        icon: <IconStar size={18} />,
        onSelect: () => void handleToggleMark(),
      },
      ...(cardIdNum
        ? [
            {
              id: 'move-deck',
              label: '덱 이동',
              icon: <IconFolder size={18} />,
              onSelect: () => {
                setMoveDeckSearch('');
                setMoveDeckOpen(true);
              },
            },
          ]
        : []),
      {
        id: 'flag',
        label: '깃발 변경',
        icon: <IconFlag size={18} />,
        onSelect: () => setFlagOpen(true),
      },
      {
        id: 'suspend',
        label: isSuspended ? '일시중단 해제' : '일시중단',
        onSelect: () => void handleToggleSuspend(),
      },
      {
        id: 'bury',
        label: isBuried ? '미룸 해제' : '내일로 미루기',
        onSelect: () => void handleToggleBury(),
      },
      ...(cardIdNum
        ? [
            {
              id: 'info',
              label: '카드 상세 정보 보기',
              icon: <IconExternal size={18} />,
              onSelect: () => {
                onCloseSheet?.();
                navigate(`#/card-info/${cardIdNum}`);
              },
            },
          ]
        : []),
      {
        id: 'delete',
        label: '노트 삭제',
        icon: <IconTrash size={18} />,
        destructive: true,
        onSelect: () => setConfirmDeleteOpen(true),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isMarked, isSuspended, isBuried, cardIdNum, noteIdNum, noteCardIdx]
  );

  return (
    <div className="amgi-preview-content">
      <div className="amgi-preview-toolbar">
        <div className="amgi-seg" role="tablist" aria-label="미리보기 면">
          <button
            type="button"
            role="tab"
            aria-selected={side === 'question'}
            className={`amgi-seg-item ${side === 'question' ? 'is-active' : ''}`.trim()}
            onClick={() => chooseSide('question')}
          >
            앞면
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={side === 'answer'}
            className={`amgi-seg-item ${side === 'answer' ? 'is-active' : ''}`.trim()}
            onClick={() => chooseSide('answer')}
          >
            뒷면
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={side === 'both'}
            className={`amgi-seg-item ${side === 'both' ? 'is-active' : ''}`.trim()}
            onClick={() => chooseSide('both')}
          >
            양면
          </button>
        </div>

        <div className="amgi-preview-toolbar-actions">
          {note && (
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary amgi-btn-sm"
              disabled={!ready}
              onClick={() => {
                onCloseSheet?.();
                navigate(`#/note/${noteIdNum}`);
              }}
            >
              <IconEdit size={16} />
              <span>편집</span>
            </button>
          )}
          <button
            type="button"
            className="amgi-btn amgi-btn-ghost amgi-btn-icon"
            aria-label="카드 작업 더 보기"
            disabled={!ready}
            onClick={() => setActionsOpen(true)}
          >
            <IconMore size={18} />
          </button>
        </div>
      </div>

      {isNotesMode && noteCardIds.length > 1 && (
        <div className="amgi-preview-card-switcher" aria-label="노트의 카드 전환">
          <span className="amgi-preview-card-count tabular">
            카드 {noteCardIdx + 1} / {noteCardIds.length}
          </span>
          <div className="amgi-preview-card-chips">
            {noteCardIds.map((cid, idx) => (
              <button
                key={cid}
                type="button"
                className="amgi-chip"
                aria-pressed={idx === noteCardIdx}
                onClick={() => {
                  if (idx !== noteCardIdx) {
                    setNoteCardIdx(idx);
                    void loadItem(idx);
                  }
                }}
              >
                카드 {idx + 1}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="amgi-card amgi-preview-frame-box">
        {loading && <div className="amgi-preview-loading">불러오는 중...</div>}
        <CardFrame
          ref={frameRef}
          theme={resolvedTheme}
          fontScale={fontScale}
          lineHeight={lineHeight}
          title="선택한 카드 미리보기"
          onCardTap={() => setSide((s) => (s === 'question' ? 'answer' : 'question'))}
          onPlaySound={(tag) =>
            playSound(rendered ? previewSoundUrl(tag, rendered.front, rendered.back) : null)
          }
        />
      </div>

      <div className="amgi-preview-meta">
        {(flagNum > 0 || isMarked || isSuspended || isBuried) && (
          <div className="amgi-preview-meta-row is-states">
            {flagNum > 0 && (
              <span className={`amgi-flag-badge amgi-flag-${flagNum}`}>{flagNum}</span>
            )}
            {isMarked && <span className="amgi-state-pill marked">★ 별표</span>}
            {isSuspended && <span className="amgi-state-pill suspended">일시중단</span>}
            {isBuried && <span className="amgi-state-pill buried">내일로 미룸</span>}
          </div>
        )}
        {deckName && (
          <div className="amgi-preview-meta-row">
            <span className="amgi-preview-meta-label">덱</span>
            <span className="amgi-preview-meta-value">{deckName}</span>
          </div>
        )}
        {notetypeName && (
          <div className="amgi-preview-meta-row">
            <span className="amgi-preview-meta-label">유형</span>
            <span className="amgi-preview-meta-value">
              {notetypeName}
              {isNotesMode && noteCardIds.length > 1 ? ` · 카드 ${noteCardIds.length}장` : ''}
            </span>
          </div>
        )}
        {note && note.tags && note.tags.length > 0 && (
          <div className="amgi-preview-meta-row">
            <span className="amgi-preview-meta-label">태그</span>
            <span className="amgi-preview-meta-tags">
              {note.tags.map((t) => (
                <span key={t} className="amgi-state-pill">
                  {t}
                </span>
              ))}
            </span>
          </div>
        )}
      </div>

      <ActionMenu
        open={actionsOpen}
        onClose={() => setActionsOpen(false)}
        title="카드 작업"
        items={actionItems}
      />

      <SheetOrDialog
        open={moveDeckOpen}
        onClose={() => setMoveDeckOpen(false)}
        title="덱 이동"
        subtitle="이 카드를 옮길 덱을 선택하세요"
      >
        <div className="amgi-stack">
          <label className="amgi-search">
            <IconSearch size={20} />
            <input
              type="search"
              className="amgi-input"
              placeholder="이동할 덱 찾기..."
              value={moveDeckSearch}
              onChange={(e) => setMoveDeckSearch(e.target.value)}
            />
          </label>
          <div className="amgi-filter-list">
            {filteredMoveDecks.map((d) => {
              const id = anki.toNumber(d.id);
              const name = d.name ?? '';
              const depth = Math.max(0, name.split('::').length - 1);
              const isCurrent = id === currentDeckIdNum;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={movingDeck}
                  className={`amgi-filter-option ${isCurrent ? 'selected' : ''}`}
                  style={{ paddingInlineStart: 16 + Math.min(depth, 4) * 16 }}
                  onClick={() => void handleMoveDeck(id, name)}
                >
                  <span className="amgi-filter-option-label">{name}</span>
                  {isCurrent && <IconCheck size={18} />}
                </button>
              );
            })}
          </div>
        </div>
      </SheetOrDialog>

      <SheetOrDialog
        open={flagOpen}
        onClose={() => setFlagOpen(false)}
        title="깃발 선택"
      >
        <div className="amgi-filter-list">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((f) => {
            const labels = ['해제', '빨강', '주황', '초록', '파랑', '분홍', '청록', '보라'];
            return (
              <button
                key={f}
                type="button"
                className={`amgi-filter-option ${flagNum === f ? 'selected' : ''}`}
                onClick={() => void handleSetFlag(f)}
              >
                <span className="amgi-filter-option-lead">
                  {f > 0 ? (
                    <span className={`amgi-flag-badge amgi-flag-${f}`}>{f}</span>
                  ) : (
                    <span className="amgi-flag-dot is-none" aria-hidden="true" />
                  )}
                  <span>{f === 0 ? '깃발 해제' : `${f} ${labels[f]}`}</span>
                </span>
              </button>
            );
          })}
        </div>
      </SheetOrDialog>

      <SheetOrDialog
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        title="노트 삭제"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              onClick={() => setConfirmDeleteOpen(false)}
            >
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-danger"
              onClick={() => void handleDeleteNote()}
            >
              삭제
            </button>
          </>
        }
      >
        <p className="amgi-prose amgi-sheet-text">
          선택한 노트를 삭제할까요? 삭제 후 알림의 되돌리기 버튼으로 복구할 수 있습니다.
        </p>
      </SheetOrDialog>
    </div>
  );
}

export interface BrowserPreviewPaneProps {
  activeItemId: number | null;
  isNotesMode: boolean;
  cachedDecks?: anki.DeckNameId[];
  onMutated: () => void;
  onHidePane?: () => void;
}

export function BrowserPreviewPane({
  activeItemId,
  isNotesMode,
  cachedDecks,
  onMutated,
  onHidePane,
}: BrowserPreviewPaneProps) {
  return (
    <aside className="amgi-browser-preview-pane" aria-label="카드 미리보기">
      {activeItemId === null ? (
        <div className="amgi-browser-empty is-pane">
          <div className="amgi-browser-empty-title">미리보기</div>
          <div className="amgi-browser-empty-body">
            왼쪽 목록에서 항목을 선택하면 카드 화면을 바로 확인할 수 있습니다.
          </div>
          {onHidePane && (
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary amgi-btn-sm"
              onClick={onHidePane}
            >
              미리보기 숨기기
            </button>
          )}
        </div>
      ) : (
        <BrowserPreviewContent
          key={isNotesMode ? 'n' : 'c'}
          itemId={activeItemId}
          isNotesMode={isNotesMode}
          cachedDecks={cachedDecks}
          onMutated={onMutated}
        />
      )}
    </aside>
  );
}

export function BrowserPreviewSheet({
  open,
  onClose,
  ids,
  activeItemId,
  isNotesMode,
  cachedDecks,
  onSelectId,
  onMutated,
}: {
  open: boolean;
  onClose: () => void;
  ids: number[];
  activeItemId: number | null;
  isNotesMode: boolean;
  cachedDecks?: anki.DeckNameId[];
  onSelectId: (id: number) => void;
  onMutated: () => void;
}) {
  const idx = activeItemId !== null ? ids.indexOf(activeItemId) : -1;
  const hasPrev = idx > 0;
  const hasNext = idx >= 0 && idx < ids.length - 1;

  return (
    <SheetOrDialog
      open={open && activeItemId !== null}
      onClose={onClose}
      title="카드 미리보기"
      subtitle={
        idx >= 0
          ? `${(idx + 1).toLocaleString()} / ${ids.length.toLocaleString()}`
          : undefined
      }
      maxWidth={680}
      footer={
        <div className="amgi-preview-nav">
          <button
            type="button"
            className="amgi-btn amgi-btn-secondary"
            disabled={!hasPrev}
            onClick={() => onSelectId(ids[idx - 1])}
          >
            이전 {isNotesMode ? '노트' : '카드'}
          </button>
          <button
            type="button"
            className="amgi-btn amgi-btn-secondary"
            disabled={!hasNext}
            onClick={() => onSelectId(ids[idx + 1])}
          >
            다음 {isNotesMode ? '노트' : '카드'}
          </button>
        </div>
      }
    >
      {activeItemId !== null && (
        <div className="amgi-preview-sheet-body">
          <BrowserPreviewContent
            key={isNotesMode ? 'n' : 'c'}
            itemId={activeItemId}
            isNotesMode={isNotesMode}
            cachedDecks={cachedDecks}
            onMutated={onMutated}
            onCloseSheet={onClose}
          />
        </div>
      )}
    </SheetOrDialog>
  );
}

