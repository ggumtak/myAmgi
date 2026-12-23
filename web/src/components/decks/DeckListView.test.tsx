import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ToastProvider } from '../../ui/Toast';
import { DeckListView, DeckRows } from './DeckListView';
import { DailyGoal } from './DailyGoal';
import type { FlatDeckRow } from './deckTree';

const sheet = vi.hoisted(() => vi.fn(() => <></>));
vi.mock(import('../../ui'), async original => ({ ...await original(), SheetOrDialog: sheet, ActionMenu: sheet }));
vi.mock('../../context/AppContext', () => ({ useApp: () => ({ prefs: {}, collectionVersion: 1 }) }));

it('renders the first Home shell without mounting any closed deck menus or dialogs', () => {
  const html = renderToStaticMarkup(<ToastProvider>
    <DeckListView onShowStreak={() => {}} />
  </ToastProvider>);
  expect(html).toContain('amgi-decks-page');
  expect(sheet.mock.calls.length).toBe(0);
});

it.each([false, true])('keeps full accessible names and numeric rows in the list and search (wide=%s)', isWide => {
  const root: FlatDeckRow = {
    deckId: 1, shortName: 'A', fullName: 'A', depth: 0, hasChildren: true, collapsed: false,
    filtered: false, totalInDeck: 0, totalIncludingChildren: 2000, newCount: 3, learnCount: 1, reviewCount: 1234,
  };
  const child = {
    ...root, deckId: 2, shortName: 'B', fullName: 'A::B', depth: 1, hasChildren: false,
    filtered: true, newCount: 0, learnCount: 0, reviewCount: 0,
  };
  const props = { groups: [{ root, descendants: [child] }], isWide, selectedDeckId: 1, collectionVersion: 1,
    openMenu() {}, handleRowTap() {}, handleToggleCollapse() {} };
  const list = renderToStaticMarkup(<DeckRows {...props} />);
  const search = renderToStaticMarkup(<DeckRows {...props} matches={[child]} />);
  expect(list).toContain('aria-label="A, 새 카드 3장, 학습 중 1장, 복습 1234장"');
  expect(list.match(/class="amgi-deck-counts/g)).toHaveLength(2);
  expect(list).toContain('aria-expanded="true"');
  for (const html of [list, search]) {
    expect(html).toContain('aria-label="A::B, 새 카드 0장, 학습 중 0장, 복습 0장"');
    expect(html).toContain('is-filtered');
    expect(html.match(/>0<\/b>/g)).toHaveLength(3);
    expect(html).not.toMatch(/amgi-chip|amgi-deck-breadcrumb/);
  }
  expect(list.replace(/<[^>]+>/g, '')).toContain('B000');
  expect(list).not.toContain(' › ');
  expect(search.replace(/<[^>]+>/g, '')).toBe('A › B000');

  const matches = ['Test::어휘::N5', 'Test::문법::N5', 'Other::문법::N5'].map((fullName, i) =>
    ({ ...child, deckId: i + 3, depth: 2, shortName: 'N5', fullName }));
  const results = renderToStaticMarkup(<DeckRows {...props} matches={matches} />);
  expect(results).toContain('>어휘 › N5<');
  expect(results).toContain('>Test › 문법 › N5<');
  expect(results).toContain('>Other › 문법 › N5<');
});

it('reserves the week and progress only while statistics are being read', () => {
  const goal = (pending: boolean) => renderToStaticMarkup(<DailyGoal goal={{ mode: 'allDue', targetCards: 30 }} streak={null}
    pending={pending} due={12} pace={null} onEdit={() => {}} onStreak={() => {}} />);
  expect(goal(true)).toMatch(/amgi-week-link" data-waiting="true" aria-hidden="true"/);
  expect(goal(true)).toContain('amgi-progress');
  expect(goal(true)).not.toContain('장 완료. 목표 설정');
  expect(goal(false)).not.toMatch(/amgi-week-link|amgi-progress/);
});

it('says which decks the daily number covers when the JLPT card stands beside it', () => {
  const goal = (scope?: string) => renderToStaticMarkup(<DailyGoal goal={{ mode: 'allDue', targetCards: 30 }} streak={null}
    due={12} pace={null} scope={scope} onEdit={() => {}} onStreak={() => {}} />);
  expect(goal('전체')).toMatch(/aria-label="전체\. [^"]*12/);
  expect(goal('전체')).toContain('amgi-goal-scope">전체<');
  expect(goal()).not.toContain('amgi-goal-scope');
});
