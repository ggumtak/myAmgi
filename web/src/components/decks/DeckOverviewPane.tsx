import React, { useEffect, useMemo, useState } from 'react';
import * as anki from '../../anki';
import { useApp } from '../../context/AppContext';
import {
  ErrorState,
  IconBook,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconEdit,
  IconFilter,
  IconMore,
  IconRefresh,
  IconSearch,
  IconSettings,
  IconSpark,
  IconStats,
  LoadingState,
  SheetOrDialog,
  Switch,
  useToast,
} from '../../ui';
import { ClampedText } from './ClampedText';
import { DeckTile } from './DeckBadge';
import { useDeckActions } from './DeckActions';
import { computeAverageMsPerCard, formatEstimatedMinutesKo } from './deckListLogic';
import type { DeckMenuTarget } from './deckTree';
import './decks.css';

export interface DeckOverviewPaneProps {
  deckId: number;
  standalone?: boolean;
  onSelectDeck?: (deckId: number) => void;
  initialTreeRoot?: anki.DeckTreeNode | null;
  initialCurrentDeckId?: number | null;
}

interface FlatDeckInfo {
  deckId: number;
  fullName: string;
  shortName: string;
  newCount: number;
  learnCount: number;
  reviewCount: number;
  newUncapped: number;
  reviewUncapped: number;
  intradayLearning: number;
  interdayLearningUncapped: number;
  totalInDeck: number;
  totalIncludingChildren: number;
  filtered: boolean;
  collapsed: boolean;
  directChildren: FlatDeckInfo[];
}

type CustomStudyPreset =
  | 'newLimitDelta'
  | 'reviewLimitDelta'
  | 'forgotDays'
  | 'reviewAheadDays'
  | 'previewDays'
  | 'cram';

const CRAM_KINDS = [
  { id: 0, label: '오늘 복습할 카드' },
  { id: 1, label: '새 카드' },
  { id: 2, label: '복습 카드' },
  { id: 3, label: '전체 카드' },
] as const;

const FILTERED_ORDER_OPTIONS = [
  { value: anki.FilteredSearchOrder.OLDEST_REVIEWED_FIRST, label: '오래전에 본 카드부터' },
  { value: anki.FilteredSearchOrder.RANDOM, label: '무작위 순서' },
  { value: anki.FilteredSearchOrder.INTERVALS_ASCENDING, label: '복습 간격 짧은 순' },
  { value: anki.FilteredSearchOrder.INTERVALS_DESCENDING, label: '복습 간격 긴 순' },
  { value: anki.FilteredSearchOrder.LAPSES, label: '틀린 횟수 많은 순' },
  { value: anki.FilteredSearchOrder.ADDED, label: '추가한 순서' },
  { value: anki.FilteredSearchOrder.DUE, label: '예정일 순' },
  { value: anki.FilteredSearchOrder.REVERSE_ADDED, label: '최근 추가한 순' },
  { value: anki.FilteredSearchOrder.RELATIVE_OVERDUENESS, label: '가장 시급한 순' },
];

function nodeToFlatDeckInfo(node: anki.DeckTreeNode, parentFullName: string): FlatDeckInfo {
  const id = anki.toNumber(node.deckId);
  const fullName = parentFullName ? `${parentFullName}::${node.name}` : node.name;
  return {
    deckId: id,
    fullName,
    shortName: node.name,
    newCount: node.newCount ?? 0,
    learnCount: node.learnCount ?? 0,
    reviewCount: node.reviewCount ?? 0,
    newUncapped: node.newUncapped ?? 0,
    reviewUncapped: node.reviewUncapped ?? 0,
    intradayLearning: node.intradayLearning ?? 0,
    interdayLearningUncapped: node.interdayLearningUncapped ?? 0,
    totalInDeck: node.totalInDeck ?? 0,
    totalIncludingChildren: node.totalIncludingChildren ?? 0,
    filtered: Boolean(node.filtered),
    collapsed: Boolean(node.collapsed),
    directChildren: [],
  };
}

function findDeckInTree(
  node: anki.DeckTreeNode,
  targetId: number,
  parentFullName = ''
): FlatDeckInfo | null {
  const id = anki.toNumber(node.deckId);
  const fullName =
    node.level > 0
      ? parentFullName
        ? `${parentFullName}::${node.name}`
        : node.name
      : '';
  if (node.level > 0 && id === targetId) {
    const info = nodeToFlatDeckInfo(node, parentFullName);
    info.directChildren = ((node.children ?? []) as anki.DeckTreeNode[]).map((child) =>
      nodeToFlatDeckInfo(child, fullName)
    );
    return info;
  }
  for (const child of node.children ?? []) {
    const found = findDeckInTree(child as anki.DeckTreeNode, targetId, fullName);
    if (found) return found;
  }
  return null;
}

/** Parses a numeric text field on submit: an integer in [1, max], or null. */
function parsePositiveInt(raw: string, max = 9999): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Math.floor(Number(trimmed));
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(max, n);
}

function sanitizeDeckHtml(rawHtml: string): string {
  if (!rawHtml) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    const badTags = doc.querySelectorAll('script, iframe, object, embed, link, meta, base, form');
    badTags.forEach((el) => el.remove());

    const all = doc.body.querySelectorAll('*');
    all.forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim().toLowerCase();
        if (name.startsWith('on')) {
          el.removeAttribute(attr.name);
        } else if (
          (name === 'href' || name === 'src' || name === 'xlink:href' || name === 'action') &&
          (val.startsWith('javascript:') || val.startsWith('data:text/html'))
        ) {
          el.removeAttribute(attr.name);
        }
      }
    });
    return doc.body.innerHTML;
  } catch {
    return rawHtml.replace(/<script[\s\S]*?<\/script>/gi, '');
  }
}

function formatWaitKo(secs: number): string {
  const s = Math.max(0, Math.round(secs));
  if (s < 60) return `${s}초`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}분`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h}시간 ${remM}분` : `${h}시간`;
}

export const DeckOverviewPane: React.FC<DeckOverviewPaneProps> = ({
  deckId,
  standalone = false,
  onSelectDeck,
  initialTreeRoot,
  initialCurrentDeckId,
}) => {
  const { collectionVersion, bumpCollection, navigate } = useApp();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deckInfo, setDeckInfo] = useState<FlatDeckInfo | null>(null);
  const [deckObj, setDeckObj] = useState<anki.Deck | null>(null);
  const [congrats, setCongrats] = useState<anki.CongratsInfoResponse | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Per-deck graphs data (maturity + today review count + pace estimate)
  const [deckTodayAnswerCount, setDeckTodayAnswerCount] = useState<number | null>(null);
  const [avgMsPerCard, setAvgMsPerCard] = useState<number | null>(null);

  // Custom Study modal state
  const [customOpen, setCustomOpen] = useState(false);
  const [customLoading, setCustomLoading] = useState(false);
  const [customDefaultsData, setCustomDefaultsData] = useState<{
    extendNew: number;
    extendReview: number;
    availableNew: number;
    availableReview: number;
    tags: Array<{ name: string; include: boolean; exclude: boolean }>;
  } | null>(null);
  const [preset, setPreset] = useState<CustomStudyPreset>('newLimitDelta');
  const [newDelta, setNewDelta] = useState('10');
  const [reviewDelta, setReviewDelta] = useState('20');
  const [forgotDays, setForgotDays] = useState('1');
  const [aheadDays, setAheadDays] = useState('1');
  const [previewDays, setPreviewDays] = useState('1');
  const [cramKind, setCramKind] = useState<number>(0);
  const [cramLimit, setCramLimit] = useState('100');
  const [includeTags, setIncludeTags] = useState<string[]>([]);
  const [excludeTags, setExcludeTags] = useState<string[]>([]);

  // Filtered Deck edit modal state
  const [filterEditOpen, setFilterEditOpen] = useState(false);
  const [filterName, setFilterName] = useState('');
  const [filterSearch, setFilterSearch] = useState('');
  const [filterLimit, setFilterLimit] = useState('100');
  const [filterOrder, setFilterOrder] = useState<number>(
    anki.FilteredSearchOrder.OLDEST_REVIEWED_FIRST
  );
  const [filterReschedule, setFilterReschedule] = useState(true);

  // Deck description editor state
  const [descEditOpen, setDescEditOpen] = useState(false);
  const [descDraft, setDescDraft] = useState('');
  const [maturity, setMaturity] = useState<{
    newCount: number;
    learnCount: number;
    youngCount: number;
    matureCount: number;
    suspended: number;
    buried: number;
    total: number;
  } | null>(null);

  const [refreshTick, setRefreshTick] = useState(0);
  const lastForcedRefreshRef = React.useRef(0);
  const shownDeckIdRef = React.useRef<number | null>(null);

  // 자세히 disclosure + modal state: reset cleanly whenever switching to another deck.
  const [detailsOpen, setDetailsOpen] = useState(false);
  useEffect(() => {
    setDetailsOpen(false);
    setCustomOpen(false);
    setCustomLoading(false);
    setCustomDefaultsData(null);
    setPreset('newLimitDelta');
    setNewDelta('10');
    setReviewDelta('20');
    setForgotDays('1');
    setAheadDays('1');
    setPreviewDays('1');
    setCramKind(0);
    setCramLimit('100');
    setIncludeTags([]);
    setExcludeTags([]);
    setFilterEditOpen(false);
    setDescEditOpen(false);
  }, [deckId]);

  const openDescriptionEditor = () => {
    setDescDraft(deckObj?.normal?.description ?? '');
    setDescEditOpen(true);
  };

  // The same deck menu as a long-press on the home card, plus 설명 편집.
  const deckActions = useDeckActions({
    context: 'overview',
    onCustomStudy: () => void openCustomStudy(),
    extraItems: (deck) =>
      deck.filtered
        ? []
        : [
            {
              id: 'description',
              label: '설명 편집',
              icon: <IconBook size={18} />,
              onSelect: openDescriptionEditor,
            },
          ],
    onDeleted: () => {
      if (standalone) navigate('#/decks');
    },
  });

  useEffect(() => {
    let cancelled = false;
    const forcedRefresh = refreshTick !== lastForcedRefreshRef.current;
    lastForcedRefreshRef.current = refreshTick;

    setLoading(true);
    setError(null);
    if (shownDeckIdRef.current !== deckId) {
      // Another deck: never show the previous deck's numbers under the new title.
      shownDeckIdRef.current = deckId;
      setDeckInfo(null);
      setDeckObj(null);
      setMaturity(null);
      setCongrats(null);
      setDeckTodayAnswerCount(null);
      setAvgMsPerCard(null);
    }

    const treePromise: Promise<anki.DeckTreeNode> =
      !forcedRefresh && initialTreeRoot != null
        ? Promise.resolve(initialTreeRoot)
        : anki.deckTree();
    const curDeckIdPromise: Promise<number | null> =
      !forcedRefresh && initialCurrentDeckId !== undefined
        ? Promise.resolve(initialCurrentDeckId)
        : anki
            .getCurrentDeck()
            .then((d) => anki.toNumber(d.id))
            .catch(() => null);

    Promise.all([treePromise, anki.getDeck(deckId), curDeckIdPromise])
      .then(async ([tree, deck, curDeckId]) => {
        if (cancelled) return;
        const found = findDeckInTree(tree, deckId);
        setDeckInfo(found);
        setDeckObj(deck);

        const searchName = found?.fullName || deck?.name || '';
        if (!searchName) {
          setMaturity(null);
          setDeckTodayAnswerCount(null);
          setAvgMsPerCard(null);
        } else {
          anki
            .graphs(anki.buildSearchTerm('deck', searchName), 30)
            .then((g) => {
              if (cancelled) return;
              setDeckTodayAnswerCount(g?.today?.answerCount ?? 0);
              setAvgMsPerCard(computeAverageMsPerCard(g));
              if (!g?.cardCounts) {
                setMaturity(null);
                return;
              }
              const ex = g.cardCounts.excludingInactive;
              const inc = g.cardCounts.includingInactive;
              const cc = ex ?? inc;
              if (!cc) return;
              const n = cc.newCards ?? 0;
              const l = (cc.learn ?? 0) + (cc.relearn ?? 0);
              const y = cc.young ?? 0;
              const m = cc.mature ?? 0;
              const suspended = ex?.suspended ?? inc?.suspended ?? 0;
              const buried = ex?.buried ?? inc?.buried ?? 0;
              setMaturity({
                newCount: n,
                learnCount: l,
                youngCount: y,
                matureCount: m,
                suspended,
                buried,
                total: n + l + y + m,
              });
            })
            .catch(() => {
              if (!cancelled) {
                setMaturity(null);
                setDeckTodayAnswerCount(null);
                setAvgMsPerCard(null);
              }
            });
        }

        const dueCount = found
          ? found.newCount + found.learnCount + found.reviewCount
          : 0;
        // CRITICAL: Never call setCurrentDeck(deckId) just to inspect a completed deck overview,
        // because setCurrentDeck advances Anki's undo counter and wipes Redo history.
        // Only call congratsInfo() when this deck is already the active current deck.
        const isCurrentDeck = curDeckId !== null && curDeckId === deckId;
        if (dueCount === 0 && isCurrentDeck) {
          try {
            const cg = await anki.congratsInfo();
            if (!cancelled) setCongrats(cg);
          } catch {
            if (!cancelled) setCongrats(null);
          }
        } else {
          setCongrats(null);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '덱 정보를 불러오지 못했습니다.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [deckId, collectionVersion, refreshTick, initialTreeRoot, initialCurrentDeckId]);

  const handleSaveDescription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deckObj || deckObj.filtered) return;
    setBusyAction('desc');
    try {
      await anki.updateDeck({
        ...deckObj,
        normal: {
          ...(deckObj.normal ?? {}),
          description: descDraft,
        },
      });
      setDescEditOpen(false);
      showToast('덱 설명을 저장했습니다.', 'success');
      bumpCollection();
      setRefreshTick((v) => v + 1);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '덱 설명을 저장하지 못했습니다.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartStudy = async () => {
    setBusyAction('study');
    try {
      await anki.getStudyDeck(deckId);
      navigate(`#/study/${deckId}`);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '학습 화면을 열지 못했습니다.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnbury = async () => {
    setBusyAction('unbury');
    try {
      await anki.unburyDeck(deckId, anki.UnburyDeckMode.ALL);
      showToast('숨겨둔 카드를 다시 불러왔습니다.', 'success');
      bumpCollection();
      setRefreshTick((v) => v + 1);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '숨긴 카드를 되돌리지 못했습니다.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRebuildFiltered = async () => {
    setBusyAction('rebuild');
    try {
      await anki.rebuildFilteredDeck(deckId);
      showToast('맞춤 학습 덱을 다시 만들었습니다.', 'success');
      bumpCollection();
      setRefreshTick((v) => v + 1);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '맞춤 학습 덱을 다시 만들지 못했습니다.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const openCustomStudy = async () => {
    const requestedDeckId = deckId;
    setCustomOpen(true);
    setCustomLoading(true);
    try {
      const defaults = await anki.customStudyDefaults(requestedDeckId);
      if (shownDeckIdRef.current !== requestedDeckId) return;
      setCustomDefaultsData({
        extendNew: defaults.extendNew ?? 10,
        extendReview: defaults.extendReview ?? 20,
        availableNew: defaults.availableNew ?? 0,
        availableReview: defaults.availableReview ?? 0,
        tags: (defaults.tags ?? []).map((t) => ({
          name: t.name ?? '',
          include: Boolean(t.include),
          exclude: Boolean(t.exclude),
        })),
      });
      setNewDelta(String(Math.max(1, defaults.extendNew || 10)));
      setReviewDelta(String(Math.max(1, defaults.extendReview || 20)));
      setIncludeTags(
        (defaults.tags ?? []).filter((t) => t.include && t.name).map((t) => t.name!)
      );
      setExcludeTags(
        (defaults.tags ?? []).filter((t) => t.exclude && t.name).map((t) => t.name!)
      );
    } catch (err) {
      if (shownDeckIdRef.current !== requestedDeckId) return;
      showToast(
        err instanceof Error ? err.message : '맞춤 학습 기본값을 불러오지 못했습니다.',
        'error'
      );
    } finally {
      if (shownDeckIdRef.current === requestedDeckId) {
        setCustomLoading(false);
      }
    }
  };

  const submitCustomStudy = async () => {
    const rawValue =
      preset === 'newLimitDelta'
        ? newDelta
        : preset === 'reviewLimitDelta'
          ? reviewDelta
          : preset === 'forgotDays'
            ? forgotDays
            : preset === 'reviewAheadDays'
              ? aheadDays
              : preset === 'previewDays'
                ? previewDays
                : cramLimit;
    const val = parsePositiveInt(rawValue);
    if (val === null) {
      showToast('1 이상의 숫자를 입력해 주세요.', 'error');
      return;
    }
    setBusyAction('custom');
    try {
      let req: Parameters<typeof anki.customStudy>[0];
      switch (preset) {
        case 'newLimitDelta':
          req = { deckId, newLimitDelta: val };
          break;
        case 'reviewLimitDelta':
          req = { deckId, reviewLimitDelta: val };
          break;
        case 'forgotDays':
          req = { deckId, forgotDays: val };
          break;
        case 'reviewAheadDays':
          req = { deckId, reviewAheadDays: val };
          break;
        case 'previewDays':
          req = { deckId, previewDays: val };
          break;
        case 'cram':
          req = {
            deckId,
            cram: {
              kind: cramKind,
              cardLimit: val,
              tagsToInclude: includeTags,
              tagsToExclude: excludeTags,
            },
          };
          break;
      }

      await anki.customStudy(req);
      setCustomOpen(false);
      bumpCollection();

      if (preset === 'newLimitDelta' || preset === 'reviewLimitDelta') {
        await anki.setCurrentDeck(deckId);
        showToast('오늘 학습 한도를 늘렸습니다.', 'success');
        navigate(`#/study/${deckId}`);
      } else {
        // The backend selects the session deck it just built as the current deck.
        const filteredId = await anki.customStudySessionDeckId();
        showToast('맞춤 학습 세션을 준비했습니다.', 'success');
        if (filteredId && filteredId !== deckId) {
          await anki.setCurrentDeck(filteredId);
          navigate(`#/study/${filteredId}`);
        } else {
          setRefreshTick((v) => v + 1);
        }
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '맞춤 학습을 시작하지 못했습니다.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const openFilterConditionEditor = async () => {
    try {
      const f = await anki.getOrCreateFilteredDeck(deckId);
      const firstTerm = f.config?.searchTerms?.[0];
      setFilterName(f.name ?? deckInfo?.fullName ?? '맞춤 학습 덱');
      setFilterSearch(firstTerm?.search ?? '');
      setFilterLimit(String(firstTerm?.limit ?? 100));
      setFilterOrder(
        firstTerm?.order ?? anki.FilteredSearchOrder.OLDEST_REVIEWED_FIRST
      );
      setFilterReschedule(f.config?.reschedule ?? true);
      setFilterEditOpen(true);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '맞춤 학습 조건을 불러오지 못했습니다.',
        'error'
      );
    }
  };

  const saveFilterCondition = async () => {
    const trimmedName = filterName.trim();
    if (!trimmedName) {
      showToast('덱 이름을 입력해 주세요.', 'error');
      return;
    }
    const limit = parsePositiveInt(filterLimit);
    if (limit === null) {
      showToast('최대 카드 수는 1 이상의 숫자로 입력해 주세요.', 'error');
      return;
    }
    setBusyAction('filterSave');
    try {
      const existing = await anki.getOrCreateFilteredDeck(deckId);
      // Preserve secondary search terms (e.g. searchTerms[1]) when editing the primary filter.
      const extraTerms = (existing.config?.searchTerms ?? []).slice(1);
      await anki.addOrUpdateFilteredDeck({
        id: deckId,
        name: trimmedName,
        allowEmpty: existing.allowEmpty ?? true,
        config: {
          ...(existing.config ?? {}),
          reschedule: filterReschedule,
          searchTerms: [
            {
              search: filterSearch.trim(),
              limit,
              order: filterOrder,
            },
            ...extraTerms,
          ],
        },
      });
      setFilterEditOpen(false);
      showToast('맞춤 학습 조건을 저장했습니다.', 'success');
      bumpCollection();
      setRefreshTick((v) => v + 1);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '조건을 저장하지 못했습니다.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const rawDescription = deckObj?.normal?.description ?? '';
  const sanitizedDescription = useMemo(
    () => sanitizeDeckHtml(rawDescription),
    [rawDescription]
  );

  const rootClass = `amgi-overview ${standalone ? 'amgi-overview-standalone' : ''}`.trim();

  if (loading && !deckInfo) {
    return (
      <div className={rootClass}>
        <LoadingState label="덱 정보를 불러오는 중…" />
      </div>
    );
  }

  if (error && !deckInfo) {
    return (
      <div className={rootClass}>
        <ErrorState
          title="덱 정보를 불러오지 못했습니다"
          message={error}
          onRetry={() => setRefreshTick((v) => v + 1)}
        />
      </div>
    );
  }

  const displayName = deckInfo?.fullName || deckObj?.name || `덱 #${deckId}`;
  const nameParts = displayName.split('::');
  const shortTitle = nameParts[nameParts.length - 1] || displayName;
  const parentBreadcrumb =
    nameParts.length > 1 ? nameParts.slice(0, -1).join(' › ') : null;
  const isFiltered = Boolean(deckInfo?.filtered || deckObj?.filtered);
  const newCount = deckInfo?.newCount ?? 0;
  const learnCount = deckInfo?.learnCount ?? 0;
  const reviewCount = deckInfo?.reviewCount ?? 0;
  const totalDue = newCount + learnCount + reviewCount;
  const totalCards = deckInfo?.totalIncludingChildren ?? 0;
  const directChildren = deckInfo?.directChildren ?? [];
  const filteredSearchTerm = deckObj?.filtered?.searchTerms?.[0]?.search ?? '';
  const deckSearchQuery = anki.buildSearchTerm('deck', displayName);

  // Per-deck today progress from Deck.common (guarded against stale yesterday lastDayStudied
  // via per-deck graphs.today.answerCount once loaded).
  const commonStudiedSum =
    (deckObj?.common?.newStudied ?? 0) +
    (deckObj?.common?.reviewStudied ?? 0) +
    (deckObj?.common?.learningStudied ?? 0);
  const studiedTodayInDeck =
    deckTodayAnswerCount === null || deckTodayAnswerCount === 0
      ? 0
      : directChildren.length > 0
        ? Math.max(commonStudiedSum, deckTodayAnswerCount)
        : commonStudiedSum > 0
          ? commonStudiedSum
          : deckTodayAnswerCount;

  const estTimeText = totalDue > 0 ? formatEstimatedMinutesKo(totalDue, avgMsPerCard) : null;

  // Accurate empty vs daily-limit detection using both DeckTreeNode uncapped counts and congratsInfo.
  const isEmptyDeck = !isFiltered && totalCards === 0;
  const newRemainingCount = deckInfo?.newUncapped ?? 0;
  const reviewRemainingCount = deckInfo?.reviewUncapped ?? 0;
  const hasRemainingNew = newRemainingCount > 0 || Boolean(congrats?.newRemaining);
  const hasRemainingReview = reviewRemainingCount > 0 || Boolean(congrats?.reviewRemaining);
  const dailyLimitReached = !isFiltered && !isEmptyDeck && (hasRemainingNew || hasRemainingReview);
  const learnRemaining =
    congrats?.learnRemaining ??
    ((deckInfo?.intradayLearning ?? 0) + (deckInfo?.interdayLearningUncapped ?? 0));

  const dailyLimitParts: string[] = [];
  if (newRemainingCount > 0) {
    dailyLimitParts.push(`남은 새 카드 ${newRemainingCount.toLocaleString()}`);
  } else if (hasRemainingNew) {
    dailyLimitParts.push('남은 새 카드 있음');
  }
  if (reviewRemainingCount > 0) {
    dailyLimitParts.push(`복습 ${reviewRemainingCount.toLocaleString()}`);
  } else if (hasRemainingReview) {
    dailyLimitParts.push('남은 복습 있음');
  }

  const menuTarget: DeckMenuTarget | null = deckInfo
    ? {
        deckId,
        shortName: deckInfo.shortName,
        fullName: deckInfo.fullName,
        collapsed: deckInfo.collapsed,
        totalIncludingChildren: deckInfo.totalIncludingChildren,
        filtered: isFiltered,
      }
    : null;

  const statTiles = [
    { key: 'new', label: '새 카드', value: newCount },
    { key: 'learn', label: '학습 중', value: learnCount },
    { key: 'review', label: '복습', value: reviewCount },
  ];

  const maturitySegments = maturity
    ? [
        { key: 'new', label: '새 카드', value: maturity.newCount },
        { key: 'learn', label: '학습 중', value: maturity.learnCount },
        { key: 'young', label: '익히는 중', value: maturity.youngCount },
        { key: 'mature', label: '장기 기억', value: maturity.matureCount },
      ]
    : [];

  const inactiveCount = maturity ? maturity.suspended + maturity.buried : 0;

  // Secondary actions row: never duplicate the primary CTA shown inside the congrats box!
  const secondaryActions: Array<{
    id: string;
    label: string;
    ariaLabel?: string;
    icon: React.ReactNode;
    disabled?: boolean;
    onClick: () => void;
  }> = [];

  if (isFiltered) {
    if (totalDue > 0) {
      secondaryActions.push({
        id: 'rebuild',
        label: '다시 만들기',
        icon: <IconRefresh size={16} />,
        disabled: busyAction === 'rebuild',
        onClick: () => void handleRebuildFiltered(),
      });
    }
    secondaryActions.push({
      id: 'edit-filter',
      label: '조건 수정',
      icon: <IconFilter size={16} />,
      onClick: () => void openFilterConditionEditor(),
    });
  } else if (isEmptyDeck) {
    // Congrats box already owns primary "노트 추가" CTA; omit pointless "맞춤 학습".
  } else {
    if (totalDue > 0) {
      secondaryActions.push({
        id: 'custom',
        label: '맞춤 학습',
        icon: <IconSpark size={16} />,
        onClick: () => void openCustomStudy(),
      });
    }
    secondaryActions.push({
      id: 'add-note',
      label: '노트 추가',
      icon: <IconEdit size={16} />,
      onClick: () => navigate(`#/note/new?deck=${deckId}`),
    });
  }

  secondaryActions.push(
    {
      id: 'browse',
      label: '찾아보기',
      icon: <IconSearch size={16} />,
      onClick: () => navigate(`#/browse?q=${encodeURIComponent(deckSearchQuery)}`),
    },
    {
      id: 'stats',
      label: '통계',
      ariaLabel: '이 덱 통계 보기',
      icon: <IconStats size={16} />,
      onClick: () => navigate(`#/stats?deck=${deckId}`),
    }
  );

  const actionsGridClass = `amgi-overview-actions amgi-overview-actions--${secondaryActions.length}`;

  return (
    <div className={rootClass}>
      <header className="amgi-overview-head">
        <DeckTile name={displayName} filtered={isFiltered} large />
        <div className="amgi-overview-title-block">
          {parentBreadcrumb && (
            <div className="amgi-overview-breadcrumb">{parentBreadcrumb}</div>
          )}
          <h2 className={`amgi-overview-name ${isFiltered ? 'is-filtered' : ''}`}>{shortTitle}</h2>
          {isFiltered && (
            <div className="amgi-overview-meta">
              <span className="amgi-chip amgi-overview-filtered-chip">맞춤</span>
            </div>
          )}
        </div>
        <div className="amgi-overview-head-actions">
          {isFiltered ? (
            <button
              type="button"
              className="amgi-btn amgi-btn-icon amgi-overview-settings-btn"
              aria-label="맞춤 학습 조건 수정"
              title="조건 수정"
              onClick={() => void openFilterConditionEditor()}
            >
              <IconSettings size={24} />
            </button>
          ) : (
            <button
              type="button"
              className="amgi-btn amgi-btn-icon amgi-overview-settings-btn"
              aria-label="덱 설정"
              title="덱 설정"
              onClick={() => navigate(`#/deck-options/${deckId}`)}
            >
              <IconSettings size={24} />
            </button>
          )}
          {menuTarget && (
            <button
              type="button"
              className="amgi-btn amgi-btn-icon amgi-overview-more-btn"
              aria-label="덱 메뉴"
              title="덱 메뉴"
              aria-haspopup="menu"
              onClick={() => deckActions.openMenu(menuTarget)}
            >
              <IconMore size={24} />
            </button>
          )}
        </div>
      </header>

      {isFiltered && filteredSearchTerm && (
        <ClampedText key={`f-${deckId}`} className="amgi-overview-desc">
          <strong>검색 조건</strong> <code>{filteredSearchTerm}</code>
        </ClampedText>
      )}

      {!isFiltered && sanitizedDescription && (
        <ClampedText
          key={`d-${deckId}`}
          className="amgi-overview-desc amgi-prose"
          html={sanitizedDescription}
        />
      )}

      <div className="amgi-overview-tiles">
        {statTiles.map((t) => (
          <div
            key={t.key}
            className={`amgi-card amgi-card-flat amgi-stat-tile amgi-stat-tile--${t.key} ${
              t.value === 0 ? 'is-zero' : ''
            }`}
          >
            <span className="amgi-stat-tile-label">{t.label}</span>
            <span className="amgi-stat-tile-value tabular">{t.value.toLocaleString()}</span>
          </div>
        ))}
      </div>

      {(studiedTodayInDeck > 0 || estTimeText) && (
        <div className="amgi-overview-progress-meta tabular">
          {studiedTodayInDeck > 0 && (
            <span className="amgi-overview-progress-item">
              <IconCheck size={15} strokeWidth={2.8} />
              <span>오늘 {studiedTodayInDeck.toLocaleString()}장 학습</span>
            </span>
          )}
          {estTimeText && (
            <span className="amgi-overview-progress-item">
              <IconClock size={15} />
              <span>예상 {estTimeText}</span>
            </span>
          )}
        </div>
      )}

      {totalDue > 0 ? (
        <button
          type="button"
          className="amgi-btn amgi-btn-primary amgi-btn-lg amgi-btn-block amgi-overview-cta"
          disabled={busyAction === 'study'}
          onClick={() => void handleStartStudy()}
        >
          {busyAction === 'study' ? '준비 중…' : `학습 시작 · ${totalDue.toLocaleString()}장`}
        </button>
      ) : isEmptyDeck ? (
        <div className="amgi-congrats-box amgi-congrats-box--empty">
          <div className="amgi-congrats-head">
            <div className="amgi-congrats-title">아직 카드가 없어요</div>
          </div>
          <p className="amgi-congrats-sub">
            이 덱에 노트를 추가해서 학습을 시작해 보세요.
          </p>
          <button
            type="button"
            className="amgi-btn amgi-btn-primary amgi-btn-block"
            onClick={() => navigate(`#/note/new?deck=${deckId}`)}
          >
            <IconEdit size={20} />
            <span>노트 추가</span>
          </button>
        </div>
      ) : (
        <div className="amgi-congrats-box">
          <div className="amgi-congrats-head">
            <span className="amgi-congrats-check" aria-hidden="true">
              <IconCheck size={20} strokeWidth={3} />
            </span>
            <div className="amgi-congrats-title">
              {isFiltered
                ? '맞춤 학습 덱이 비어 있습니다'
                : dailyLimitReached
                  ? '오늘 할당량 완료!'
                  : '오늘 이 덱의 학습을 모두 마쳤습니다'}
            </div>
          </div>
          {dailyLimitReached && dailyLimitParts.length > 0 && (
            <p className="amgi-congrats-sub tabular">({dailyLimitParts.join(' · ')})</p>
          )}
          {congrats && congrats.secsUntilNextLearn > 0 && (
            <p className="amgi-congrats-sub">
              다음 학습 카드
              {learnRemaining > 0 ? `(${learnRemaining.toLocaleString()}장)` : ''}가{' '}
              {formatWaitKo(congrats.secsUntilNextLearn)} 뒤에 열립니다.
            </p>
          )}
          {(congrats?.haveSchedBuried ||
            congrats?.haveUserBuried ||
            (maturity !== null && maturity.buried > 0)) && (
            <div className="amgi-congrats-row">
              <span className="amgi-congrats-sub">오늘 미뤄둔 카드가 있습니다.</span>
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-btn-sm"
                disabled={busyAction === 'unbury'}
                onClick={() => void handleUnbury()}
              >
                미룬 카드 다시 보기
              </button>
            </div>
          )}
          <button
            type="button"
            className="amgi-btn amgi-btn-primary amgi-btn-block"
            disabled={isFiltered && busyAction === 'rebuild'}
            onClick={() => (isFiltered ? void handleRebuildFiltered() : void openCustomStudy())}
          >
            {isFiltered ? <IconRefresh size={20} /> : <IconSpark size={20} />}
            <span>
              {isFiltered
                ? '다시 만들기'
                : dailyLimitReached
                  ? '맞춤 학습으로 더 하기'
                  : '맞춤 학습'}
            </span>
          </button>
        </div>
      )}

      {/* Secondary actions row (never duplicates the primary congrats action) */}
      <div className={actionsGridClass}>
        {secondaryActions.map((act) => (
          <button
            key={act.id}
            type="button"
            className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-overview-action-btn"
            aria-label={act.ariaLabel}
            disabled={act.disabled}
            onClick={act.onClick}
          >
            {act.icon}
            <span>{act.label}</span>
          </button>
        ))}
      </div>

      {/* Immediate child subdecks list */}
      {directChildren.length > 0 && (
        <section className="amgi-overview-subdecks" aria-label="하위 덱">
          <h3 className="amgi-section-label">
            <span>하위 덱</span>
            <span className="tabular">{directChildren.length.toLocaleString()}개</span>
          </h3>
          <div className="amgi-card amgi-card-list">
            {directChildren.map((child) => {
              const childDue = child.newCount + child.learnCount + child.reviewCount;
              return (
                <button
                  key={child.deckId}
                  type="button"
                  className="amgi-row amgi-overview-subdeck-row"
                  onClick={() => {
                    if (onSelectDeck) onSelectDeck(child.deckId);
                    else navigate(`#/deck/${child.deckId}`);
                  }}
                >
                  <DeckTile name={child.fullName} filtered={child.filtered} small />
                  <span className="amgi-row-text">
                    <span className="amgi-row-title">{child.shortName}</span>
                  </span>
                  <span
                    className={`amgi-deck-row-due tabular ${childDue === 0 ? 'is-zero' : ''}`}
                    aria-label={childDue > 0 ? `오늘 ${childDue}장` : '오늘 학습할 카드 없음'}
                  >
                    {childDue > 0 ? childDue.toLocaleString() : <IconCheck size={16} strokeWidth={3} />}
                  </span>
                  <IconChevronRight size={18} className="amgi-overview-subdeck-arrow" />
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* 자세히: total and maturity breakdown, closed by default (not persisted). */}
      <section className="amgi-overview-details">
        <button
          type="button"
          className={`amgi-btn amgi-btn-ghost amgi-overview-details-toggle ${detailsOpen ? 'is-open' : ''}`}
          aria-expanded={detailsOpen}
          aria-controls={`amgi-overview-details-${deckId}`}
          onClick={() => setDetailsOpen((v) => !v)}
        >
          <span>자세히</span>
          <IconChevronDown size={20} />
        </button>
        {detailsOpen && (
          <div
            id={`amgi-overview-details-${deckId}`}
            className="amgi-card amgi-card-flat amgi-overview-details-body"
          >
            {deckInfo && (
              <div className="amgi-overview-details-row tabular">
                <span>전체 카드</span>
                <strong>{deckInfo.totalIncludingChildren.toLocaleString()}장</strong>
              </div>
            )}
            {maturity && maturity.total > 0 ? (
              <div className="amgi-overview-maturity" aria-label="덱 숙련도 분포">
                <div className="amgi-overview-maturity-title">
                  숙련도 (활성 {maturity.total.toLocaleString()}장 기준)
                </div>
                <div className="amgi-overview-maturity-bar" aria-hidden="true">
                  {maturitySegments
                    .filter((seg) => seg.value > 0)
                    .map((seg) => (
                      <div
                        key={seg.key}
                        className={`amgi-overview-m-seg is-${seg.key}`}
                        style={{ flexGrow: seg.value }}
                      />
                    ))}
                </div>
                <div className="amgi-overview-maturity-legend tabular">
                  {maturitySegments.map((seg) => {
                    const pct = Math.round((seg.value / maturity.total) * 100);
                    return (
                      <span key={seg.key} className="amgi-overview-maturity-item">
                        <span className={`amgi-overview-m-dot is-${seg.key}`} aria-hidden="true" />
                        <span className="amgi-overview-maturity-label">{seg.label}</span>
                        <span className="amgi-overview-maturity-value">
                          {seg.value.toLocaleString()}장 ({pct}%)
                        </span>
                      </span>
                    );
                  })}
                </div>
              </div>
            ) : null}
            {inactiveCount > 0 && maturity && (
              <p className="amgi-overview-inactive-note tabular">
                숙련도 비율에서 제외된 카드 {inactiveCount.toLocaleString()}장 (일시 중단{' '}
                {maturity.suspended.toLocaleString()} · 오늘 미룸 {maturity.buried.toLocaleString()})
              </p>
            )}
          </div>
        )}
      </section>

      {deckActions.element}

      {/* Deck Description Editor Modal */}
      <SheetOrDialog
        open={descEditOpen}
        dismissible={busyAction !== 'desc'}
        onClose={() => {
          if (busyAction !== 'desc') setDescEditOpen(false);
        }}
        title="덱 설명 편집"
        subtitle={displayName}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busyAction === 'desc'}
              onClick={() => setDescEditOpen(false)}
            >
              취소
            </button>
            <button
              type="submit"
              form="amgi-deck-desc-form"
              className="amgi-btn amgi-btn-primary"
              disabled={busyAction === 'desc'}
            >
              {busyAction === 'desc' ? '저장 중...' : '저장'}
            </button>
          </>
        }
      >
        <form
          id="amgi-deck-desc-form"
          className="amgi-modal-form"
          onSubmit={(e) => void handleSaveDescription(e)}
        >
          <div className="amgi-field-group">
            <label className="amgi-field-label" htmlFor="deck-desc-textarea">
              덱 메모 / 설명
            </label>
            <textarea
              id="deck-desc-textarea"
              className="amgi-textarea"
              rows={5}
              value={descDraft}
              onChange={(e) => setDescDraft(e.target.value)}
              placeholder="학습 목표, 출처, 암기 팁 등을 자유롭게 적어두세요..."
            />
          </div>
        </form>
      </SheetOrDialog>

      {/* Custom Study Sheet */}
      <SheetOrDialog
        open={customOpen}
        dismissible={busyAction !== 'custom'}
        onClose={() => {
          if (busyAction !== 'custom') setCustomOpen(false);
        }}
        title="맞춤 학습"
        subtitle={displayName}
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busyAction === 'custom'}
              onClick={() => setCustomOpen(false)}
            >
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-primary"
              disabled={busyAction === 'custom' || customLoading}
              onClick={() => void submitCustomStudy()}
            >
              {busyAction === 'custom' ? '준비 중...' : '맞춤 학습 시작'}
            </button>
          </>
        }
      >
        {customLoading ? (
          <p className="amgi-congrats-sub">선택지를 불러오는 중입니다...</p>
        ) : (
          <div className="amgi-modal-form">
            <button
              type="button"
              className={`amgi-radio-card ${preset === 'newLimitDelta' ? 'active' : ''}`}
              onClick={() => setPreset('newLimitDelta')}
            >
              <span className="amgi-radio-card-title">오늘 새 카드 더 공부하기</span>
              <span className="amgi-radio-card-desc">
                더 공부 가능: {customDefaultsData?.availableNew ?? 0}장
              </span>
            </button>
            {preset === 'newLimitDelta' && (
              <div className="amgi-field-group">
                <label className="amgi-field-label" htmlFor="cs-new-delta">
                  추가할 새 카드 수
                </label>
                <input
                  id="cs-new-delta"
                  type="number"
                  min={1}
                  max={9999}
                  className="amgi-input tabular"
                  value={newDelta}
                  onChange={(e) => setNewDelta(e.target.value)}
                />
              </div>
            )}

            <button
              type="button"
              className={`amgi-radio-card ${preset === 'reviewLimitDelta' ? 'active' : ''}`}
              onClick={() => setPreset('reviewLimitDelta')}
            >
              <span className="amgi-radio-card-title">오늘 복습 카드 더 공부하기</span>
              <span className="amgi-radio-card-desc">
                더 공부 가능: {customDefaultsData?.availableReview ?? 0}장
              </span>
            </button>
            {preset === 'reviewLimitDelta' && (
              <div className="amgi-field-group">
                <label className="amgi-field-label" htmlFor="cs-rev-delta">
                  추가할 복습 카드 수
                </label>
                <input
                  id="cs-rev-delta"
                  type="number"
                  min={1}
                  max={9999}
                  className="amgi-input tabular"
                  value={reviewDelta}
                  onChange={(e) => setReviewDelta(e.target.value)}
                />
              </div>
            )}

            <button
              type="button"
              className={`amgi-radio-card ${preset === 'forgotDays' ? 'active' : ''}`}
              onClick={() => setPreset('forgotDays')}
            >
              <span className="amgi-radio-card-title">최근 틀린 카드 다시 보기</span>
              <span className="amgi-radio-card-desc">
                최근 틀린 카드만 따로 모아 복습합니다
              </span>
            </button>
            {preset === 'forgotDays' && (
              <div className="amgi-field-group">
                <label className="amgi-field-label" htmlFor="cs-forgot-days">
                  며칠 이내 틀린 카드
                </label>
                <input
                  id="cs-forgot-days"
                  type="number"
                  min={1}
                  max={365}
                  className="amgi-input tabular"
                  value={forgotDays}
                  onChange={(e) => setForgotDays(e.target.value)}
                />
              </div>
            )}

            <button
              type="button"
              className={`amgi-radio-card ${preset === 'reviewAheadDays' ? 'active' : ''}`}
              onClick={() => setPreset('reviewAheadDays')}
            >
              <span className="amgi-radio-card-title">미리 복습하기</span>
              <span className="amgi-radio-card-desc">
                며칠 뒤 복습할 카드를 앞당겨 봅니다
              </span>
            </button>
            {preset === 'reviewAheadDays' && (
              <div className="amgi-field-group">
                <label className="amgi-field-label" htmlFor="cs-ahead-days">
                  앞당길 일수
                </label>
                <input
                  id="cs-ahead-days"
                  type="number"
                  min={1}
                  max={365}
                  className="amgi-input tabular"
                  value={aheadDays}
                  onChange={(e) => setAheadDays(e.target.value)}
                />
              </div>
            )}

            <button
              type="button"
              className={`amgi-radio-card ${preset === 'previewDays' ? 'active' : ''}`}
              onClick={() => setPreset('previewDays')}
            >
              <span className="amgi-radio-card-title">최근 새 카드 미리 보기</span>
              <span className="amgi-radio-card-desc">
                복습 일정을 바꾸지 않고 새 카드를 훑어봅니다
              </span>
            </button>
            {preset === 'previewDays' && (
              <div className="amgi-field-group">
                <label className="amgi-field-label" htmlFor="cs-preview-days">
                  최근 추가 일수
                </label>
                <input
                  id="cs-preview-days"
                  type="number"
                  min={1}
                  max={365}
                  className="amgi-input tabular"
                  value={previewDays}
                  onChange={(e) => setPreviewDays(e.target.value)}
                />
              </div>
            )}

            <button
              type="button"
              className={`amgi-radio-card ${preset === 'cram' ? 'active' : ''}`}
              onClick={() => setPreset('cram')}
            >
              <span className="amgi-radio-card-title">태그별로 집중 학습하기</span>
              <span className="amgi-radio-card-desc">
                원하는 태그나 카드 상태만 골라 학습합니다
              </span>
            </button>
            {preset === 'cram' && (
              <div className="amgi-modal-form">
                <div className="amgi-field-group">
                  <span className="amgi-field-label">카드 범위</span>
                  <div className="amgi-tag-chips">
                    {CRAM_KINDS.map((k) => (
                      <button
                        key={k.id}
                        type="button"
                        className="amgi-chip"
                        aria-pressed={cramKind === k.id}
                        onClick={() => setCramKind(k.id)}
                      >
                        {k.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="amgi-field-group">
                  <label className="amgi-field-label" htmlFor="cs-cram-limit">
                    최대 카드 수
                  </label>
                  <input
                    id="cs-cram-limit"
                    type="number"
                    min={1}
                    max={9999}
                    className="amgi-input tabular"
                    value={cramLimit}
                    onChange={(e) => setCramLimit(e.target.value)}
                  />
                </div>
                {customDefaultsData && customDefaultsData.tags.length > 0 && (
                  <>
                    <div className="amgi-field-group">
                      <div className="amgi-tag-header-row">
                        <span className="amgi-field-label">포함할 태그 선택</span>
                        {includeTags.length > 0 && (
                          <button
                            type="button"
                            className="amgi-chip"
                            onClick={() => setIncludeTags([])}
                          >
                            초기화 ({includeTags.length})
                          </button>
                        )}
                      </div>
                      <div className="amgi-tag-chips">
                        {customDefaultsData.tags.map((t) => {
                          const included = includeTags.includes(t.name);
                          return (
                            <button
                              key={`inc-${t.name}`}
                              type="button"
                              className="amgi-chip"
                              aria-pressed={included}
                              onClick={() => {
                                setIncludeTags((prev) =>
                                  prev.includes(t.name)
                                    ? prev.filter((x) => x !== t.name)
                                    : [...prev, t.name]
                                );
                                setExcludeTags((prev) => prev.filter((x) => x !== t.name));
                              }}
                            >
                              {t.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="amgi-field-group">
                      <div className="amgi-tag-header-row">
                        <span className="amgi-field-label">제외할 태그 선택</span>
                        {excludeTags.length > 0 && (
                          <button
                            type="button"
                            className="amgi-chip"
                            onClick={() => setExcludeTags([])}
                          >
                            초기화 ({excludeTags.length})
                          </button>
                        )}
                      </div>
                      <div className="amgi-tag-chips">
                        {customDefaultsData.tags.map((t) => {
                          const excluded = excludeTags.includes(t.name);
                          return (
                            <button
                              key={`exc-${t.name}`}
                              type="button"
                              className="amgi-chip"
                              aria-pressed={excluded}
                              onClick={() => {
                                setExcludeTags((prev) =>
                                  prev.includes(t.name)
                                    ? prev.filter((x) => x !== t.name)
                                    : [...prev, t.name]
                                );
                                setIncludeTags((prev) => prev.filter((x) => x !== t.name));
                              }}
                            >
                              {excluded ? `− ${t.name}` : t.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </SheetOrDialog>

      {/* Filtered Deck Condition Edit Modal */}
      <SheetOrDialog
        open={filterEditOpen}
        dismissible={busyAction !== 'filterSave'}
        onClose={() => {
          if (busyAction !== 'filterSave') setFilterEditOpen(false);
        }}
        title="맞춤 학습 조건 수정"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              disabled={busyAction === 'filterSave'}
              onClick={() => setFilterEditOpen(false)}
            >
              취소
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-primary"
              disabled={busyAction === 'filterSave'}
              onClick={() => void saveFilterCondition()}
            >
              {busyAction === 'filterSave' ? '저장 중...' : '저장하고 다시 만들기'}
            </button>
          </>
        }
      >
        <div className="amgi-modal-form">
          <div className="amgi-field-group">
            <label className="amgi-field-label" htmlFor="fd-name">
              덱 이름
            </label>
            <input
              id="fd-name"
              type="text"
              className="amgi-input"
              value={filterName}
              onChange={(e) => setFilterName(e.target.value)}
            />
          </div>
          <div className="amgi-field-group">
            <label className="amgi-field-label" htmlFor="fd-search">
              검색 조건
            </label>
            <input
              id="fd-search"
              type="text"
              className="amgi-input"
              value={filterSearch}
              onChange={(e) => setFilterSearch(e.target.value)}
              placeholder='예: deck:"일본어" is:due'
            />
          </div>
          <div className="amgi-field-group">
            <label className="amgi-field-label" htmlFor="fd-limit">
              최대 카드 수
            </label>
            <input
              id="fd-limit"
              type="number"
              min={1}
              max={9999}
              className="amgi-input tabular"
              value={filterLimit}
              onChange={(e) => setFilterLimit(e.target.value)}
            />
          </div>
          <div className="amgi-field-group">
            <label className="amgi-field-label" htmlFor="fd-order">
              카드 순서
            </label>
            <select
              id="fd-order"
              className="amgi-select"
              value={filterOrder}
              onChange={(e) => setFilterOrder(Number(e.target.value))}
            >
              {FILTERED_ORDER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="amgi-switch-row">
            <div>
              <div className="amgi-field-label">답변 후 카드 일정 변경</div>
              <div className="amgi-field-hint">
                끄면 미리보기 모드로 일정이 바뀌지 않습니다
              </div>
            </div>
            <Switch
              checked={filterReschedule}
              onChange={setFilterReschedule}
              aria-label="답변 후 카드 일정 변경"
            />
          </div>
        </div>
      </SheetOrDialog>
    </div>
  );
};

export default DeckOverviewPane;
