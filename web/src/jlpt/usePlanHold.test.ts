import { afterEach, expect, it, vi } from 'vitest';
import { renderLive, resetLive } from '../__tests__/liveHooks';
import { usePlan } from './usePlan';

vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(), ...(await import('../__tests__/liveHooks')).liveHooks }));
const app = vi.hoisted(() => ({ collectionVersion: 1, prefs: {}, prefsHydrated: true, setPrefs: vi.fn(), markLocalActivity: vi.fn() }));
vi.mock('../context/AppContext', () => ({ useApp: () => app }));
const journals = vi.hoisted(() => ({ source: { retry: () => {} }, state: {} as Record<string, unknown> }));
vi.mock('./useOptional', () => ({ useOptional: (source: unknown) => source === journals.source ? journals.state : undefined }));
vi.mock('./planJournals', () => ({ planJournals: () => journals.source }));
vi.mock('./data', () => ({ planQueries: vi.fn(), readReviews: vi.fn(), loadSnapshot: async () => ({
  root: {}, goal: { level: 'N2', examDate: '2027-07-04' }, clock: { start: Date.parse('2026-12-24T04:00'), cutoff: 2e9 },
  failed: new Set(), progress: {}, today: {}, reviews: null }) }));
vi.mock('./plan', async importOriginal => ({ ...await importOriginal<typeof import('./plan')>(), checklist: () => ({}) }));
afterEach(() => { resetLive(); vi.unstubAllGlobals(); });

it('keeps the mock exam form, like the practice form, when the logs cannot be read again', async () => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', new EventTarget());
  const store = (domain: string) => ({ domain, stamp: '100', parts: new Map(), restored: false });
  const prepared = { stamp: '100', id: '100/2026-12-24/1/N2/2027-07-04/1/1', goal: { level: 'N2' } } as unknown as Parameters<typeof usePlan>[3];
  const read = (section: string) => renderLive(() => usePlan('2026-12-24', undefined, section, prepared)).plan;
  for (const [section, key] of [['오늘', 'practice'], ['실전', 'mock']] as const) {
    journals.state = { pending: false, failed: false, value: { practice: store('practice'), mock: store('mock'),
      questions: {}, dailyQuestions: {} } };
    read(section);
    await vi.waitFor(() => expect(read(section)?.[key]).toBeTruthy());
    for (const state of [{ pending: true, failed: false }, { pending: false, failed: true }]) {
      journals.state = state;
      expect(read(section)?.[key], section + JSON.stringify(state)).toBeTruthy();
    }
    resetLive();
  }
});
