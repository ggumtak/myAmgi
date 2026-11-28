import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import {
  SPECIAL_KEY_TOKENS,
  STUDY_ACTION_LABELS,
  VOLUME_KEY_TOKENS,
  eventToToken,
  isModifierKey,
  ownerOf,
  reservedTokenReason,
  tokenLabel,
  type KeyBindings,
  type StudyActionId,
} from '../../keybindings';
import { SheetOrDialog } from '../../ui';

export interface KeyCaptureSheetProps {
  /** The action getting a key; the sheet is open while this is set. */
  action: StudyActionId | null;
  bindings: KeyBindings;
  volumeKeysEnabled: boolean;
  onCancel: () => void;
  onSave: (token: string) => void;
}

/**
 * "Press the key you want": captures the next keydown on `window` (capture phase, so the
 * app's global shortcuts and the sheet's own Escape handling do not run), plus Android
 * shell key events, plus tappable chips for remote / volume keys (the shell forwards
 * those only while the reviewer is open).
 */
export function KeyCaptureSheet({
  action,
  bindings,
  volumeKeysEnabled,
  onCancel,
  onSave,
}: KeyCaptureSheetProps) {
  const { registerKeyHandler } = useApp();
  const open = action !== null;
  const [captured, setCaptured] = useState<string | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  // Fresh state each time the sheet opens.
  useEffect(() => {
    if (open) {
      setCaptured(null);
      setRejected(null);
    }
  }, [open, action]);

  const accept = (token: string | null) => {
    if (!token) return;
    const reason = reservedTokenReason(token);
    if (reason) {
      setRejected(reason);
      return;
    }
    setRejected(null);
    setCaptured(token);
  };
  const acceptRef = useRef(accept);
  acceptRef.current = accept;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // Wait for the real key while modifiers are held.
      if (isModifierKey(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' || e.key === 'Esc') {
        onCancelRef.current();
        return;
      }
      acceptRef.current(
        eventToToken({
          key: e.key,
          code: e.code,
          ctrl: e.ctrlKey,
          meta: e.metaKey,
          shift: e.shiftKey,
          source: 'keyboard',
        })
      );
    };
    window.addEventListener('keydown', onKeyDown, true);
    const unregister = registerKeyHandler((ev) => {
      const key = ev.action || ev.key || '';
      if (!key) return false;
      acceptRef.current(
        eventToToken({ key, ctrl: ev.ctrl, shift: ev.shift, source: 'shell' })
      );
      return true;
    });
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      unregister();
    };
  }, [open, registerKeyHandler]);

  const actionLabel = action ? STUDY_ACTION_LABELS[action] : '';
  const owner = captured ? ownerOf(bindings, captured) : undefined;
  const alreadyHere = Boolean(captured && owner === action);
  const volumeOff = Boolean(captured && VOLUME_KEY_TOKENS.includes(captured) && !volumeKeysEnabled);

  return (
    <SheetOrDialog
      open={open}
      onClose={onCancel}
      title={`${actionLabel}에 쓸 키 누르기`}
      footer={
        <>
          <button type="button" className="amgi-btn amgi-btn-secondary" onClick={onCancel}>
            취소
          </button>
          <button
            type="button"
            className="amgi-btn amgi-btn-primary"
            disabled={!captured || alreadyHere}
            onClick={() => captured && onSave(captured)}
          >
            저장
          </button>
        </>
      }
    >
      <div className="amgi-keycap">
        <p className="amgi-keycap-prompt">지금 키를 누르세요</p>
        <div
          className={`amgi-keycap-preview ${captured ? 'has-key' : ''}`.trim()}
          role="status"
          aria-live="polite"
        >
          {captured ? (
            <span className="amgi-kbd amgi-keycap-key">{tokenLabel(captured)}</span>
          ) : (
            <span className="amgi-keycap-empty">아직 누른 키가 없어요</span>
          )}
        </div>
        {rejected && <p className="amgi-keycap-note is-warn">{rejected}</p>}
        {captured && owner && !alreadyHere && (
          <p className="amgi-keycap-note">
            지금은 ‘{STUDY_ACTION_LABELS[owner]}’에 쓰이고 있어요. 저장하면 여기로 옮겨집니다.
          </p>
        )}
        {alreadyHere && <p className="amgi-keycap-note">이미 이 동작에 지정된 키예요.</p>}
        {volumeOff && (
          <p className="amgi-keycap-note">‘볼륨 키로 학습’을 켜야 이 키가 동작해요.</p>
        )}

        <div className="amgi-section-label">리모컨·특수 키</div>
        <p className="amgi-keycap-hint">리모컨과 볼륨 키는 여기서 골라 주세요.</p>
        <div className="amgi-keycap-specials">
          {SPECIAL_KEY_TOKENS.map((t) => (
            <button
              key={t}
              type="button"
              className="amgi-chip"
              aria-pressed={captured === t}
              onClick={() => accept(t)}
            >
              {tokenLabel(t)}
            </button>
          ))}
        </div>
      </div>
    </SheetOrDialog>
  );
}
