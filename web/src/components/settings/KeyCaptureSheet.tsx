import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import {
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
import { REMOTE_KEY_GROUPS } from './keyBindingsHelpers';

export interface KeyCaptureSheetProps {
  /** The action getting a key; the sheet is open while this is set. */
  action: StudyActionId | null;
  bindings: KeyBindings;
  volumeKeysEnabled: boolean;
  onCancel: () => void;
  onSave: (token: string) => void;
}

type CaptureTab = 'keyboard' | 'remote';

/**
 * Key binding capture sheet:
 * - Tab 1 ("키보드 키 누르기"): captures keys ONLY while the focusable capture box is
 *   focused, so Tab moves cleanly to 저장/취소/닫기 buttons and Enter/Space activate
 *   focused buttons without trapping keyboard users.
 * - Tab 2 ("리모컨·볼륨 키 고르기"): grouped tappable chips for volume, page-turn,
 *   D-pad, and media buttons, plus live Android shell key forwarding.
 */
export function KeyCaptureSheet({
  action,
  bindings,
  volumeKeysEnabled,
  onCancel,
  onSave,
}: KeyCaptureSheetProps) {
  const { registerKeyHandler, info } = useApp();
  const open = action !== null;
  const defaultTab: CaptureTab = info?.eink ? 'remote' : 'keyboard';
  const [tab, setTab] = useState<CaptureTab>(defaultTab);
  const [captured, setCaptured] = useState<string | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  const [boxFocused, setBoxFocused] = useState(false);
  const captureBoxRef = useRef<HTMLDivElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  // Fresh state each time the sheet opens.
  useEffect(() => {
    if (!open) return;
    setCaptured(null);
    setRejected(null);
    setTab(defaultTab);
    if (defaultTab === 'keyboard') {
      captureBoxRef.current?.focus({ preventScroll: true });
    }
  }, [open, action, defaultTab]);

  // Focusing the capture box when switching back to keyboard mode makes immediate presses work.
  useEffect(() => {
    if (!open || tab !== 'keyboard') return;
    captureBoxRef.current?.focus({ preventScroll: true });
  }, [open, tab]);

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

  // Shell key events (Android volume / remote / D-pad) work in either tab.
  useEffect(() => {
    if (!open) return;
    const unregister = registerKeyHandler((ev) => {
      const key = ev.action || ev.key || '';
      if (!key) return false;
      acceptRef.current(
        eventToToken({ key, ctrl: ev.ctrl, shift: ev.shift, source: 'shell' })
      );
      return true;
    });
    return unregister;
  }, [open, registerKeyHandler]);

  // Attach a native keydown listener directly to the capture box so captured keys (like
  // Ctrl+Z or Ctrl+K) stop propagating before reaching App.tsx's window-level shortcuts,
  // while never intercepting Tab or keys pressed on other buttons/chips.
  useEffect(() => {
    const el = captureBoxRef.current;
    if (!open || tab !== 'keyboard' || !el) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (isModifierKey(e.key)) return;
      if (e.key === 'Tab') return;
      if (e.key === 'Escape' || e.key === 'Esc') {
        e.preventDefault();
        e.stopPropagation();
        onCancelRef.current();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (e.altKey && !e.getModifierState?.('AltGraph')) {
        setRejected('Alt 조합 키는 지정할 수 없어요. Ctrl이나 Shift 조합을 사용해 주세요.');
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
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, [open, tab]);

  const actionLabel = action ? STUDY_ACTION_LABELS[action] : '';
  const owner = captured ? ownerOf(bindings, captured) : undefined;
  const alreadyHere = Boolean(captured && owner === action);
  const volumeOff = Boolean(captured && VOLUME_KEY_TOKENS.includes(captured) && !volumeKeysEnabled);

  return (
    <SheetOrDialog
      open={open}
      onClose={onCancel}
      title={`${actionLabel}에 쓸 키 지정`}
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
        <div className="amgi-seg amgi-seg-block" role="tablist" aria-label="키 입력 방식">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'keyboard'}
            className={tab === 'keyboard' ? 'is-active' : undefined}
            onClick={() => setTab('keyboard')}
          >
            키보드 키 누르기
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'remote'}
            className={tab === 'remote' ? 'is-active' : undefined}
            onClick={() => setTab('remote')}
          >
            리모컨·볼륨 키 고르기
          </button>
        </div>

        {tab === 'keyboard' ? (
          <div className="amgi-keycap-panel" role="tabpanel" aria-label="키보드 키 누르기">
            <div
              ref={captureBoxRef}
              tabIndex={0}
              role="textbox"
              aria-readonly="true"
              aria-label="키 입력 영역. 원하는 키보드 키를 누르세요. Tab 키로 저장이나 취소 버튼으로 이동할 수 있습니다."
              className={`amgi-keycap-preview amgi-keycap-listen-box ${
                captured ? 'has-key' : ''
              } ${boxFocused ? 'is-focused' : ''}`.trim()}
              onFocus={() => setBoxFocused(true)}
              onBlur={() => setBoxFocused(false)}
              onClick={() => captureBoxRef.current?.focus()}
            >
              {captured ? (
                <span className="amgi-kbd amgi-keycap-key">{tokenLabel(captured)}</span>
              ) : (
                <span className="amgi-keycap-empty">
                  {boxFocused ? '지금 원하는 키를 누르세요' : '여기를 누른 뒤 원하는 키를 누르세요'}
                </span>
              )}
            </div>
            <p className="amgi-keycap-hint">
              {boxFocused
                ? '키를 누르면 바로 인식해요 · Tab으로 저장·취소 버튼으로 이동할 수 있어요'
                : '위 입력 상자를 누르면 키보드 입력을 다시 받을 수 있어요'}
            </p>
          </div>
        ) : (
          <div className="amgi-keycap-panel" role="tabpanel" aria-label="리모컨·볼륨 키 고르기">
            <p className="amgi-keycap-hint">
              볼륨 버튼·페이지 넘김·블루투스 리모컨 키는 아래에서 직접 고르거나 리모컨 버튼을 눌러 주세요.
            </p>
            <div
              className={`amgi-keycap-preview amgi-keycap-preview--compact ${
                captured ? 'has-key' : ''
              }`.trim()}
              role="status"
              aria-live="polite"
            >
              {captured ? (
                <span className="amgi-kbd amgi-keycap-key">{tokenLabel(captured)}</span>
              ) : (
                <span className="amgi-keycap-empty">아래에서 리모컨·볼륨 키를 선택하세요</span>
              )}
            </div>
            <div className="amgi-keycap-groups">
              {REMOTE_KEY_GROUPS.map((group) => (
                <div key={group.id} className="amgi-keycap-group">
                  <div className="amgi-keycap-group-label">{group.label}</div>
                  <div className="amgi-keycap-specials">
                    {group.tokens.map((t) => (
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
              ))}
            </div>
          </div>
        )}

        {rejected && (
          <p className="amgi-keycap-note is-warn" role="alert">
            {rejected}
          </p>
        )}
        {captured && owner && !alreadyHere && (
          <p className="amgi-keycap-note">
            지금은 ‘{STUDY_ACTION_LABELS[owner]}’에 쓰이고 있어요. 저장하면 여기로 옮겨집니다.
          </p>
        )}
        {alreadyHere && <p className="amgi-keycap-note">이미 이 동작에 지정된 키예요.</p>}
        {volumeOff && (
          <p className="amgi-keycap-note">‘볼륨 키로 학습’을 켜야 이 키가 동작해요.</p>
        )}
      </div>
    </SheetOrDialog>
  );
}
