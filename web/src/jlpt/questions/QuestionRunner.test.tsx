import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { leaveMessage } from './logic';
import { LeaveConfirm } from './QuestionRunner';

vi.mock('../../context/AppContext', () => ({ useApp: () => ({ prefs: {}, setPrefs: vi.fn() }) }));
vi.mock('../../ui/Toast', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

it('offers to keep solving as the primary action and to leave as the secondary one, with the saved counts', () => {
  const html = renderToStaticMarkup(<LeaveConfirm saved={2} remaining={8} stay={vi.fn()} leave={vi.fn()} />);
  expect(html).toContain('role="dialog"');
  expect(html).toContain('중간에 나갈까요?');
  expect(html).toContain(leaveMessage(2, 8));
  expect(html.match(/amgi-btn-primary/g)).toHaveLength(1);
  expect(html).toMatch(/amgi-btn-primary"[^>]*>계속 풀기</);
  expect(html).toMatch(/amgi-btn-secondary"[^>]*>나가기</);
  expect(html).not.toContain('amgi-btn-danger');
});

it('wires the buttons to stay and leave, and closing means stay', () => {
  const stay = vi.fn();
  const leave = vi.fn();
  const dialog = LeaveConfirm({ saved: 0, remaining: 5, stay, leave }) as ReactElement<{ onClose: () => void; footer: ReactElement<{ children: ReactElement<{ onClick: () => void }>[] }> }>;
  expect(dialog.props.onClose).toBe(stay);
  const [out, keep] = dialog.props.footer.props.children;
  out.props.onClick();
  keep.props.onClick();
  expect(leave).toHaveBeenCalledOnce();
  expect(stay).toHaveBeenCalledOnce();
});
