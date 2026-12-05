import { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import {
  KEY_BINDINGS_PREF,
  STUDY_ACTION_GROUPS,
  STUDY_ACTION_LABELS,
  assignKey,
  hasVolumeBinding,
  isDefaultBindings,
  removeKey,
  resolveBindings,
  resolveVolumeKeysEnabled,
  studyActionFullLabel,
  tokenLabel,
  type KeyBindings,
  type StudyActionId,
} from '../../keybindings';
import { resolveTwoButtonMode } from '../../studyPrefs';
import { IconClose, IconPlus, IconSearch, IconUndo, SheetOrDialog, Switch, useToast } from '../../ui';
import { KeyCaptureSheet } from './KeyCaptureSheet';
import {
  isActionDefault,
  matchesKeyBindingQuery,
  resetActionToDefault,
} from './keyBindingsHelpers';

/** `#/settings/keys` "키보드·리모컨": volume-key switch + which key runs which study action. */
export function KeyBindingsPage() {
  const { prefs, setPref, info } = useApp();
  const { showToast } = useToast();
  const bindings = useMemo(() => resolveBindings(prefs), [prefs]);
  const volumeKeys = resolveVolumeKeysEnabled(prefs, info);
  const twoButton = resolveTwoButtonMode(prefs, info);
  const [captureFor, setCaptureFor] = useState<StudyActionId | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [query, setQuery] = useState('');

  const save = (next: KeyBindings) => setPref(KEY_BINDINGS_PREF, next);

  const handleSave = (token: string) => {
    if (!captureFor) return;
    const target = captureFor;
    const { bindings: next, movedFrom } = assignKey(bindings, target, token);
    setCaptureFor(null);
    if (next === bindings) return;
    void save(next);
    const moved = movedFrom ? ` (‘${STUDY_ACTION_LABELS[movedFrom]}’에서 옮겼어요)` : '';
    showToast(
      `‘${tokenLabel(token)}’ 키를 ‘${STUDY_ACTION_LABELS[target]}’에 지정했습니다${moved}`,
      'success'
    );
  };

  const handleRemove = (actionId: StudyActionId, token: string) => {
    const before = bindings;
    void save(removeKey(bindings, actionId, token));
    showToast(`‘${tokenLabel(token)}’ 키를 지웠습니다`, 'info', {
      label: '되돌리기',
      onClick: () => void save(before),
    });
  };

  const handleResetAction = (actionId: StudyActionId) => {
    const before = bindings;
    const { bindings: next, movedFrom } = resetActionToDefault(bindings, actionId);
    if (next === bindings) return;
    void save(next);
    const moved =
      movedFrom.length > 0
        ? ` (${movedFrom.map((m) => `‘${STUDY_ACTION_LABELS[m]}’`).join(', ')}에서 되찾음)`
        : '';
    showToast(
      `‘${STUDY_ACTION_LABELS[actionId]}’ 키를 기본값으로 되돌렸습니다${moved}`,
      'info',
      {
        label: '되돌리기',
        onClick: () => void save(before),
      }
    );
  };

  const handleReset = () => {
    setResetOpen(false);
    void setPref(KEY_BINDINGS_PREF, null);
    showToast('모든 키를 기본값으로 되돌렸습니다', 'success');
  };

  const rowDesc = (id: StudyActionId): string | undefined => {
    if (!twoButton) return undefined;
    if (id === 'hard') return '2버튼 모드에서는 암기 완료';
    if (id === 'easy') return '2버튼 모드에서는 쓰지 않아요';
    return undefined;
  };

  const trimmedQuery = query.trim();
  const filteredGroups = useMemo(
    () =>
      STUDY_ACTION_GROUPS.map((group) => ({
        ...group,
        actions: group.actions.filter((id) =>
          matchesKeyBindingQuery(id, group.label, bindings[id] ?? [], trimmedQuery)
        ),
      })).filter((group) => group.actions.length > 0),
    [bindings, trimmedQuery]
  );

  const showFixedGroup = useMemo(() => {
    if (!trimmedQuery) return true;
    const q = trimmedQuery.toLowerCase();
    return ['고정 단축키', '깃발', 'ctrl', '닫기', 'esc'].some((kw) => kw.includes(q));
  }, [trimmedQuery]);

  const noMatches = trimmedQuery.length > 0 && filteredGroups.length === 0 && !showFixedGroup;

  return (
    <>
      <section className="amgi-card amgi-card-list">
        <div className="amgi-row">
          <span className="amgi-row-text">
            <label htmlFor="pref-study-volumekeys" className="amgi-row-title">
              볼륨 키로 학습
            </label>
            <span className="amgi-row-desc">켜면 학습 중 볼륨 버튼으로 채점합니다</span>
          </span>
          <span className="amgi-row-control">
            <Switch
              id="pref-study-volumekeys"
              checked={volumeKeys}
              onChange={(next) => void setPref('study.volumeKeys', next)}
            />
          </span>
        </div>
        {!volumeKeys && hasVolumeBinding(bindings) && (
          <p className="amgi-keys-note">지금은 꺼져 있어 볼륨 키 지정이 동작하지 않아요.</p>
        )}
      </section>

      <div className="amgi-keys-search-wrap">
        <label className="amgi-search">
          <IconSearch size={18} className="amgi-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="amgi-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="동작이나 키 이름 검색 (예: 되돌리기, 볼륨, 스페이스)"
            aria-label="단축키 검색"
          />
          {query && (
            <button
              type="button"
              className="amgi-btn amgi-btn-ghost amgi-btn-icon amgi-search-clear"
              aria-label="검색어 지우기"
              onClick={() => setQuery('')}
            >
              <IconClose size={18} />
            </button>
          )}
        </label>
      </div>

      {noMatches && (
        <div className="amgi-card amgi-keys-empty">
          <p className="amgi-keys-empty-text">‘{trimmedQuery}’에 맞는 단축키가 없어요.</p>
          <button
            type="button"
            className="amgi-btn amgi-btn-secondary amgi-btn-sm"
            onClick={() => setQuery('')}
          >
            검색 지우기
          </button>
        </div>
      )}

      {filteredGroups.map((group) => (
        <section key={group.id} aria-labelledby={`keys-group-${group.id}`}>
          <h2 id={`keys-group-${group.id}`} className="amgi-section-label">
            {group.label}
          </h2>
          <div className="amgi-card amgi-card-list">
            {group.actions.map((id) => {
              const label = studyActionFullLabel(id);
              const keys = bindings[id] ?? [];
              const desc = rowDesc(id);
              const modified = !isActionDefault(bindings, id);
              return (
                <div key={id} className="amgi-row amgi-keys-row">
                  <span className="amgi-row-text amgi-keys-row-text">
                    <span className="amgi-row-title">{label}</span>
                    {desc && <span className="amgi-row-desc">{desc}</span>}
                  </span>
                  <span className="amgi-keys-row-keys">
                    {keys.length === 0 && <span className="amgi-keys-none">없음</span>}
                    {keys.map((t) => (
                      <span key={t} className="amgi-chip amgi-key-chip">
                        <span className="amgi-key-chip-label">{tokenLabel(t)}</span>
                        <button
                          type="button"
                          className="amgi-key-chip-remove"
                          aria-label={`${tokenLabel(t)} 키 지우기`}
                          data-compact="true"
                          onClick={() => handleRemove(id, t)}
                        >
                          <IconClose size={14} strokeWidth={2.8} />
                        </button>
                      </span>
                    ))}
                    {modified && (
                      <button
                        type="button"
                        className="amgi-chip amgi-key-reset-btn"
                        aria-label={`${STUDY_ACTION_LABELS[id]} 기본값으로 되돌리기`}
                        data-compact="true"
                        onClick={() => handleResetAction(id)}
                      >
                        <IconUndo size={14} aria-hidden="true" />
                        <span>기본값</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-key-add"
                      aria-label={`${STUDY_ACTION_LABELS[id]}에 키 추가`}
                      onClick={() => setCaptureFor(id)}
                    >
                      <IconPlus size={18} />
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      ))}

      {showFixedGroup && (
        <section aria-labelledby="keys-group-fixed">
          <h2 id="keys-group-fixed" className="amgi-section-label">
            고정 단축키
          </h2>
          <div className="amgi-card amgi-card-list">
            <div className="amgi-row amgi-keys-row">
              <span className="amgi-row-text amgi-keys-row-text">
                <span className="amgi-row-title">깃발 1~7 · 해제</span>
              </span>
              <span className="amgi-keys-row-keys">
                <span className="amgi-kbd">Ctrl + 1~7</span>
                <span className="amgi-kbd">Ctrl + 0</span>
              </span>
            </div>
            <div className="amgi-row amgi-keys-row">
              <span className="amgi-row-text amgi-keys-row-text">
                <span className="amgi-row-title">닫기</span>
              </span>
              <span className="amgi-keys-row-keys">
                <span className="amgi-kbd">Esc</span>
              </span>
            </div>
          </div>
        </section>
      )}

      <button
        type="button"
        className="amgi-btn amgi-btn-secondary amgi-btn-block"
        disabled={isDefaultBindings(bindings)}
        onClick={() => setResetOpen(true)}
      >
        모든 키 기본값으로 되돌리기
      </button>

      <KeyCaptureSheet
        action={captureFor}
        bindings={bindings}
        volumeKeysEnabled={volumeKeys}
        onCancel={() => setCaptureFor(null)}
        onSave={handleSave}
      />

      <SheetOrDialog
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        title="키를 기본값으로 되돌릴까요?"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              onClick={() => setResetOpen(false)}
            >
              취소
            </button>
            <button type="button" className="amgi-btn amgi-btn-danger" onClick={handleReset}>
              되돌리기
            </button>
          </>
        }
      >
        <p className="amgi-prose amgi-sheet-text">
          지금 바꾼 키가 모두 지워지고 처음 설정으로 돌아갑니다.
        </p>
      </SheetOrDialog>
    </>
  );
}
