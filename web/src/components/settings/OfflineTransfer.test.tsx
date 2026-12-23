import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { copy } from '../../copy/remaining';
import OfflineTransfer from './OfflineTransfer';

vi.mock('../../context/AppContext', () => ({ useApp: () => ({ suppressNextHiddenSync: vi.fn() }) }));
vi.mock('../../gameGate', () => ({ useStudyGame: () => undefined }));

it('shows the receiver update warning before the export action', () => {
  const html = renderToStaticMarkup(<OfflineTransfer formatDate={String} formatSize={String} />);
  expect(html).toContain(copy.transfer_jlpt_version);
  expect(html.indexOf(copy.transfer_jlpt_version)).toBeLessThan(html.indexOf('옮길 파일 만들기'));
  // The page footnote style pulls itself up by 12px and was cut off inside the card.
  expect(html).not.toMatch(/<section[^]*amgi-settings-footnote[^]*<\/section>/);
});
