import React, { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import * as anki from '../../anki';
import { useApp } from '../../context/AppContext';
import { useMaterial } from '../../jlpt/availability';
import { useStudyGame } from '../../gameGate';
import { flattenDeckTree } from '../decks/deckTree';
import {
  IconBook,
  IconCheck,
  IconClock,
  IconDownload,
  IconDeck,
  IconEdit,
  IconKeyboard,
  IconMoon,
  IconPlay,
  IconSearch,
  IconSettings,
  IconSpark,
  IconStats,
  IconSun,
  IconSync,
  IconTag,
  IconUndo,
  IconUpload,
  SheetOrDialog,
} from '../../ui';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onOpenTags: () => void;
  onRunSync: () => void;
}

const MAX_DECKS_WITHOUT_QUERY = 8;

type PaletteGroup = '빠른 실행' | '덱 바로가기' | '설정 바로가기';

interface PaletteDeck {
  id: number;
  name: string;
  dueCount: number | null;
}

interface PaletteEntry {
  id: string;
  label: string;
  hint?: string;
  keywords?: string;
  group: PaletteGroup;
  icon: React.ReactNode;
  run: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  onOpenTags,
  onRunSync,
}) => {
  const { navigate, prefTheme, setPref, info, collectionVersion } = useApp();
  const hasJlpt = useMaterial(collectionVersion, open);
  const canMove = info?.offlineTransfer === true;
  const canRemind = info?.studyReminders === true;
  const game = useStudyGame();
  const [query, setQuery] = useState('');
  const [decks, setDecks] = useState<PaletteDeck[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setQuery('');
    setActiveIdx(0);
    anki
      .deckTree()
      .then((tree) => {
        if (cancelled) return;
        const rows = flattenDeckTree(tree, 0, '', [], true);
        setDecks(
          rows.map((r) => ({
            id: r.deckId,
            name: r.fullName || r.shortName || '덱',
            dueCount: r.newCount + r.learnCount + r.reviewCount,
          }))
        );
      })
      .catch(() =>
        anki
          .getDeckNames(false, true)
          .then((list) => {
            if (cancelled) return;
            setDecks(
              list.map((d) => ({
                id: anki.toNumber(d.id),
                name: d.name ?? '덱',
                dueCount: null,
              }))
            );
          })
          .catch(() => {
            if (!cancelled) setDecks([]);
          })
      );
    return () => {
      cancelled = true;
    };
  }, [open]);

  const items = useMemo<PaletteEntry[]>(() => {
    const themeAction: PaletteEntry =
      prefTheme === 'eink' || prefTheme === 'auto'
        ? {
            id: 'act-theme',
            label:
              prefTheme === 'eink'
                ? '테마 설정 (현재: 흑백)'
                : '테마 설정 (현재: 자동)',
            hint: '화면 설정',
            keywords: '화면 테마 다크 라이트 전자잉크 모드 변경',
            group: '빠른 실행',
            icon: <IconSettings size={18} />,
            run: () => navigate('#/settings/display'),
          }
        : {
            id: 'act-theme',
            label: prefTheme === 'dark' ? '밝은 화면으로 전환' : '어두운 화면으로 전환',
            hint: prefTheme === 'dark' ? '라이트 테마' : '다크 테마',
            keywords: '화면 테마 다크 라이트 모드 변경',
            group: '빠른 실행',
            icon: prefTheme === 'dark' ? <IconSun size={18} /> : <IconMoon size={18} />,
            run: () => {
              void setPref('theme', prefTheme === 'dark' ? 'light' : 'dark');
            },
          };

    const actions: PaletteEntry[] = [
      ...(hasJlpt
        ? [
            {
              id: 'act-jlpt',
              label: '오늘의 JLPT',
              hint: '오늘 학습',
              keywords: 'jlpt 일본어 능력시험 n1 n2 n3 한자 단어 문법 계획',
              group: '빠른 실행' as const,
              icon: <IconBook size={18} />,
              run: () => navigate('#/jlpt'),
            },
            {
              id: 'act-questions',
              label: '문제 풀기',
              hint: 'JLPT 연습',
              keywords: 'jlpt 문제 풀이 연습 오답 독해 청해',
              group: '빠른 실행' as const,
              icon: <IconCheck size={18} />,
              run: () => navigate('#/jlpt/questions?set=daily'),
            },
          ]
        : []),
      {
        id: 'act-add-note',
        label: '새 노트 추가',
        hint: '카드 작성',
        keywords: '노트 카드 추가 단어장 작성',
        group: '빠른 실행',
        icon: <IconEdit size={18} />,
        run: () => navigate('#/note/new'),
      },
      {
        id: 'act-browse',
        label: '카드 찾아보기',
        hint: '검색 · 일괄',
        keywords: '브라우저 검색 카드 노트 목록 일괄 편집',
        group: '빠른 실행',
        icon: <IconSearch size={18} />,
        run: () => navigate('#/browse'),
      },
      {
        id: 'act-stats',
        label: '학습 통계 보기',
        hint: '잔디 · 정답률',
        keywords: '통계 잔디 복습 예정 정답률 연속 학습 기록',
        group: '빠른 실행',
        icon: <IconStats size={18} />,
        run: () => navigate('#/stats'),
      },
      {
        id: 'act-notetypes',
        label: '노트 유형 관리',
        hint: '필드 · 템플릿',
        keywords: '노트 유형 필드 카드 템플릿 스타일 편집',
        group: '빠른 실행',
        icon: <IconSpark size={18} />,
        run: () => navigate('#/notetypes'),
      },
      {
        id: 'act-tags',
        label: '태그 관리',
        hint: '이름 · 정리',
        keywords: '태그 이름 변경 정리 미사용 삭제',
        group: '빠른 실행',
        icon: <IconTag size={18} />,
        run: () => onOpenTags(),
      },
      {
        id: 'act-sync',
        label: '지금 동기화',
        hint: 'AnkiWeb',
        keywords: '동기화 계정 sync 업로드 다운로드',
        group: '빠른 실행',
        icon: <IconSync size={18} />,
        run: () => onRunSync(),
      },
      themeAction,
    ];

    const deckEntries: PaletteEntry[] = decks.map((d) => ({
      id: `deck-${d.id}`,
      label: d.name,
      hint:
        d.dueCount === null
          ? '학습 시작'
          : d.dueCount > 0
            ? `오늘 ${d.dueCount.toLocaleString()}장`
            : '오늘 완료',
      keywords: `${d.name} 덱 바로가기 학습`,
      group: '덱 바로가기',
      icon: <IconPlay size={17} />,
      run: () => {
        void anki.getStudyDeck(d.id).catch(() => undefined).finally(() => navigate(`#/study/${d.id}`));
      },
    }));

    const settingsEntries: PaletteEntry[] = [
      {
        id: 'set-backup',
        label: '백업 만들기',
        hint: '백업 화면',
        keywords: '백업 저장 내보내기 colpkg 파일 보관',
        group: '설정 바로가기',
        icon: <IconDownload size={18} />,
        run: () => navigate('#/settings/backup'),
      },
      {
        id: 'set-restore',
        label: '예전 백업으로 되돌리기',
        hint: '백업 화면',
        keywords: '백업 복원 복구 되돌리기 가져오기',
        group: '설정 바로가기',
        icon: <IconUndo size={18} />,
        run: () => navigate('#/settings/backup'),
      },
      ...(canMove
        ? [
            {
              id: 'set-move',
              label: '다른 기기로 옮기기',
              hint: '백업 화면',
              keywords: '이전 이동 옮기기 새 폰 휴대폰 태블릿 기기 변경 파일 가져오기 내보내기 백업',
              group: '설정 바로가기' as const,
              icon: <IconUpload size={18} />,
              run: () => navigate('#/settings/backup'),
            },
          ]
        : []),
      ...(canRemind
        ? [
            {
              id: 'set-reminder',
              label: '학습 알림 시간',
              hint: '매일 알림',
              keywords: '알림 알람 푸시 리마인더 시간 매일',
              group: '설정 바로가기' as const,
              icon: <IconClock size={18} />,
              run: () => navigate('#/settings/study'),
            },
          ]
        : []),
      {
        id: 'set-display',
        label: '화면 설정',
        hint: '테마 · 글자',
        keywords: '화면 테마 다크 라이트 전자잉크 글자 크기 줄 간격 폰트 표시',
        group: '설정 바로가기',
        icon: <IconSun size={18} />,
        run: () => navigate('#/settings/display'),
      },
      {
        id: 'set-study',
        label: '학습 설정',
        hint: '버튼 · 목표',
        keywords: '학습 복습 2버튼 스와이프 소리 목표 타이머 속도 오디오 ' + (game ? game.soundKeywords : ''),
        group: '설정 바로가기',
        icon: <IconBook size={18} />,
        run: () => navigate('#/settings/study'),
      },
      {
        id: 'set-keys',
        label: '키보드·리모컨 설정',
        hint: '단축키 · 키',
        keywords: '키보드 리모컨 단축키 블루투스 게임패드 버튼 매핑 볼륨',
        group: '설정 바로가기',
        icon: <IconKeyboard size={18} />,
        run: () => navigate('#/settings/keys'),
      },
      {
        id: 'set-sync',
        label: '동기화 설정',
        hint: '계정 · 서버',
        keywords: '동기화 계정 로그인 자동 동기화 서버 AnkiWeb',
        group: '설정 바로가기',
        icon: <IconSync size={18} />,
        run: () => navigate('#/settings/sync'),
      },
      {
        id: 'set-tools',
        label: '관리 도구',
        hint: '태그·데이터 정리',
        keywords: '도구 태그 정리 점검 빈 카드 미디어 사진 음성 휴지통 데이터',
        group: '설정 바로가기',
        icon: <IconTag size={18} />,
        run: () => navigate('#/settings/tools'),
      },
      {
        id: 'set-info',
        label: '앱 정보',
        hint: '버전·업데이트',
        keywords: '정보 버전 업데이트 오류 기록 진단 라이선스',
        group: '설정 바로가기',
        icon: <IconSettings size={18} />,
        run: () => navigate('#/settings/about'),
      },
      {
        id: 'set-root',
        label: '전체 설정 열기',
        hint: '설정 목록',
        keywords: '설정 전체 목록',
        group: '설정 바로가기',
        icon: <IconSettings size={18} />,
        run: () => navigate('#/settings'),
      },
    ];

    const q = query.trim().toLowerCase();
    // Empty query: grouped sections (actions, capped decks, settings deep-links).
    if (!q) {
      return [
        ...actions,
        ...deckEntries.slice(0, MAX_DECKS_WITHOUT_QUERY),
        ...settingsEntries,
      ];
    }

    const matches = (item: PaletteEntry) =>
      item.label.toLowerCase().includes(q) ||
      (item.hint ?? '').toLowerCase().includes(q) ||
      (item.keywords ?? '').toLowerCase().includes(q) ||
      item.group.toLowerCase().includes(q);

    // Keep entries grouped by section so section headers never repeat.
    return [
      ...deckEntries.filter(matches),
      ...actions.filter(matches),
      ...settingsEntries.filter(matches),
    ];
  }, [decks, query, navigate, onOpenTags, onRunSync, prefTheme, setPref, game, hasJlpt, canMove, canRemind]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  // Keep the keyboard selection visible in the scrolling list.
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(`[data-idx="${activeIdx}"]`);
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIdx]);

  const execute = (entry: PaletteEntry | undefined) => {
    if (!entry) return;
    onClose();
    entry.run();
  };

  return (
    <SheetOrDialog
      open={open}
      onClose={onClose}
      title="빠른 이동"
      subtitle="덱 이름, 기능, 설정을 검색하세요"
      maxWidth={520}
    >
      <div className="amgi-cmd-search">
        <IconSearch size={20} />
        <input
          type="search"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActiveIdx((i) => Math.max(0, Math.min(items.length - 1, i + 1)));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActiveIdx((i) => Math.max(0, i - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              execute(items[activeIdx]);
            }
          }}
          placeholder="덱 이름, 노트 추가, 화면 설정, 통계..."
          aria-label="빠른 이동 검색"
        />
      </div>

      {items.length === 0 ? (
        <div className="amgi-cmd-empty">
          <IconDeck size={28} />
          <div>일치하는 덱이나 기능이 없습니다.</div>
        </div>
      ) : (
        <div
          ref={listRef}
          className="amgi-cmd-list"
          role="listbox"
          aria-label="빠른 이동 목록"
        >
          {items.map((item, idx) => {
            const showGroupHeader = idx === 0 || items[idx - 1].group !== item.group;
            return (
              <Fragment key={item.id}>
                {showGroupHeader && (
                  <div className="amgi-cmd-group-label" role="presentation">
                    {item.group}
                  </div>
                )}
                <button
                  data-idx={idx}
                  type="button"
                  role="option"
                  aria-selected={idx === activeIdx}
                  className={`amgi-cmd-row ${idx === activeIdx ? 'active' : ''}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => execute(item)}
                >
                  <span className="amgi-cmd-row-main">
                    <span className="amgi-cmd-row-icon">{item.icon}</span>
                    <span className="amgi-cmd-row-label">{item.label}</span>
                  </span>
                  {item.hint && (
                    <span
                      className="amgi-cmd-row-hint tabular"
                      style={{
                        flexShrink: 1,
                        maxWidth: '42%',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {item.hint}
                    </span>
                  )}
                </button>
              </Fragment>
            );
          })}
        </div>
      )}
    </SheetOrDialog>
  );
};

export default CommandPalette;
