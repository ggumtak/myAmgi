import { useLayoutEffect, useRef } from 'react';
import { SheetOrDialog } from '../../ui';

/** A double tap on the button that opened the question must not also answer it. */
const SECOND_TAP_MS = 400;

/** One more tap before something is deleted, naming what and how many. */
export function ConfirmDelete({
  open,
  title,
  body,
  action,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  body: string;
  action: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const openedAt = useRef(0);
  useLayoutEffect(() => {
    if (open) openedAt.current = performance.now();
  }, [open]);
  return (
    <SheetOrDialog
      open={open}
      onClose={onCancel}
      title={title}
      footer={
        <>
          <button type="button" className="amgi-btn amgi-btn-secondary" onClick={onCancel}>
            취소
          </button>
          <button type="button" className="amgi-btn amgi-btn-danger"
            onClick={() => { if (performance.now() - openedAt.current >= SECOND_TAP_MS) onConfirm(); }}>
            {action}
          </button>
        </>
      }
    >
      <p className="amgi-prose amgi-sheet-text">{body}</p>
    </SheetOrDialog>
  );
}

/** For the empty-card sheets of the home menu and Settings. */
export function ConfirmEmptyCards({
  count,
  ...rest
}: {
  count: number;
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <ConfirmDelete
      {...rest}
      title={`빈 카드 ${count}장을 삭제할까요?`}
      body="이 카드들의 복습 일정도 함께 삭제돼요. 노트는 그대로 남아요."
      action="삭제"
    />
  );
}
