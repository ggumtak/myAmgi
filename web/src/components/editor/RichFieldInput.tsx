import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
} from 'react';
import * as anki from '../../anki';
import { IconCode, IconPin, useToast } from '../../ui';
import { fieldSource } from './keepHtml';
import type { MediaJob } from './pendingMedia';

/**
 * Hydrates bare relative media filenames inside `<img src="foo.png">` into `/media/foo.png`
 * so images render inside `/ui/`.
 */
export function hydrateMediaForDisplay(html: string): string {
  if (!html) return '';
  return html.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi,
    (_m, prefix: string, quote: string, src: string) => {
      const trimmed = src.trim();
      if (
        !trimmed ||
        trimmed.startsWith('/media/') ||
        trimmed.startsWith('http://') ||
        trimmed.startsWith('https://') ||
        trimmed.startsWith('data:') ||
        trimmed.startsWith('blob:')
      ) {
        return `${prefix}${quote}${src}${quote}`;
      }
      const clean = trimmed.replace(/^\.?\//, '');
      return `${prefix}${quote}/media/${clean}${quote}`;
    }
  );
}

/**
 * Normalizes `/media/foo.png` (including origin-qualified URLs produced by contentEditable)
 * back to bare Anki-portable filenames `foo.png` before saving `note.fields[]`.
 */
export function serializeMediaForSave(html: string): string {
  if (!html) return '';
  return html.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"']+)\2/gi,
    (_m, prefix: string, quote: string, src: string) => {
      const trimmed = src.trim();
      let next = trimmed;
      try {
        if (/^https?:\/\//i.test(trimmed) && typeof window !== 'undefined') {
          const u = new URL(trimmed);
          if (u.origin === window.location.origin && u.pathname.startsWith('/media/')) {
            next = decodeURIComponent(u.pathname.slice('/media/'.length));
          }
        } else if (trimmed.startsWith('/media/')) {
          next = decodeURIComponent(trimmed.slice('/media/'.length));
        }
      } catch {
        if (trimmed.startsWith('/media/')) {
          next = trimmed.slice('/media/'.length);
        }
      }
      return `${prefix}${quote}${next}${quote}`;
    }
  );
}

export function sanitizePastedHtml(html: string, stripFormatting: boolean): string {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const blocked = doc.querySelectorAll('script, iframe, object, embed, style, link, meta');
  blocked.forEach((el) => el.remove());

  if (stripFormatting) {
    return doc.body.textContent ?? '';
  }

  doc.body.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc') {
        el.removeAttribute(attr.name);
      }
      if (name === 'href' || name === 'src') {
        const val = attr.value.trim().toLowerCase();
        if (val.startsWith('javascript:') || val.startsWith('vbscript:')) {
          el.removeAttribute(attr.name);
        }
      }
    }
  });
  return doc.body.innerHTML;
}

const BLOCKED_DISPLAY_TAGS =
  'script, iframe, frame, frameset, object, embed, applet, base, link, meta, style, noscript, template, form';
const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'action', 'formaction', 'data', 'poster', 'background']);

function isDangerousUrl(raw: string): boolean {
  // Browsers ignore embedded whitespace/control characters in the scheme.
  // eslint-disable-next-line no-control-regex
  const v = raw.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  return (
    v.startsWith('javascript:') ||
    v.startsWith('vbscript:') ||
    v.startsWith('data:text/html') ||
    v.startsWith('data:image/svg')
  );
}

/**
 * Makes stored field HTML safe to place into the app-origin contentEditable.
 * Removes script-capable elements, `on*` handlers and script URLs; keeps formatting,
 * images, `[sound:...]` text, cloze and MathJax text untouched. Only what is displayed
 * is sanitised: `fieldSource` carries edits back into the stored text.
 */
export function sanitizeFieldHtmlForDisplay(html: string): string {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') return html;
  // A DOMParser document is inert: nothing in it loads or runs while we clean it.
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  doc.body.querySelectorAll(BLOCKED_DISPLAY_TAGS).forEach((el) => el.remove());
  doc.body.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') {
        el.removeAttribute(attr.name);
      } else if (URL_ATTRS.has(name) && isDangerousUrl(attr.value)) {
        el.removeAttribute(attr.name);
      } else if (name === 'srcset' && /javascript:|vbscript:/i.test(attr.value)) {
        el.removeAttribute(attr.name);
      }
    }
  });
  return doc.body.innerHTML;
}

/** What the editable reports right after `raw` was put into it. */
export function displayedFieldHtml(raw: string): string {
  return serializeMediaForSave(hydrateMediaForDisplay(sanitizeFieldHtmlForDisplay(raw)));
}

function isAtStartOf(node: Node, offset: number, ancestor: Node): boolean {
  let cur: Node | null = node;
  let off = offset;
  while (cur && cur !== ancestor) {
    if (off !== 0) return false;
    const parent: Node | null = cur.parentNode;
    if (!parent) return false;
    off = Array.prototype.indexOf.call(parent.childNodes, cur);
    cur = parent;
  }
  return cur === ancestor && off === 0;
}

function nodeLength(node: Node): number {
  return node.nodeType === Node.TEXT_NODE ? (node.textContent ?? '').length : node.childNodes.length;
}

function isAtEndOf(node: Node, offset: number, ancestor: Node): boolean {
  let cur: Node | null = node;
  let off = offset;
  while (cur && cur !== ancestor) {
    if (off !== nodeLength(cur)) return false;
    const parent: Node | null = cur.parentNode;
    if (!parent) return false;
    off = Array.prototype.indexOf.call(parent.childNodes, cur) + 1;
    cur = parent;
  }
  return cur === ancestor && off === nodeLength(ancestor);
}

/**
 * When a selection covers the whole content of formatting elements (e.g. all of
 * `<b>word</b>`), widen it to include those elements, so wrapping keeps the formatting.
 */
function expandToWholeInlineAncestors(range: Range, root: HTMLElement): void {
  let changed = true;
  while (changed) {
    changed = false;
    const common = range.commonAncestorContainer;
    const host = common.nodeType === Node.ELEMENT_NODE ? common : common.parentNode;
    if (!host || host === root || !root.contains(host)) return;
    if (
      isAtStartOf(range.startContainer, range.startOffset, host) &&
      isAtEndOf(range.endContainer, range.endOffset, host)
    ) {
      range.setStartBefore(host);
      range.setEndAfter(host);
      changed = true;
    }
  }
}

/**
 * Returns true when a rich field contains no visible text or media (treating browser
 * trailing `<br>`, `<div><br></div>`, `&nbsp;`, and zero-width characters as empty).
 */
export function isFieldHtmlEmpty(html: string): boolean {
  if (!html) return true;
  if (/<(img|audio|video|svg|iframe|object|hr|table)\b/i.test(html)) {
    return false;
  }
  const stripped = html
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/\u200B|\uFEFF/g, '')
    .trim();
  return stripped.length === 0;
}

/**
 * Removes inline text color (`style="color:..."` and `<font color="...">`) from an
 * HTML snippet while preserving bold, italic, underline, lists, and other markup.
 */
export function stripColorFromHtml(html: string): string {
  if (!html) return '';
  let out = html.replace(
    /\s+style\s*=\s*(["'])([\s\S]*?)\1/gi,
    (_m, quote: string, styleBody: string) => {
      const kept = styleBody
        .split(';')
        .map((part) => part.trim())
        .filter((part) => part.length > 0 && !/^color\s*:/i.test(part));
      return kept.length > 0 ? ` style=${quote}${kept.join('; ')}${quote}` : '';
    }
  );
  out = out.replace(
    /(<font\b[^>]*?)\s+color\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
    '$1'
  );
  let prev: string;
  do {
    prev = out;
    out = out.replace(/<(font|span)\s*>([\s\S]*?)<\/\1>/gi, '$2');
  } while (out !== prev);
  return out;
}

function stripColorFromElement(container: HTMLElement): void {
  container.querySelectorAll<HTMLElement>('[style]').forEach((el) => {
    el.style.removeProperty('color');
    if (!el.getAttribute('style')?.trim()) {
      el.removeAttribute('style');
    }
  });
  container.querySelectorAll<HTMLElement>('font[color]').forEach((el) => {
    el.removeAttribute('color');
  });
  Array.from(container.querySelectorAll('font, span')).forEach((el) => {
    if (el.attributes.length === 0 && el.parentNode) {
      while (el.firstChild) {
        el.parentNode.insertBefore(el.firstChild, el);
      }
      el.remove();
    }
  });
}

function hasColoredAncestor(node: Node | null, root: HTMLElement): boolean {
  let cur: Node | null = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentNode ?? null;
  while (cur && cur !== root && root.contains(cur)) {
    if (cur.nodeType === Node.ELEMENT_NODE) {
      const el = cur as HTMLElement;
      if (el.style?.color || (el.tagName === 'FONT' && el.hasAttribute('color'))) {
        return true;
      }
    }
    cur = cur.parentNode;
  }
  return false;
}

export type RichFormatCmd =
  | 'bold'
  | 'italic'
  | 'underline'
  | 'strikeThrough'
  | 'superscript'
  | 'subscript'
  | 'insertUnorderedList'
  | 'removeFormat'
  | 'foreColor'
  | 'undo'
  | 'redo';

export interface RichFieldInputHandle {
  focus: () => void;
  execFormat: (cmd: RichFormatCmd, value?: string) => void;
  insertCloze: (clozeNumber: number) => void;
  insertMathJax: () => void;
  insertMediaHtml: (portableHtml: string) => void;
}

export interface RichFieldInputProps {
  index: number;
  label: string;
  value: string;
  htmlMode: boolean;
  onToggleHtmlMode: (index: number) => void;
  showPin?: boolean;
  pinned?: boolean;
  onTogglePin?: (index: number) => void;
  focused: boolean;
  rtl?: boolean;
  plainText?: boolean;
  fontSize?: number;
  pasteStripsFormatting?: boolean;
  onFocus: (index: number) => void;
  onChange: (index: number, nextSerializedValue: string) => void;
  /** Announces a pasted picture before it is stored, so that saving waits for it. */
  startMedia?: () => MediaJob;
}

const MAX_FIELD_HISTORY = 50;

export const RichFieldInput = memo(
  forwardRef<RichFieldInputHandle, RichFieldInputProps>(function RichFieldInput(
    {
      index,
      label,
      value,
      htmlMode,
      onToggleHtmlMode,
      showPin = false,
      pinned = false,
      onTogglePin,
      focused,
      rtl = false,
      plainText = false,
      fontSize,
      pasteStripsFormatting = false,
      onFocus,
      onChange,
      startMedia,
    },
    ref
  ) {
    const { showToast } = useToast();
    const editableRef = useRef<HTMLDivElement | null>(null);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const lastSerializedRef = useRef<string>(value);
    const savedRangeRef = useRef<Range | null>(null);
    const [source] = useState(() => fieldSource(displayedFieldHtml, isFieldHtmlEmpty));
    // Lightweight per-field history fallback for HTML mode & WebViews where execCommand undo loses stack.
    const historyRef = useRef<{ past: string[]; future: string[] }>({ past: [], future: [] });

    const emitChange = useCallback(
      (nextVal: string) => {
        onChange(index, nextVal);
      },
      [index, onChange]
    );

    const pushHistory = useCallback((prevValue: string) => {
      const h = historyRef.current;
      if (h.past[h.past.length - 1] === prevValue) return;
      h.past.push(prevValue);
      if (h.past.length > MAX_FIELD_HISTORY) h.past.shift();
      h.future = [];
    }, []);

    const syncEmptyAttr = useCallback((el: HTMLDivElement | null) => {
      if (!el) return;
      el.dataset.empty = isFieldHtmlEmpty(el.innerHTML) ? 'true' : 'false';
    }, []);

    const hydrateEditable = useCallback(
      (raw: string) => {
        const el = editableRef.current;
        if (!el) return;
        el.innerHTML = hydrateMediaForDisplay(sanitizeFieldHtmlForDisplay(raw));
        source.load(raw, serializeMediaForSave(el.innerHTML));
        lastSerializedRef.current = raw;
        syncEmptyAttr(el);
      },
      [source, syncEmptyAttr]
    );

    // Sync external value updates (e.g. clearing non-sticky fields or loading a note)
    useEffect(() => {
      if (htmlMode) {
        lastSerializedRef.current = value;
        return;
      }
      if (!editableRef.current) return;
      if (value !== lastSerializedRef.current) {
        hydrateEditable(value);
      }
    }, [value, htmlMode, hydrateEditable]);

    // Initialize innerHTML on mount and when switching back from HTML source mode
    useEffect(() => {
      if (!htmlMode && editableRef.current) {
        hydrateEditable(value);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [htmlMode]);

    const saveSelection = () => {
      const el = editableRef.current;
      const sel = window.getSelection();
      if (!el || !sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (el.contains(range.commonAncestorContainer)) {
        savedRangeRef.current = range.cloneRange();
      }
    };

    const restoreSelection = () => {
      const el = editableRef.current;
      if (!el) return;
      el.focus();
      const sel = window.getSelection();
      if (!sel) return;
      if (savedRangeRef.current && el.contains(savedRangeRef.current.commonAncestorContainer)) {
        sel.removeAllRanges();
        sel.addRange(savedRangeRef.current);
      }
    };

    /** Reports the editable's content, but only when it actually changed. */
    const emitEditableChange = useCallback(
      (recordHistory = true) => {
        const el = editableRef.current;
        if (!el) return;
        syncEmptyAttr(el);
        const next = source.edit(serializeMediaForSave(el.innerHTML));
        if (next === lastSerializedRef.current) return;
        if (recordHistory) {
          pushHistory(lastSerializedRef.current);
        }
        lastSerializedRef.current = next;
        emitChange(next);
      },
      [emitChange, pushHistory, source, syncEmptyAttr]
    );

    /** Inserts where the caret last was here, without taking the focus from another field. */
    const insertHtml = useCallback(
      (html: string) => {
        const el = editableRef.current;
        if (!el) return;
        const active = document.activeElement;
        const elsewhere = active !== el && active instanceof HTMLElement
          && (active.isContentEditable || active.matches('input, textarea, select'));
        if (!elsewhere) restoreSelection();
        if (elsewhere || !document.execCommand('insertHTML', false, html)) {
          let range = savedRangeRef.current;
          if (!range || !el.contains(range.commonAncestorContainer)) {
            range = document.createRange();
            range.selectNodeContents(el);
            range.collapse(false);
          }
          range.deleteContents();
          range.insertNode(range.createContextualFragment(html));
          range.collapse(false);
          savedRangeRef.current = range;
        } else {
          saveSelection();
        }
        emitEditableChange();
      },
      [emitEditableChange]
    );

    /**
     * Wraps the current selection (keeping its markup) in `prefix`/`suffix` text through
     * `insertHTML`, so formatting and images survive and the edit stays on the undo stack.
     */
    const wrapSelectionInEditable = useCallback(
      (prefix: string, suffix: string) => {
        const el = editableRef.current;
        const sel = window.getSelection();
        if (!el || !sel) return;
        const inField =
          sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer);
        if (!inField) {
          const r = document.createRange();
          r.selectNodeContents(el);
          r.collapse(false);
          sel.removeAllRanges();
          sel.addRange(r);
        }
        const range = sel.getRangeAt(0);
        if (!range.collapsed) {
          expandToWholeInlineAncestors(range, el);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        if (range.collapsed) {
          document.execCommand('insertText', false, `${prefix}${suffix}`);
          for (let i = 0; i < suffix.length; i++) {
            sel.modify?.('move', 'backward', 'character');
          }
        } else {
          const holder = document.createElement('div');
          holder.appendChild(range.cloneContents());
          document.execCommand('insertHTML', false, `${prefix}${holder.innerHTML}${suffix}`);
        }
        if (sel.rangeCount > 0) savedRangeRef.current = sel.getRangeAt(0).cloneRange();
        emitEditableChange();
      },
      [emitEditableChange]
    );

    const clearColorInEditable = useCallback(() => {
      const el = editableRef.current;
      const sel = window.getSelection();
      if (!el || !sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (!el.contains(range.commonAncestorContainer)) return;

      if (range.collapsed) {
        if (hasColoredAncestor(range.commonAncestorContainer, el)) {
          document.execCommand('foreColor', false, 'inherit');
        }
        return;
      }

      expandToWholeInlineAncestors(range, el);
      sel.removeAllRanges();
      sel.addRange(range);

      const holder = document.createElement('div');
      holder.appendChild(range.cloneContents());
      stripColorFromElement(holder);

      const stillColoredAncestor = hasColoredAncestor(range.commonAncestorContainer, el);
      const html = stillColoredAncestor
        ? `<span style="color:inherit">${holder.innerHTML}</span>`
        : holder.innerHTML;
      document.execCommand('insertHTML', false, html);
    }, []);

    const applyFallbackHistory = useCallback(
      (dir: 'undo' | 'redo') => {
        const h = historyRef.current;
        const source = dir === 'undo' ? h.past : h.future;
        const target = dir === 'undo' ? h.future : h.past;
        const nextVal = source.pop();
        if (nextVal === undefined) return;
        target.push(lastSerializedRef.current);
        if (target.length > MAX_FIELD_HISTORY) target.shift();
        if (!htmlMode) {
          hydrateEditable(nextVal);
        } else {
          lastSerializedRef.current = nextVal;
        }
        emitChange(nextVal);
      },
      [htmlMode, hydrateEditable, emitChange]
    );

    useImperativeHandle(
      ref,
      () => ({
        focus() {
          if (htmlMode) {
            textareaRef.current?.focus();
          } else {
            editableRef.current?.focus();
          }
        },
        execFormat(cmd, arg) {
          if (cmd === 'undo' || cmd === 'redo') {
            if (htmlMode && textareaRef.current) {
              const ta = textareaRef.current;
              ta.focus();
              const before = ta.value;
              document.execCommand(cmd, false);
              if (ta.value !== before) {
                lastSerializedRef.current = ta.value;
                emitChange(ta.value);
              } else {
                applyFallbackHistory(cmd);
              }
              return;
            }
            const el = editableRef.current;
            if (!el) return;
            restoreSelection();
            const before = el.innerHTML;
            document.execCommand(cmd, false);
            if (el.innerHTML !== before) {
              saveSelection();
              emitEditableChange(false);
            } else {
              applyFallbackHistory(cmd);
            }
            return;
          }

          if (htmlMode && textareaRef.current) {
            const ta = textareaRef.current;
            const start = ta.selectionStart ?? ta.value.length;
            const end = ta.selectionEnd ?? ta.value.length;
            const sel = ta.value.slice(start, end);
            let wrapped = sel;
            if (cmd === 'bold') wrapped = `<b>${sel}</b>`;
            else if (cmd === 'italic') wrapped = `<i>${sel}</i>`;
            else if (cmd === 'underline') wrapped = `<u>${sel}</u>`;
            else if (cmd === 'strikeThrough') wrapped = `<s>${sel}</s>`;
            else if (cmd === 'superscript') wrapped = `<sup>${sel}</sup>`;
            else if (cmd === 'subscript') wrapped = `<sub>${sel}</sub>`;
            else if (cmd === 'insertUnorderedList') wrapped = `<ul><li>${sel}</li></ul>`;
            else if (cmd === 'removeFormat') wrapped = sel.replace(/<[^>]+>/g, '');
            else if (cmd === 'foreColor') {
              wrapped = arg ? `<span style="color:${arg}">${sel}</span>` : stripColorFromHtml(sel);
            }
            const next = ta.value.slice(0, start) + wrapped + ta.value.slice(end);
            pushHistory(lastSerializedRef.current);
            lastSerializedRef.current = next;
            emitChange(next);
            return;
          }

          restoreSelection();
          if (cmd === 'foreColor' && !arg) {
            clearColorInEditable();
          } else {
            document.execCommand(cmd, false, arg);
          }
          saveSelection();
          emitEditableChange();
        },
        insertCloze(clozeNumber: number) {
          const prefix = `{{c${clozeNumber}::`;
          const suffix = `}}`;

          if (htmlMode && textareaRef.current) {
            const ta = textareaRef.current;
            const start = ta.selectionStart ?? ta.value.length;
            const end = ta.selectionEnd ?? ta.value.length;
            const selected = ta.value.slice(start, end);
            const snippet = `${prefix}${selected}${suffix}`;
            const next = ta.value.slice(0, start) + snippet + ta.value.slice(end);
            pushHistory(lastSerializedRef.current);
            lastSerializedRef.current = next;
            emitChange(next);
            requestAnimationFrame(() => {
              ta.focus();
              const caret = selected ? start + snippet.length : start + prefix.length;
              ta.setSelectionRange(caret, caret);
            });
            return;
          }

          restoreSelection();
          wrapSelectionInEditable(prefix, suffix);
        },
        insertMathJax() {
          const prefix = '\\(';
          const suffix = '\\)';

          if (htmlMode && textareaRef.current) {
            const ta = textareaRef.current;
            const start = ta.selectionStart ?? ta.value.length;
            const end = ta.selectionEnd ?? ta.value.length;
            const selected = ta.value.slice(start, end);
            const snippet = `${prefix}${selected}${suffix}`;
            const next = ta.value.slice(0, start) + snippet + ta.value.slice(end);
            pushHistory(lastSerializedRef.current);
            lastSerializedRef.current = next;
            emitChange(next);
            requestAnimationFrame(() => {
              ta.focus();
              const caret = selected ? start + snippet.length : start + prefix.length;
              ta.setSelectionRange(caret, caret);
            });
            return;
          }

          restoreSelection();
          wrapSelectionInEditable(prefix, suffix);
        },
        insertMediaHtml(portableHtml: string) {
          if (htmlMode && textareaRef.current) {
            const ta = textareaRef.current;
            const start = ta.selectionStart ?? ta.value.length;
            const end = ta.selectionEnd ?? ta.value.length;
            const next = ta.value.slice(0, start) + portableHtml + ta.value.slice(end);
            pushHistory(lastSerializedRef.current);
            lastSerializedRef.current = next;
            emitChange(next);
            return;
          }
          insertHtml(hydrateMediaForDisplay(portableHtml));
        },
      }),
      [
        htmlMode,
        emitChange,
        insertHtml,
        emitEditableChange,
        wrapSelectionInEditable,
        clearColorInEditable,
        applyFallbackHistory,
        pushHistory,
      ]
    );

    const handlePaste = async (e: ClipboardEvent<HTMLDivElement>) => {
      // Intercept pasted image files -> upload via addMediaFile
      const items = e.clipboardData?.items;
      if (items) {
        for (const item of Array.from(items)) {
          if (item.kind === 'file' && item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) {
              e.preventDefault();
              saveSelection();
              const job = startMedia?.();
              try {
                const buf = new Uint8Array(await file.arrayBuffer());
                const ext = file.type.split('/')[1] || 'png';
                const desiredName = file.name || `paste_${Date.now()}.${ext}`;
                const savedName = await anki.addMediaFile(desiredName, buf);
                if (job && !job.current) return;
                insertHtml(hydrateMediaForDisplay(`<img src="${savedName}">`));
                job?.done();
              } catch (err) {
                if (job && !job.current) return;
                job?.done(false);
                showToast(
                  err instanceof Error ? err.message : '이미지 첨부에 실패했습니다.',
                  'error'
                );
              }
              return;
            }
          }
        }
      }

      const html = e.clipboardData?.getData('text/html');
      const plain = e.clipboardData?.getData('text/plain') ?? '';

      if (plainText || pasteStripsFormatting) {
        e.preventDefault();
        document.execCommand('insertText', false, plain);
        emitEditableChange();
        return;
      }

      if (html) {
        e.preventDefault();
        const clean = sanitizePastedHtml(html, false);
        document.execCommand('insertHTML', false, clean);
        emitEditableChange();
      }
    };

    return (
      <div className={`amgi-card amgi-card-flat amgi-field-card ${focused ? 'is-focused' : ''}`}>
        <div className="amgi-field-header">
          <span className="amgi-field-name">
            {index + 1}. {label}
          </span>
          <div className="amgi-field-actions">
            {showPin && onTogglePin && (
              <button
                type="button"
                className="amgi-field-toggle"
                data-compact="true"
                aria-pressed={pinned}
                aria-label={
                  pinned
                    ? `${label} 값 고정됨 (해제하려면 누르세요)`
                    : `${label} 값 고정 (추가 후에도 입력값 유지)`
                }
                title={pinned ? '고정됨: 추가 후에도 입력값 유지' : '고정: 추가 후에도 입력값 유지'}
                onClick={() => onTogglePin(index)}
              >
                <IconPin size={15} />
                <span>{pinned ? '고정됨' : '고정'}</span>
              </button>
            )}
            <button
              type="button"
              className="amgi-field-toggle"
              data-compact="true"
              aria-pressed={htmlMode}
              aria-label={`${label} HTML 소스 보기`}
              title={htmlMode ? 'HTML 소스 보는 중 (누르면 일반 편집)' : 'HTML 소스 보기'}
              onClick={() => onToggleHtmlMode(index)}
            >
              <IconCode size={15} />
              <span>HTML</span>
            </button>
          </div>
        </div>

        {htmlMode ? (
          <textarea
            ref={textareaRef}
            className="amgi-rich-html-source"
            dir={rtl ? 'rtl' : 'ltr'}
            spellCheck={false}
            value={value}
            onFocus={() => onFocus(index)}
            onChange={(e) => {
              const next = e.target.value;
              pushHistory(lastSerializedRef.current);
              lastSerializedRef.current = next;
              emitChange(next);
            }}
            placeholder={`${label} HTML 소스 입력...`}
          />
        ) : (
          <div
            ref={editableRef}
            className="amgi-rich-editable"
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            aria-label={label}
            dir={rtl ? 'rtl' : 'ltr'}
            data-placeholder={`${label} 내용을 입력하세요...`}
            data-empty={isFieldHtmlEmpty(value) ? 'true' : 'false'}
            style={
              fontSize && fontSize > 0
                ? { fontSize: Math.max(14, Math.min(28, fontSize)) }
                : undefined
            }
            onFocus={() => {
              onFocus(index);
              saveSelection();
            }}
            onKeyUp={saveSelection}
            onMouseUp={saveSelection}
            onInput={() => emitEditableChange()}
            onBlur={() => {
              saveSelection();
              emitEditableChange();
            }}
            onPaste={(e) => void handlePaste(e)}
          />
        )}
      </div>
    );
  })
);
