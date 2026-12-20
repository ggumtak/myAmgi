import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ToastProvider } from '../../ui/Toast';
import { DeckListView } from './DeckListView';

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
