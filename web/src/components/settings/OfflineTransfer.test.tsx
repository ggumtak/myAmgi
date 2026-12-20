import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { copy } from '../../copy/remaining';
import OfflineTransfer from './OfflineTransfer';

vi.mock('../../context/AppContext', () => ({ useApp: () => ({ suppressNextHiddenSync: vi.fn() }) }));
vi.mock('../../gameGate', () => ({ useStudyGame: () => undefined }));

it('shows the receiver update warning before the export action', () => {
  const html = renderToStaticMarkup(<OfflineTransfer formatDate={String} formatSize={String} />);
  expect(html).toContain(copy.transfer_jlpt_version);
  expect(html.indexOf(copy.transfer_jlpt_version)).toBeLessThan(html.indexOf('이전 파일 만들기'));
});
