import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Book } from './companion';
import { ArchivedBooks, DiscardConfirm, FinishedBooks } from './Practice';

vi.mock('../context/AppContext', () => ({ useApp: () => ({ prefs: {}, setPrefs: vi.fn() }) }));
vi.mock('../ui/Toast', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

const b: Book = { id: 'a', at: 1, title: 'A', skill: 'reading', unit: 0, link: '',
  current: 3, total: 22, deadline: '2027-05-11' };
const render = (books: Book[], skill: Book['skill'] = 'reading') =>
  renderToStaticMarkup(<ArchivedBooks skill={skill} books={books} save={vi.fn()} restored={vi.fn()} edit={vi.fn()} remove={vi.fn()} />);

function find(node: ReactNode, test: (el: ReactElement<Record<string, unknown>>) => boolean): ReactElement<Record<string, unknown>> | undefined {
  if (!node || typeof node !== 'object') return undefined;
  if (Array.isArray(node)) {
    for (const child of node) { const hit = find(child, test); if (hit) return hit; }
    return undefined;
  }
  const el = node as ReactElement<Record<string, unknown>>;
  if (test(el)) return el;
  return find(el.props?.children as ReactNode, test);
}

describe('ArchivedBooks', () => {
  it('hides the archive list when nothing can be restored', () => {
    expect(render([b, { ...b, id: 'x', at: 2, archived: true, current: 23 },
      { ...b, id: 'l', at: 3, archived: true, skill: 'listening' }])).toBe('');
  });

  it('lists archived books newest first with progress, a link mark and a named restore button', () => {
    const html = render([{ ...b, id: 'o', at: 2, title: 'Old', archived: true },
      { ...b, id: 'n', at: 5, title: 'New', archived: true, link: 'https://example.org' }, { ...b, at: 6 }]);
    expect(html).toContain('<summary>보관한 교재 2권</summary>');
    expect(html.indexOf('New')).toBeLessThan(html.indexOf('Old'));
    expect(html).toContain('3 / 22과 · 링크 있음');
    expect(html).toContain('aria-label="Old 복원"');
    expect(html).not.toContain('disabled');
    expect(html).not.toContain('https://example.org');
    expect(html).not.toContain('쓰고 있어요');
  });

  it('names both active books and disables restore when the two slots are taken', () => {
    const books = [{ ...b, id: 'z', at: 1, title: 'Z', archived: true },
      { ...b, id: 'g', at: 8, title: '가' }, { ...b, id: 'n', at: 9, title: '나' }];
    const html = render(books);
    expect(html).toContain('독해 교재 2권(나 · 가)을 쓰고 있어요. 복원하려면 먼저 한 권을 보관해 주세요.');
    expect(html).toContain('disabled=""');
    expect(render(books, 'listening')).toBe('');
  });

  it('saves the restored record once, selects it, and never saves when the slots are full', async () => {
    async function press(books: Book[], save: ReturnType<typeof vi.fn>, restored: ReturnType<typeof vi.fn>) {
      let click!: () => Promise<void>;
      function Capture() {
        const tree = ArchivedBooks({ skill: 'reading', books, save, restored, edit: vi.fn(), remove: vi.fn() });
        click = find(tree, el => el.props?.['aria-label'] === 'T 복원')!.props.onClick as () => Promise<void>;
        return null;
      }
      renderToStaticMarkup(<Capture />);
      await click();
    }
    const old = { ...b, id: 't', at: 5000, title: 'T', archived: true };
    const save = vi.fn(async () => {});
    const restored = vi.fn();
    await press([old, { ...b, at: 6 }], save, restored);
    expect(save).toHaveBeenCalledOnce();
    const saved = (save.mock.calls[0] as unknown as [{ book: Book }])[0].book;
    expect(saved.id).toBe('t');
    expect('archived' in saved).toBe(false);
    expect(saved.at).toBeGreaterThan(old.at);
    expect(restored).toHaveBeenCalledExactlyOnceWith('t');

    const failing = vi.fn(async () => { throw new Error('Local write failed'); });
    const none = vi.fn();
    await press([old], failing, none);
    expect(failing).toHaveBeenCalledOnce();
    expect(none).not.toHaveBeenCalled();

    const blocked = vi.fn(async () => {});
    await press([old, { ...b, id: 'p', at: 7 }, { ...b, id: 'q', at: 8 }], blocked, vi.fn());
    expect(blocked).not.toHaveBeenCalled();
  });
});

it('asks before dropping a timed session, with going back as the main action', () => {
  const html = renderToStaticMarkup(<DiscardConfirm minutes={37} keep={vi.fn()} discard={vi.fn()} />);
  expect(html).toContain('37분');
  expect(html).toMatch(/amgi-btn-danger"[^>]*>기록 없이 종료</);
  expect(html).toMatch(/amgi-btn-primary"[^>]*>돌아가기</);
});

it('keeps finished books in view with their own edit and delete buttons, archived or not', () => {
  const books = [b, { ...b, id: 'd', at: 2, title: 'Done', current: 23 }, { ...b, id: 'e', at: 3, title: 'Shelf', current: 23, archived: true }];
  const list = (skill: Book['skill']) => renderToStaticMarkup(<FinishedBooks skill={skill} books={books} edit={vi.fn()} remove={vi.fn()} />);
  const html = list('reading');
  expect(html).toContain('22 / 22과');
  expect(html.indexOf('Shelf')).toBeLessThan(html.indexOf('Done'));
  for (const label of ['Done 수정', 'Done 삭제', 'Shelf 수정', 'Shelf 삭제']) expect(html).toContain(`aria-label="${label}"`);
  expect(html).not.toContain('<details');
  expect(list('listening')).toBe('');
});
