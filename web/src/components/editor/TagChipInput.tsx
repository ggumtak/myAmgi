import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import * as anki from '../../anki';
import { IconClose } from '../../ui';

export interface TagChipInputProps {
  tags: string[];
  onChange: (nextTags: string[]) => void;
  /** Show a quick "태그 모두 비우기" action (e.g. when sticky tags persist in Add Mode). */
  showClearAll?: boolean;
}

export interface TagChipInputHandle {
  /**
   * Commits any text still in the input box and returns the resulting tag list
   * (call before saving, e.g. for a Ctrl+Enter save that never blurs the input).
   */
  flush: () => string[];
}

const TAG_SEPARATORS = /[\s,\u3000]+/;

/** Splits typed text into tags; `rest` is the unfinished last piece (no trailing separator). */
export function splitTagInput(raw: string): { complete: string[]; rest: string } {
  const pieces = raw.split(TAG_SEPARATORS);
  const rest = pieces.pop() ?? '';
  return { complete: pieces.map((p) => p.trim()).filter(Boolean), rest };
}

export function mergeTags(existing: readonly string[], added: readonly string[]): string[] {
  const next = [...existing];
  for (const t of added) {
    if (t && !next.includes(t)) next.push(t);
  }
  return next;
}

export const TagChipInput = forwardRef<TagChipInputHandle, TagChipInputProps>(function TagChipInput(
  { tags, onChange, showClearAll = false },
  ref
) {
  const listboxId = useId();
  const [input, setInput] = useState('');
  // Latest values for flush() and IME-safe commits outside React's render cycle.
  const inputRef = useRef('');
  const tagsRef = useRef(tags);
  tagsRef.current = tags;
  const composingRef = useRef(false);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [completed, setCompleted] = useState<string[]>([]);
  const [focused, setFocused] = useState(false);
  const [dismissedByEsc, setDismissedByEsc] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);
  const suggestionsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    anki
      .getAllTags()
      .then(setAllTags)
      .catch(() => setAllTags([]));
  }, []);

  useEffect(() => {
    const q = input.trim();
    if (!q) {
      setCompleted([]);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      anki
        .completeTag(q, 12, controller.signal)
        .then((res) => {
          if (!cancelled) setCompleted(res);
        })
        .catch(() => {
          if (!cancelled && !controller.signal.aborted) setCompleted([]);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [input]);

  const suggestions = useMemo(() => {
    const q = input.trim().toLowerCase();
    const existing = new Set(tags);
    const merged = new Set<string>(completed);
    for (const t of allTags) {
      if (!q || t.toLowerCase().includes(q)) {
        merged.add(t);
      }
      if (merged.size >= 12) break;
    }
    return Array.from(merged)
      .filter((t) => !existing.has(t))
      .slice(0, 12);
  }, [input, completed, allTags, tags]);

  const dropdownOpen = focused && !dismissedByEsc && suggestions.length > 0;

  useEffect(() => {
    setActiveSuggestionIdx(-1);
  }, [input, suggestions.length, dropdownOpen]);

  useEffect(() => {
    if (!dropdownOpen || activeSuggestionIdx < 0) return;
    const opt = suggestionsRef.current?.querySelector<HTMLElement>(
      `[data-suggestion-idx="${activeSuggestionIdx}"]`
    );
    opt?.scrollIntoView?.({ block: 'nearest' });
  }, [dropdownOpen, activeSuggestionIdx]);

  const updateInput = (text: string) => {
    inputRef.current = text;
    setInput(text);
    setDismissedByEsc(false);
  };

  const commit = (added: string[]): string[] => {
    const next = mergeTags(tagsRef.current, added);
    if (next.length !== tagsRef.current.length) {
      tagsRef.current = next;
      onChange(next);
    }
    return next;
  };

  const addTag = (raw: string) => {
    const parts = raw.split(TAG_SEPARATORS).map((s) => s.trim()).filter(Boolean);
    updateInput('');
    setActiveSuggestionIdx(-1);
    if (parts.length > 0) commit(parts);
  };

  /** Commits complete pieces as soon as a separator is typed (works for keyCode 229 keyboards). */
  const handleInputText = (text: string) => {
    if (composingRef.current) {
      updateInput(text);
      return;
    }
    const { complete, rest } = splitTagInput(text);
    updateInput(rest);
    if (complete.length > 0) commit(complete);
  };

  useImperativeHandle(ref, () => ({
    flush() {
      const pending = inputRef.current.trim();
      if (!pending) return tagsRef.current;
      updateInput('');
      return commit(pending.split(TAG_SEPARATORS).filter(Boolean));
    },
  }));

  const removeTag = (tag: string) => {
    onChange(tags.filter((t) => t !== tag));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || composingRef.current || e.keyCode === 229) return;

    if (e.key === 'ArrowDown') {
      if (suggestions.length > 0) {
        e.preventDefault();
        setDismissedByEsc(false);
        setActiveSuggestionIdx((idx) => (idx < suggestions.length - 1 ? idx + 1 : 0));
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      if (dropdownOpen) {
        e.preventDefault();
        setActiveSuggestionIdx((idx) => (idx > 0 ? idx - 1 : suggestions.length - 1));
      }
      return;
    }

    if (e.key === 'Escape') {
      if (dropdownOpen) {
        e.preventDefault();
        setDismissedByEsc(true);
        setActiveSuggestionIdx(-1);
      }
      return;
    }

    if (e.key === 'Enter') {
      if (dropdownOpen && activeSuggestionIdx >= 0 && activeSuggestionIdx < suggestions.length) {
        e.preventDefault();
        addTag(suggestions[activeSuggestionIdx]);
        return;
      }
      if (input.trim()) {
        e.preventDefault();
        addTag(input);
      }
      return;
    }

    if (e.key === ' ' || e.key === ',') {
      if (input.trim()) {
        e.preventDefault();
        addTag(input);
      }
      return;
    }

    if (e.key === 'Backspace' && !input && tags.length > 0) {
      e.preventDefault();
      onChange(tags.slice(0, -1));
    }
  };

  const activeOptionId =
    dropdownOpen && activeSuggestionIdx >= 0
      ? `${listboxId}-opt-${activeSuggestionIdx}`
      : undefined;

  return (
    <div className="amgi-card amgi-card-flat amgi-tag-box">
      <div className="amgi-tag-header">
        <span className="amgi-tag-label">태그</span>
        {showClearAll && tags.length > 0 && (
          <button
            type="button"
            className="amgi-btn amgi-btn-ghost amgi-btn-sm amgi-tag-clear-btn"
            data-compact="true"
            onClick={() => onChange([])}
          >
            태그 모두 비우기
          </button>
        )}
      </div>

      <div className="amgi-tag-chips">
        {tags.map((tag) => (
          <span key={tag} className="amgi-chip amgi-tag-chip">
            <span>{tag}</span>
            <button
              type="button"
              className="amgi-tag-chip-remove"
              aria-label={`${tag} 태그 제거`}
              onClick={() => removeTag(tag)}
            >
              <IconClose size={14} />
            </button>
          </span>
        ))}
        <input
          type="text"
          className="amgi-tag-input"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={dropdownOpen}
          aria-controls={dropdownOpen ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
          placeholder="태그 입력..."
          value={input}
          onFocus={() => {
            setFocused(true);
            setDismissedByEsc(false);
          }}
          onBlur={() => {
            window.setTimeout(() => {
              setFocused(false);
              setActiveSuggestionIdx(-1);
            }, 160);
          }}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={(e) => {
            composingRef.current = false;
            handleInputText(e.currentTarget.value);
          }}
          onChange={(e) => handleInputText(e.target.value)}
          onKeyDown={handleKeyDown}
          aria-label="태그 입력"
        />
      </div>

      <div className="amgi-tag-hint">스페이스·엔터로 태그 추가</div>

      {dropdownOpen && (
        <div
          ref={suggestionsRef}
          id={listboxId}
          className="amgi-tag-suggestions"
          role="listbox"
          aria-label="태그 추천"
        >
          {suggestions.map((s, idx) => {
            const isSelected = idx === activeSuggestionIdx;
            return (
              <button
                key={s}
                id={`${listboxId}-opt-${idx}`}
                data-suggestion-idx={idx}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`amgi-tag-suggestion-item ${isSelected ? 'is-active' : ''}`.trim()}
                onMouseEnter={() => setActiveSuggestionIdx(idx)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => addTag(s)}
              >
                {s}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
});
