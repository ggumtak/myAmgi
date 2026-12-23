import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { microphone } from './microphone';
import * as anki from '../../anki';
import type { AnkiTypes } from '../../anki/generated';
import { useApp } from '../../context/AppContext';
import { resolveAudioRate, resolveFontScale, resolveLineHeight } from '../../studyPrefs';
import {
  BP_SPLIT,
  ErrorState,
  IconArrowLeft,
  IconCheck,
  IconCode,
  IconEye,
  IconImage,
  IconRedo,
  IconUndo,
  IconVolume,
  LoadingState,
  SheetOrDialog,
  hasOpenModal,
  useMinWidth,
  useToast,
} from '../../ui';
import { copy } from '../../copy/edits';
import { DraftBanner } from './DraftBanner';
import { draftContent, draftsFor, draftState, type NoteDraft } from './noteDraft';
import { applyEdits, sameNote } from './noteEdits';
import { pendingMedia } from './pendingMedia';
import { isAsked, useNoteDraft } from './useNoteDraft';
import { ChangeNotetypeDialog } from '../notetypes/ChangeNotetypeDialog';
import { CardFrame, type CardFrameHandle } from '../shared/CardFrame';
import {
  previewSide as loadPreviewSide,
  previewSoundUrl,
  usePreviewSound,
  type PreviewSide,
} from '../shared/cardPreview';
import { isFieldHtmlEmpty, RichFieldInput, type RichFieldInputHandle } from './RichFieldInput';
import { TagChipInput, type TagChipInputHandle } from './TagChipInput';
import './editor.css';

const COLOR_SWATCHES: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: '#E04848', label: '빨강' },
  { hex: '#E07A00', label: '주황' },
  { hex: '#2E9E44', label: '초록' },
  { hex: '#2585E8', label: '파랑' },
  { hex: '#A259E8', label: '보라' },
];

export function formatRecordingDuration(totalSecs: number): string {
  const safe = Math.max(0, Math.floor(totalSecs));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Resolves the initial deck for Add Mode:
 * 1. Explicit route `defaultDeckId` (e.g. `#/note/new?deck=5`) always wins.
 * 2. When `addingDefaultsToCurrentDeck` is ON, Anki's `defaultsForAdding().deckId` wins
 *    over `prefs['editor.lastDeckId']`.
 * 3. When OFF, `prefs['editor.lastDeckId']` is preferred if that deck still exists.
 */
export function resolveInitialAddDeckId(opts: {
  defaultDeckId?: number;
  addingDefaultsToCurrentDeck: boolean;
  backendDefaultDeckId: number;
  lastDeckId?: number;
  availableDeckIds: readonly number[];
}): number {
  const hasDeck = (id: number | undefined): id is number =>
    typeof id === 'number' && id > 0 && opts.availableDeckIds.includes(id);

  if (hasDeck(opts.defaultDeckId)) {
    return opts.defaultDeckId;
  }
  if (opts.addingDefaultsToCurrentDeck && hasDeck(opts.backendDefaultDeckId)) {
    return opts.backendDefaultDeckId;
  }
  if (hasDeck(opts.lastDeckId)) {
    return opts.lastDeckId;
  }
  if (hasDeck(opts.backendDefaultDeckId)) {
    return opts.backendDefaultDeckId;
  }
  return opts.defaultDeckId || opts.availableDeckIds[0] || 1;
}

/**
 * The notice under the first field. A blank form is no mistake yet: emptiness counts only once
 * the owner cleared the field or tried to save it.
 */
export function fieldWarning(
  state: number,
  warnEmpty: boolean
): { text: string; canSearchDupes: boolean } | null {
  switch (state) {
    case anki.NoteFieldsState.DUPLICATE:
      return {
        text: '이미 같은 첫 번째 필드를 가진 노트가 있습니다.',
        canSearchDupes: true,
      };
    case anki.NoteFieldsState.EMPTY:
      return warnEmpty
        ? { text: '첫 번째 필드가 비어 있습니다.', canSearchDupes: false }
        : null;
    case anki.NoteFieldsState.MISSING_CLOZE:
      return {
        text: '빈칸(Cloze) 문법 {{c1::...}}이 없습니다. 카드가 생성되지 않습니다.',
        canSearchDupes: false,
      };
    case anki.NoteFieldsState.NOTETYPE_NOT_CLOZE:
      return {
        text: '일반 노트 유형에서는 빈칸 문법({{c1::...}})이 동작하지 않습니다.',
        canSearchDupes: false,
      };
    case anki.NoteFieldsState.FIELD_NOT_CLOZE:
      return {
        text: '빈칸 문법은 빈칸용 필드에서만 카드를 생성합니다.',
        canSearchDupes: false,
      };
    default:
      return null;
  }
}

function extractClozeNumsFallback(fields: string[]): number[] {
  const nums = new Set<number>();
  const re = /\{\{c(\d+)::/gi;
  for (const f of fields) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(f)) !== null) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n >= 1) nums.add(n);
    }
  }
  return Array.from(nums).sort((a, b) => a - b);
}

export const NoteEditorView: React.FC<{
  noteId?: number;
  defaultDeckId?: number;
}> = ({ noteId, defaultDeckId }) => {
  const isAddMode = noteId === undefined || noteId === 0;
  const isWide = useMinWidth(BP_SPLIT);
  const {
    prefs,
    setPref,
    resolvedTheme,
    bumpCollection,
    navigate,
    goBack,
    registerBackHandler,
  } = useApp();
  const { showToast } = useToast();

  const fontScale = resolveFontScale(prefs);
  const lineHeight = resolveLineHeight(prefs);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [decks, setDecks] = useState<anki.DeckNameId[]>([]);
  const [notetypeList, setNotetypeList] = useState<anki.NotetypeNameId[]>([]);
  const [selectedDeckId, setSelectedDeckId] = useState<number>(defaultDeckId ?? 1);
  const [initialDeckId, setInitialDeckId] = useState<number>(defaultDeckId ?? 1);
  const [cardIdsOfEditedNote, setCardIdsOfEditedNote] = useState<number[]>([]);

  const [notetype, setNotetype] = useState<anki.Notetype | null>(null);
  const [note, setNote] = useState<anki.Note | null>(null);
  const [fields, setFields] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [pinnedFields, setPinnedFields] = useState<Record<number, boolean>>({});
  const [htmlModes, setHtmlModes] = useState<Record<number, boolean>>({});
  const [focusedFieldIdx, setFocusedFieldIdx] = useState<number>(0);

  // Ref-backed so back handlers and async save paths never read a stale value.
  const dirtyRef = useRef(false);
  const [dirty, setDirtyState] = useState(false);
  /** The field contents by position, with those that the chosen note type has no field for. */
  const keptFieldsRef = useRef<string[]>([]);
  const allFields = () => [...fields, ...keptFieldsRef.current.slice(fields.length)];
  const allFieldsRef = useRef(allFields);
  allFieldsRef.current = allFields;
  const draft = useNoteDraft(`${noteId ?? 0}/${defaultDeckId ?? 0}`, dirtyRef,
    () => note && draftContent(note, allFields(), tags, selectedDeckId, initialDeckId),
    [dirty, note, fields, tags, selectedDeckId]);
  const clearDraft = draft.clear;
  const [offers, setOffers] = useState<NoteDraft[]>([]);
  const setDirty = useCallback((next: boolean) => {
    dirtyRef.current = next;
    setDirtyState(next);
    if (!next) clearDraft();
  }, [clearDraft]);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);
  /** Where "discard" goes instead of back (set by the duplicate banner). */
  const leaveTargetRef = useRef<string | null>(null);
  const [missingClozeConfirmOpen, setMissingClozeConfirmOpen] = useState(false);
  const pendingExitAfterSaveRef = useRef(false);
  const [pasteStrips, setPasteStrips] = useState(false);

  const [emptyWarn, setEmptyWarn] = useState(false);
  const [fieldCheckState, setFieldCheckState] = useState<number>(
    anki.NoteFieldsState.NORMAL
  );
  const [clozeNums, setClozeNums] = useState<number[]>([]);

  // Toolbar popovers & file pickers
  const [colorPaletteOpen, setColorPaletteOpen] = useState(false);
  const toolbarToggledRef = useRef(false);
  const [moreToolsOpen, setMoreToolsOpen] = useState<boolean>(
    () => prefs['editor.toolbarExpanded'] === true
  );
  const [recording, setRecording] = useState(false);
  const [recordingSecs, setRecordingSecs] = useState(0);
  const [mic] = useState(microphone);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [media] = useState(() => pendingMedia(setMediaBusy));
  const recordingJobRef = useRef<ReturnType<typeof media.start> | null>(null);
  type SubmitOptions = { confirmedMissingCloze?: boolean; exitAfterSave?: boolean };
  /** Set while Add or Save waits for a picture or sound. */
  const mediaWaitRef = useRef<object | null>(null);
  const [mediaWaiting, setMediaWaiting] = useState(false);
  const [submitNow, setSubmitNow] = useState<{ opts?: SubmitOptions } | null>(null);
  const stopWaiting = useCallback(() => {
    mediaWaitRef.current = null;
    setMediaWaiting(false);
  }, []);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const fieldRefs = useRef<Array<RichFieldInputHandle | null>>([]);
  const tagInputRef = useRef<TagChipInputHandle | null>(null);
  const focusedFieldIdxRef = useRef(0);
  focusedFieldIdxRef.current = focusedFieldIdx;

  // Hydrate persisted toolbar expansion when host prefs arrive asynchronously.
  const savedToolbarExpanded = prefs['editor.toolbarExpanded'];
  useEffect(() => {
    if (!toolbarToggledRef.current && typeof savedToolbarExpanded === 'boolean') {
      setMoreToolsOpen(savedToolbarExpanded);
    }
  }, [savedToolbarExpanded]);

  // Live recording timer badge while voice recording is active.
  useEffect(() => {
    if (!recording) {
      setRecordingSecs(0);
      return;
    }
    setRecordingSecs(0);
    const id = window.setInterval(() => {
      setRecordingSecs((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [recording]);

  // Preview state: only open automatically when wide split (>= 1024px) is active.
  const [showPreview, setShowPreview] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= BP_SPLIT : false
  );
  const [previewSide, setPreviewSide] = useState<'question' | 'answer'>('question');
  const [previewOrd, setPreviewOrd] = useState<number>(0);
  const [renderedPreview, setRenderedPreview] = useState<{
    front: PreviewSide;
    back: PreviewSide;
    css: string;
  } | null>(null);
  const { play: playSound } = usePreviewSound(resolveAudioRate(prefs));
  const frameRef = useRef<CardFrameHandle | null>(null);

  // Change notetype dialog in Edit Mode
  const [changeNtOpen, setChangeNtOpen] = useState(false);

  const applyStickyFromNotetype = useCallback(
    (nt: anki.Notetype) => {
      const ntId = anki.notetypeKey(nt.id);
      const nextPins: Record<number, boolean> = {};
      (nt.fields ?? []).forEach((f, idx) => {
        const ord = f.ord?.val ?? idx;
        const prefKey = `editor.sticky.${ntId}.${ord}`;
        if (typeof prefs[prefKey] === 'boolean') {
          nextPins[idx] = prefs[prefKey] as boolean;
        } else {
          nextPins[idx] = Boolean(f.config?.sticky);
        }
      });
      setPinnedFields(nextPins);
    },
    [prefs]
  );

  /** Every version of the open note that this screen tried to save. */
  const sentRef = useRef<AnkiTypes.notes.Note.$Properties[]>([]);
  /** An add whose reply was lost. The note may be stored. */
  const lostAddRef = useRef<{ since: number; deckId: number; payload: AnkiTypes.notes.Note.$Properties } | null>(null);
  /** The form is inert while saving, which drops the focus. */
  const focusAfterSaveRef = useRef<{ focus(): void } | null>(null);
  useEffect(() => {
    if (saving) return;
    const target = focusAfterSaveRef.current;
    focusAfterSaveRef.current = null;
    if (document.activeElement === document.body) target?.focus();
  }, [saving]);

  /** Puts the kept edits back into the open note. Nothing is stored until she saves. */
  const resumeDraft = async (kept: NoteDraft, base: { note: anki.Note; notetype: anki.Notetype }) => {
    try {
      let { note: target, notetype: type } = base;
      if (isAddMode && anki.notetypeKey(type.id) !== kept.notetypeId) {
        const id = anki.notetypeLong(kept.notetypeId);
        [type, target] = await Promise.all([anki.getNotetype(id), anki.newNote(id)]);
      }
      // A picture or sound on its way belongs to the note that is open now.
      if (media.busy) return;
      if (type !== base.notetype) {
        applyStickyFromNotetype(type);
        setPreviewOrd(0);
      }
      draft.adopt(kept.id);
      setNotetype(type);
      setNote(target);
      keptFieldsRef.current = isAddMode ? kept.fields.map((f) => f ?? '') : [];
      setFields((type.fields ?? []).map((_, idx) => kept.fields[idx] ?? target.fields?.[idx] ?? ''));
      setTags(kept.tags ?? target.tags ?? []);
      if (kept.deckId) setSelectedDeckId(kept.deckId);
      setDirty(true);
      setOffers(draftsFor(target, initialDeckId, kept.id));
    } catch {
      // The note type is gone. The text can still be copied.
      setOffers((prev) => prev.map((d) => (d.id === kept.id ? { ...d, notetypeId: '' } : d)));
    }
  };
  const resumeDraftRef = useRef(resumeDraft);
  resumeDraftRef.current = resumeDraft;

  const offerDrafts = useCallback((target: anki.Note, type: anki.Notetype, deckId: number) => {
    const found = draftsFor(target, deckId, draft.id.current);
    setOffers(found);
    const wanted = found.find((d) => isAsked(d.id));
    if (wanted && draftState(wanted, target, deckId) === 'ready') void resumeDraftRef.current(wanted, { note: target, notetype: type });
  }, [draft.id]);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setEmptyWarn(false);
    try {
      const [deckList, ntNames, ankiPrefs] = await Promise.all([
        anki.getDeckNames(false, true),
        anki.getNotetypeNames(),
        anki.getPreferences().catch(() => null),
      ]);
      setDecks(deckList);
      setNotetypeList(ntNames);
      setPasteStrips(Boolean(ankiPrefs?.editing?.pasteStripsFormatting));

      if (isAddMode) {
        const defaults = await anki.defaultsForAdding(defaultDeckId ?? 0);
        const prefDeck =
          typeof prefs['editor.lastDeckId'] === 'number'
            ? (prefs['editor.lastDeckId'] as number)
            : 0;
        const prefNt = anki.notetypeKey(prefs['editor.lastNotetypeId']);
        const addingDefaultsToCurrentDeck =
          ankiPrefs?.editing?.addingDefaultsToCurrentDeck !== false;

        const targetDeck = resolveInitialAddDeckId({
          defaultDeckId,
          addingDefaultsToCurrentDeck,
          backendDefaultDeckId: anki.toNumber(defaults.deckId),
          lastDeckId: prefDeck,
          availableDeckIds: deckList.map((d) => anki.toNumber(d.id)),
        });
        const targetNt =
          prefNt && ntNames.some((n) => anki.notetypeKey(n.id) === prefNt)
            ? anki.notetypeLong(prefNt)
            : defaults.notetypeId;

        const [loadedNt, blankNote] = await Promise.all([
          anki.getNotetype(targetNt),
          anki.newNote(targetNt),
        ]);
        setSelectedDeckId(targetDeck || 1);
        setInitialDeckId(targetDeck || 1);
        setNotetype(loadedNt);
        setNote(blankNote);
        setFields(
          (loadedNt.fields ?? []).map((_, idx) => blankNote.fields?.[idx] ?? '')
        );
        setTags(blankNote.tags ?? []);
        keptFieldsRef.current = [];
        applyStickyFromNotetype(loadedNt);
        setDirty(false);
        offerDrafts(blankNote, loadedNt, targetDeck || 1);
      } else {
        const [loadedNote, cids] = await Promise.all([
          anki.getNote(noteId!),
          anki.cardsOfNote(noteId!),
        ]);
        const loadedNt = await anki.getNotetype(loadedNote.notetypeId);
        let deckForNote = 1;
        if (cids.length > 0) {
          const firstCard = await anki.getCard(cids[0]);
          deckForNote = anki.toNumber(firstCard.deckId) || 1;
        }
        setCardIdsOfEditedNote(cids);
        setSelectedDeckId(deckForNote);
        setInitialDeckId(deckForNote);
        setNotetype(loadedNt);
        setNote(loadedNote);
        sentRef.current = [];
        keptFieldsRef.current = [];
        setFields(
          (loadedNt.fields ?? []).map((_, idx) => loadedNote.fields?.[idx] ?? '')
        );
        setTags(loadedNote.tags ?? []);
        setDirty(false);
        offerDrafts(loadedNote, loadedNt, deckForNote);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : '노트 편집기를 불러오지 못했습니다.'
      );
    } finally {
      setLoading(false);
    }
  }, [isAddMode, noteId, defaultDeckId, prefs, applyStickyFromNotetype, offerDrafts, setDirty]);

  useEffect(() => {
    void loadInitial();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, defaultDeckId]);

  // Open sheets (preview, discard confirm) take Android back first via SheetOrDialog;
  // this only guards leaving with unsaved edits.
  useEffect(() => {
    return registerBackHandler(() => {
      if (dirtyRef.current || media.busy) {
        stopWaiting();
        setDiscardDialogOpen(true);
        return true;
      }
      return false;
    });
  }, [registerBackHandler, media, stopWaiting]);

  useEffect(() => {
    setRecording(false);
    return () => {
      mic.dispose();
      stopWaiting();
      media.reset();
    };
  }, [mic, media, stopWaiting, noteId, defaultDeckId]);

  const isClozeNotetype =
    notetype?.config?.kind === anki.NotetypeKind.KIND_CLOZE;

  const currentNotePayload = useMemo<AnkiTypes.notes.Note.$Properties>(() => {
    return {
      id: note?.id ?? 0,
      guid: note?.guid ?? '',
      notetypeId: notetype?.id ?? note?.notetypeId ?? 0,
      mtimeSecs: note?.mtimeSecs ?? 0,
      usn: note?.usn ?? 0,
      fields,
      tags,
    };
  }, [note, notetype, fields, tags]);

  const currentNotePayloadRef = useRef(currentNotePayload);
  currentNotePayloadRef.current = currentNotePayload;
  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;
  const hasFields = fields.length > 0;
  const firstField = fields[0] ?? '';
  const fieldCheckKey = isClozeNotetype ? fields : firstField;

  // Live duplicate & cloze check (debounced 250ms). For non-cloze notes, only re-run when
  // fields[0] (the sort field) changes rather than on edits to sibling fields or tags.
  useEffect(() => {
    if (!notetype || !hasFields) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const payload = currentNotePayloadRef.current;
      const latestFields = fieldsRef.current;
      try {
        const [checkRes, clozeRes] = await Promise.all([
          anki.noteFieldsCheck(payload),
          isClozeNotetype
            ? anki.clozeNumbersInNote(payload).catch(() =>
                extractClozeNumsFallback(latestFields)
              )
            : Promise.resolve([] as number[]),
        ]);
        if (cancelled) return;
        setFieldCheckState(checkRes.state);
        if (isClozeNotetype) {
          setClozeNums(clozeRes);
        } else {
          setClozeNums([]);
        }
      } catch {
        if (!cancelled && isClozeNotetype) {
          setClozeNums(extractClozeNumsFallback(latestFields));
        }
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [notetype, hasFields, isClozeNotetype, fieldCheckKey]);

  // Live Card Preview rendering (debounced 200ms)
  useEffect(() => {
    if (!showPreview || !notetype || !notetype.templates?.length) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const tpl = isClozeNotetype
          ? notetype.templates[0]
          : notetype.templates[previewOrd] ?? notetype.templates[0];
        const cardOrd = isClozeNotetype
          ? Math.max(0, (clozeNums[previewOrd] ?? 1) - 1)
          : previewOrd;
        const res = await anki.renderUncommittedCard(
          currentNotePayload,
          cardOrd,
          tpl,
          true,
          false
        );
        const [front, back] = await Promise.all([
          loadPreviewSide(res.questionNodes, true),
          loadPreviewSide(res.answerNodes, false),
        ]);
        if (!cancelled) setRenderedPreview({ front, back, css: res.css ?? '' });
      } catch {
        // Ignore transient render error while editing
      }
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    showPreview,
    notetype,
    currentNotePayload,
    previewOrd,
    isClozeNotetype,
    clozeNums,
  ]);

  useEffect(() => {
    if (!showPreview || !renderedPreview || !frameRef.current) return;
    const qHtml = renderedPreview.front.html;
    const aHtml = renderedPreview.back.html;
    frameRef.current.render({
      side: previewSide,
      html: previewSide === 'question' ? qHtml : aHtml,
      preloadAnswerHtml: qHtml ? aHtml : undefined,
      css: (notetype?.config?.css ?? renderedPreview.css) as string,
      theme: resolvedTheme,
      fontScale,
      lineHeight,
      tapToFlip: true,
    });
  }, [
    showPreview,
    isWide,
    renderedPreview,
    previewSide,
    resolvedTheme,
    fontScale,
    lineHeight,
    notetype?.config?.css,
  ]);

  const handleSelectDeck = (did: number) => {
    setSelectedDeckId(did);
    setDirty(true);
    if (isAddMode) {
      void setPref('editor.lastDeckId', did).catch(() => undefined);
    }
  };

  const handleSwitchNotetypeInAddMode = async (ntid: string) => {
    if (!isAddMode) return;
    try {
      const [loadedNt, blank] = await Promise.all([
        anki.getNotetype(anki.notetypeLong(ntid)),
        anki.newNote(anki.notetypeLong(ntid)),
      ]);
      setNotetype(loadedNt);
      setNote(blank);
      const all = allFieldsRef.current();
      const count = loadedNt.fields?.length ?? 0;
      if (all.slice(count).some((f, i) => count + i < fields.length && !isFieldHtmlEmpty(f))) {
        showToast(copy['type.hidden']);
      }
      keptFieldsRef.current = all;
      setFields((loadedNt.fields ?? []).map((_, idx) => all[idx] ?? blank.fields?.[idx] ?? ''));
      setPreviewOrd(0);
      applyStickyFromNotetype(loadedNt);
      void setPref('editor.lastNotetypeId', ntid).catch(() => undefined);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '노트 유형을 바꾸지 못했습니다.',
        'error'
      );
    }
  };

  const notetypeRef = useRef(notetype);
  notetypeRef.current = notetype;
  const pinnedFieldsRef = useRef(pinnedFields);
  pinnedFieldsRef.current = pinnedFields;

  const handleTogglePin = useCallback(
    (idx: number) => {
      const nextVal = !pinnedFieldsRef.current[idx];
      setPinnedFields((prev) => ({ ...prev, [idx]: nextVal }));
      const nt = notetypeRef.current;
      if (nt) {
        const ntId = anki.notetypeKey(nt.id);
        const ord = nt.fields?.[idx]?.ord?.val ?? idx;
        void setPref(`editor.sticky.${ntId}.${ord}`, nextVal).catch(() => undefined);
      }
    },
    [setPref]
  );

  const handleToggleHtmlMode = useCallback((idx: number) => {
    setHtmlModes((prev) => ({ ...prev, [idx]: !prev[idx] }));
  }, []);

  const handleFieldFocus = useCallback((idx: number) => {
    setFocusedFieldIdx(idx);
  }, []);

  const handleFieldChange = useCallback(
    (idx: number, nextVal: string) => {
      // RichFieldInput only reports real content changes.
      if (idx === 0 && isFieldHtmlEmpty(nextVal)) setEmptyWarn(true);
      setFields((prev) => {
        if (prev[idx] === nextVal) return prev;
        const copy = [...prev];
        copy[idx] = nextVal;
        return copy;
      });
      setDirty(true);
    },
    [setDirty]
  );

  const fieldCount = notetype?.fields?.length ?? 0;
  const fieldRefCallbacks = useMemo(
    () =>
      Array.from(
        { length: fieldCount },
        (_, idx) => (el: RichFieldInputHandle | null) => {
          fieldRefs.current[idx] = el;
        }
      ),
    [fieldCount]
  );

  const handleInsertCloze = (sameNumber: boolean) => {
    const target = fieldRefs.current[focusedFieldIdx];
    if (!target) return;
    const nums = clozeNums.length > 0 ? clozeNums : extractClozeNumsFallback(fields);
    const maxNum = nums.length > 0 ? Math.max(...nums) : 0;
    const nextNum = sameNumber ? Math.max(1, maxNum) : maxNum + 1;
    target.insertCloze(nextNum);
  };

  /** Stores a picture or sound and puts it into the field that was in use when it was chosen. */
  const putMedia = async (name: string, file: Blob, sound: boolean, done: string, failed: string,
    idx = focusedFieldIdx, job = media.start()) => {
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      if (!job.current) return;
      const savedName = await anki.addMediaFile(name, data);
      if (!job.current) return;
      const field = fieldRefs.current[idx];
      field?.insertMediaHtml(sound ? `[sound:${savedName}]` : `<img src="${savedName}">`);
      job.done(Boolean(field));
      if (field) showToast(done, 'success');
    } catch (err) {
      if (!job.current) return;
      job.done(false);
      showToast(err instanceof Error ? err.message : failed, 'error');
    }
  };

  const handleImagePick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void putMedia(file.name, file, false, '이미지를 추가했습니다.', '이미지를 올리지 못했습니다.');
  };

  const handleAudioPick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void putMedia(file.name, file, true, '오디오를 추가했습니다.', '오디오를 올리지 못했습니다.');
  };

  const handleToggleRecord = async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      audioInputRef.current?.click();
      return;
    }

    await mic.toggle(setRecording, () => {
      recordingJobRef.current?.done(false);
      showToast('마이크 권한을 사용할 수 없어 파일 선택기를 엽니다.');
      audioInputRef.current?.click();
    }, () => {
      recordingJobRef.current?.done(false);
      showToast('녹음 저장에 실패했습니다.', 'error');
    }, () => {
      const targetFieldIdx = focusedFieldIdxRef.current;
      // The note waits for the sound from here on, not only from the end of the recording.
      const job = (recordingJobRef.current = media.start());
      return (blob) => void putMedia(`rec_${Date.now()}.${blob.type.includes('ogg') ? 'ogg' : 'webm'}`, blob, true,
        '녹음 파일을 추가했습니다.', '녹음 저장에 실패했습니다.', targetFieldIdx, job);
    });
  };

  /** Saves edits of an existing note (fields, tags, deck) over what is stored now. */
  const saveExistingNote = async (payload: AnkiTypes.notes.Note.$Properties) => {
    const stored = await anki.getNote(payload.id!);
    const next = applyEdits(note ?? payload, payload, stored, sentRef.current);
    sentRef.current.push(payload);
    await anki.updateNotes([next], false);
    if (selectedDeckId !== initialDeckId && cardIdsOfEditedNote.length > 0) {
      await anki.setDeck(cardIdsOfEditedNote, selectedDeckId);
      setInitialDeckId(selectedDeckId);
    }
  };

  /** Adds a note once, also when it is sent again after a lost reply. Returns the number of cards. */
  const addOnce = async (payload: AnkiTypes.notes.Note.$Properties) => {
    const lost = lostAddRef.current;
    if (lost && lost.deckId === selectedDeckId && sameNote(lost.payload, payload)) {
      const query = await anki.buildSearchString({
        dupe: { notetypeId: payload.notetypeId, firstField: payload.fields?.[0] ?? '' },
      });
      // A note's id is the time it was made.
      for (const id of (await anki.searchNotes(query)).filter(id => id >= lost.since)) {
        if (!sameNote(await anki.getNote(id), payload)) continue;
        lostAddRef.current = null;
        return (await anki.cardsOfNote(id)).length;
      }
    }
    const since = lost?.since ?? Date.now();
    try {
      const res = await anki.addNote(payload, selectedDeckId);
      lostAddRef.current = null;
      return res.changes?.count ?? 1;
    } catch (err) {
      if (!(err instanceof anki.AnkiError)) lostAddRef.current = { since, deckId: selectedDeckId, payload };
      throw err;
    }
  };

  const handleSubmit = async (opts?: SubmitOptions) => {
    if (!notetype || saving || mediaWaitRef.current) return;
    if (media.busy) {
      const wait = (mediaWaitRef.current = {});
      setMediaWaiting(true);
      if (recording) void handleToggleRecord();
      const inserted = await media.settled();
      if (mediaWaitRef.current !== wait) return;
      stopWaiting();
      // Continue once the inserted text is part of the note.
      if (inserted) setSubmitNow({ opts });
      return;
    }
    const draftId = draft.id.current;
    // Commit a tag still being typed (e.g. Ctrl+Enter / Ctrl+S without leaving the tag box).
    const flushedTags = tagInputRef.current?.flush() ?? tags;
    const payload: AnkiTypes.notes.Note.$Properties = { ...currentNotePayload, tags: flushedTags };
    // The form takes no input while saving, so nothing typed late is lost with it.
    focusAfterSaveRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSaving(true);
    try {
      // Validate in BOTH Add Mode and Edit Mode: block empty first field and stray cloze
      // syntax; ask before saving a cloze note without any cloze.
      const check = await anki.noteFieldsCheck(payload);
      if (check.state === anki.NoteFieldsState.EMPTY) {
        showToast(
          isAddMode
            ? '첫 번째 필드가 비어 있어 추가할 수 없습니다.'
            : '첫 번째 필드가 비어 있어 저장할 수 없습니다.',
          'error'
        );
        setFieldCheckState(check.state);
        setEmptyWarn(true);
        focusAfterSaveRef.current = fieldRefs.current[0];
        return;
      }
      if (check.state === anki.NoteFieldsState.NOTETYPE_NOT_CLOZE) {
        showToast('빈칸 노트 유형이 아니면 빈칸 문법({{c1::...}})을 쓸 수 없습니다.', 'error');
        return;
      }
      if (check.state === anki.NoteFieldsState.FIELD_NOT_CLOZE) {
        showToast('빈칸 문법은 빈칸용 필드에서만 쓸 수 있습니다.', 'error');
        return;
      }
      if (check.state === anki.NoteFieldsState.MISSING_CLOZE && !opts?.confirmedMissingCloze) {
        pendingExitAfterSaveRef.current = Boolean(opts?.exitAfterSave);
        setMissingClozeConfirmOpen(true);
        return;
      }

      if (isAddMode) {
        // Asked for first: once the note is added, nothing may fail and leave its text in the form.
        const blank = opts?.exitAfterSave ? null : await anki.newNote(notetype.id);
        const createdCount = await addOnce(payload);
        clearDraft(draftId);
        setDirty(false);
        bumpCollection();
        showToast(`노트가 추가되었습니다 (카드 ${createdCount}장).`, 'success');

        if (!blank) {
          goBack('#/decks', { force: true });
          return;
        }

        setNote(blank);
        setEmptyWarn(false);
        setFields((prev) =>
          (notetype.fields ?? []).map((_, idx) =>
            pinnedFields[idx] ? prev[idx] ?? '' : ''
          )
        );
        keptFieldsRef.current = [];
        setFocusedFieldIdx(0);
        window.setTimeout(() => fieldRefs.current[0]?.focus(), 30);
      } else {
        await saveExistingNote(payload);
        clearDraft(draftId);
        bumpCollection();
        setDirty(false);
        showToast('노트를 저장했습니다.', 'success');
        goBack('#/browse', { force: true });
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '노트를 저장하지 못했습니다.',
        'error'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitRef = useRef(handleSubmit);
  handleSubmitRef.current = handleSubmit;
  useEffect(() => {
    if (!submitNow) return;
    setSubmitNow(null);
    void handleSubmitRef.current(submitNow.opts);
  }, [submitNow]);
  const handleInsertClozeRef = useRef(handleInsertCloze);
  handleInsertClozeRef.current = handleInsertCloze;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasOpenModal()) return;
      if (e.isComposing) return;
      const hasMod = e.ctrlKey || e.metaKey;
      if (hasMod && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
        e.preventDefault();
        void handleSubmitRef.current();
        return;
      }
      if (hasMod && e.shiftKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        handleInsertClozeRef.current(e.altKey);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  /** Saves pending edits before the note type change reloads the note. */
  const saveBeforeNotetypeChange = async () => {
    if (!dirtyRef.current) return;
    const flushedTags = tagInputRef.current?.flush() ?? tags;
    await saveExistingNote({ ...currentNotePayload, tags: flushedTags });
    setDirty(false);
  };

  const handleShowDuplicates = async () => {
    if (!notetype) return;
    try {
      const q = await anki.buildSearchString({
        dupe: { notetypeId: notetype.id, firstField: fields[0] ?? '' },
      });
      const target = `#/browse?q=${encodeURIComponent(q)}`;
      if (dirtyRef.current || media.busy) {
        // Leaving drops the typed note: ask first, like the back button does.
        leaveTargetRef.current = target;
        setDiscardDialogOpen(true);
        return;
      }
      navigate(target);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '중복 노트를 찾지 못했습니다.', 'error');
    }
  };

  const fieldCheckBanner = fieldWarning(fieldCheckState, emptyWarn);

  const previewTabs = useMemo(() => {
    if (!notetype) return [];
    if (isClozeNotetype) {
      const list = clozeNums.length > 0 ? clozeNums : [1];
      return list.map((n, idx) => ({ idx, label: `빈칸 ${n}` }));
    }
    return (notetype.templates ?? []).map((t, idx) => ({
      idx,
      label: t.name || `카드 ${idx + 1}`,
    }));
  }, [notetype, isClozeNotetype, clozeNums]);

  if (loading) {
    return (
      <div className="amgi-editor-root">
        <LoadingState fill label="편집기를 불러오는 중…" />
      </div>
    );
  }

  if (loadError || !notetype) {
    return (
      <div className="amgi-editor-root is-padded">
        <ErrorState
          title="편집기를 열 수 없습니다"
          message={loadError ?? '노트 유형 정보를 찾지 못했습니다.'}
          onRetry={() => void loadInitial()}
        />
      </div>
    );
  }

  const previewBody = (
    <div className="amgi-preview-content">
      <div className="amgi-editor-preview-bar">
        <div className="amgi-seg" role="tablist" aria-label="앞뒷면 전환">
          <button
            type="button"
            role="tab"
            aria-selected={previewSide === 'question'}
            className={`amgi-seg-item ${previewSide === 'question' ? 'is-active' : ''}`.trim()}
            onClick={() => setPreviewSide('question')}
          >
            앞면
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={previewSide === 'answer'}
            className={`amgi-seg-item ${previewSide === 'answer' ? 'is-active' : ''}`.trim()}
            onClick={() => setPreviewSide('answer')}
          >
            뒷면
          </button>
        </div>

        {previewTabs.length > 1 && (
          <div className="amgi-chip-wrap">
            {previewTabs.map((tab) => (
              <button
                key={tab.idx}
                type="button"
                className="amgi-chip"
                aria-pressed={previewOrd === tab.idx}
                onClick={() => setPreviewOrd(tab.idx)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="amgi-card amgi-preview-frame-box is-tall">
        <CardFrame
          ref={frameRef}
          theme={resolvedTheme}
          fontScale={fontScale}
          lineHeight={lineHeight}
          title="노트 카드 미리보기"
          onCardTap={() =>
            setPreviewSide((s) => (s === 'question' ? 'answer' : 'question'))
          }
          onPlaySound={(tag) =>
            playSound(
              renderedPreview
                ? previewSoundUrl(tag, renderedPreview.front, renderedPreview.back)
                : null
            )
          }
        />
      </div>
    </div>
  );

  return (
    <div className="amgi-editor-root" data-testid="note-editor-view">
      <header className="amgi-topbar has-back">
        <div className="amgi-topbar-left">
          <button
            type="button"
            className="amgi-btn amgi-btn-ghost amgi-btn-icon"
            aria-label="뒤로 가기"
            onClick={() => goBack(isAddMode ? '#/decks' : '#/browse')}
          >
            <IconArrowLeft size={20} />
          </button>
          <h1 className="amgi-topbar-title">
            {isAddMode ? '노트 추가' : '노트 편집'}
          </h1>
        </div>

        <div className="amgi-topbar-right amgi-topbar-actions">
          <button
            type="button"
            className={`amgi-btn amgi-btn-secondary amgi-btn-sm amgi-topbar-shrink ${
              showPreview ? 'active' : ''
            }`}
            onClick={() => setShowPreview((v) => !v)}
          >
            <IconEye size={16} />
            <span>미리보기</span>
          </button>
          <button
            type="button"
            disabled={saving || mediaWaiting}
            className="amgi-btn amgi-btn-primary amgi-btn-sm"
            onClick={() => void handleSubmit()}
          >
            <IconCheck size={16} />
            <span>{mediaWaiting ? copy['media.busy'] : saving ? '처리 중...' : isAddMode ? '추가' : '저장'}</span>
          </button>
        </div>
      </header>

      <div
        className={`amgi-editor-workspace ${
          isWide && showPreview ? 'with-preview' : ''
        }`.trim()}
      >
        <div className="amgi-editor-form-pane" inert={saving}>
          {offers[0] && note && (
            <DraftBanner
              draft={offers[0]}
              changed={!offers[0].notetypeId || draftState(offers[0], note, initialDeckId) === 'changed'}
              busy={mediaBusy}
              onResume={() => void resumeDraft(offers[0], { note, notetype })}
              onDrop={() => {
                clearDraft(offers[0].id);
                setOffers((prev) => prev.slice(1));
              }}
            />
          )}

          {/* Deck & NoteType Pickers */}
          <div className="amgi-editor-pickers">
            <div className="amgi-editor-picker-box">
              <label htmlFor="note-deck-select" className="amgi-editor-picker-label">
                덱
              </label>
              <select
                id="note-deck-select"
                className="amgi-select"
                value={selectedDeckId}
                onChange={(e) => handleSelectDeck(Number(e.target.value))}
              >
                {decks.map((d) => {
                  const id = anki.toNumber(d.id);
                  return (
                    <option key={id} value={id}>
                      {d.name}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="amgi-editor-picker-box">
              <label htmlFor="note-type-select" className="amgi-editor-picker-label">
                노트 유형
              </label>
              {isAddMode ? (
                <select
                  id="note-type-select"
                  className="amgi-select"
                  value={anki.notetypeKey(notetype.id)}
                  disabled={mediaBusy}
                  onChange={(e) =>
                    void handleSwitchNotetypeInAddMode(e.target.value)
                  }
                >
                  {notetypeList.map((nt) => {
                    const id = anki.notetypeKey(nt.id);
                    return (
                      <option key={id} value={id}>
                        {nt.name}
                      </option>
                    );
                  })}
                </select>
              ) : (
                <div className="amgi-editor-nt-row">
                  <input
                    id="note-type-select"
                    type="text"
                    className="amgi-input"
                    readOnly
                    value={notetype.name}
                  />
                  <button
                    type="button"
                    className="amgi-btn amgi-btn-secondary amgi-btn-sm"
                    disabled={mediaBusy}
                    onClick={() => setChangeNtOpen(true)}
                  >
                    변경...
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Sticky Formatting Toolbar */}
          <div className="amgi-rich-toolbar-wrap">
            <div className="amgi-rich-toolbar" role="toolbar" aria-label="서식 도구 모음">
              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                aria-label="실행 취소"
                title="실행 취소 (Ctrl+Z)"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  fieldRefs.current[focusedFieldIdx]?.execFormat('undo');
                }}
              >
                <IconUndo size={17} />
              </button>

              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                aria-label="다시 실행"
                title="다시 실행 (Ctrl+Shift+Z)"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  fieldRefs.current[focusedFieldIdx]?.execFormat('redo');
                }}
              >
                <IconRedo size={17} />
              </button>

              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                aria-label="굵게"
                title="굵게 (Ctrl+B)"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  fieldRefs.current[focusedFieldIdx]?.execFormat('bold');
                }}
              >
                <strong>B</strong>
              </button>

              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                aria-label="기울임"
                title="기울임 (Ctrl+I)"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  fieldRefs.current[focusedFieldIdx]?.execFormat('italic');
                }}
              >
                <em>I</em>
              </button>

              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                aria-label="밑줄"
                title="밑줄 (Ctrl+U)"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  fieldRefs.current[focusedFieldIdx]?.execFormat('underline');
                }}
              >
                <u>U</u>
              </button>

              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                aria-label="빈칸 추가 (새 번호)"
                title={
                  isClozeNotetype
                    ? '새 번호 빈칸 만들기 (Ctrl+Shift+C)'
                    : '빈칸 문법 {{c1::...}} 삽입 (빈칸 유형에서 동작)'
                }
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleInsertCloze(false)}
              >
                <span>[...]</span>
              </button>

              <button
                type="button"
                className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                aria-label="이미지 첨부"
                title="이미지 첨부"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => imageInputRef.current?.click()}
              >
                <IconImage size={18} />
              </button>

              <button
                type="button"
                className={`amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn amgi-rich-tool-more ${moreToolsOpen || colorPaletteOpen || recording ? 'active' : ''}`}
                aria-label="서식 도구 더보기"
                aria-expanded={moreToolsOpen}
                title="색상 · 수식 · 오디오 · 추가 서식"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  toolbarToggledRef.current = true;
                  const next = !moreToolsOpen;
                  setMoreToolsOpen(next);
                  if (!next) setColorPaletteOpen(false);
                  void setPref('editor.toolbarExpanded', next).catch(() => undefined);
                }}
              >
                <span>{moreToolsOpen ? '접기' : '더보기'}</span>
              </button>
            </div>

            {moreToolsOpen && (
              <div className="amgi-rich-toolbar-extra" role="toolbar" aria-label="추가 서식 도구">
                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                  aria-label="취소선"
                  title="취소선"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    fieldRefs.current[focusedFieldIdx]?.execFormat('strikeThrough');
                  }}
                >
                  <s>S</s>
                </button>

                <button
                  type="button"
                  className={`amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn ${colorPaletteOpen ? 'active' : ''}`}
                  aria-label="글자 색상"
                  aria-expanded={colorPaletteOpen}
                  title="글자 색상"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setColorPaletteOpen((v) => !v)}
                >
                  <span>가▾</span>
                </button>

                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                  aria-label="같은 번호 빈칸 추가"
                  title="같은 번호로 빈칸 추가 (Ctrl+Shift+Alt+C)"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleInsertCloze(true)}
                >
                  <span>[...+]</span>
                </button>

                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                  aria-label="위 첨자"
                  title="위 첨자"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    fieldRefs.current[focusedFieldIdx]?.execFormat('superscript');
                  }}
                >
                  <span>
                    x<sup>2</sup>
                  </span>
                </button>

                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                  aria-label="아래 첨자"
                  title="아래 첨자"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    fieldRefs.current[focusedFieldIdx]?.execFormat('subscript');
                  }}
                >
                  <span>
                    x<sub>2</sub>
                  </span>
                </button>

                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                  aria-label="글머리 기호 목록"
                  title="글머리 기호 목록"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    fieldRefs.current[focusedFieldIdx]?.execFormat('insertUnorderedList');
                  }}
                >
                  <span>• 목록</span>
                </button>

                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                  aria-label="수식 (MathJax)"
                  title="인라인 수식 \( ... \) 삽입"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    fieldRefs.current[focusedFieldIdx]?.insertMathJax();
                  }}
                >
                  <span>∑</span>
                </button>

                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                  aria-label="서식 지우기"
                  title="선택 영역 서식 지우기"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    fieldRefs.current[focusedFieldIdx]?.execFormat('removeFormat');
                  }}
                >
                  <span>Tx</span>
                </button>

                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn"
                  aria-label="오디오 첨부"
                  title="오디오 파일 첨부"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => audioInputRef.current?.click()}
                >
                  <IconVolume size={18} />
                </button>

                <button
                  type="button"
                  className={`amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn ${recording ? 'active' : ''}`}
                  aria-label={recording ? '녹음 중지' : '음성 녹음'}
                  title={recording ? '녹음 중지' : '음성 녹음'}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleToggleRecord()}
                >
                  <span>{recording ? '중지' : '녹음'}</span>
                </button>

                <button
                  type="button"
                  className={`amgi-btn amgi-btn-secondary amgi-btn-sm amgi-rich-tool-btn ${
                    htmlModes[focusedFieldIdx] ? 'active' : ''
                  }`}
                  aria-label="HTML 소스 보기 전환"
                  title="HTML 소스 전환"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() =>
                    setHtmlModes((prev) => ({
                      ...prev,
                      [focusedFieldIdx]: !prev[focusedFieldIdx],
                    }))
                  }
                >
                  <IconCode size={17} />
                </button>
              </div>
            )}

            {colorPaletteOpen && (
              <div className="amgi-color-palette" role="group" aria-label="글자 색상 선택">
                {COLOR_SWATCHES.map((swatch) => (
                  <button
                    key={swatch.hex}
                    type="button"
                    className="amgi-color-swatch"
                    style={{ background: swatch.hex }}
                    aria-label={`글자 색상: ${swatch.label}`}
                    title={swatch.label}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      fieldRefs.current[focusedFieldIdx]?.execFormat('foreColor', swatch.hex);
                      setColorPaletteOpen(false);
                    }}
                  />
                ))}
                <button
                  type="button"
                  className="amgi-btn amgi-btn-secondary amgi-btn-sm"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    fieldRefs.current[focusedFieldIdx]?.execFormat('foreColor', '');
                    setColorPaletteOpen(false);
                  }}
                >
                  색상 지우기
                </button>
              </div>
            )}

            {recording && (
              <div className="amgi-recording-bar" role="status" aria-live="polite">
                <span className="amgi-recording-status">
                  <span className="amgi-recording-dot" aria-hidden="true" />
                  <span className="amgi-recording-text tabular">
                    녹음 중 {formatRecordingDuration(recordingSecs)}
                  </span>
                </span>
                <button
                  type="button"
                  className="amgi-btn amgi-btn-danger amgi-btn-sm"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handleToggleRecord()}
                >
                  녹음 중지
                </button>
              </div>
            )}
          </div>

          {/* Hidden Media File Inputs */}
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => void handleImagePick(e)}
          />
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*"
            hidden
            onChange={(e) => void handleAudioPick(e)}
          />

          {/* Field Editors */}
          {(notetype.fields ?? []).map((f, idx) => (
            <div key={f.ord?.val ?? idx} className="amgi-editor-field-slot">
              <RichFieldInput
                ref={fieldRefCallbacks[idx]}
                index={idx}
                label={f.name || `필드 ${idx + 1}`}
                value={fields[idx] ?? ''}
                htmlMode={Boolean(htmlModes[idx])}
                onToggleHtmlMode={handleToggleHtmlMode}
                showPin={isAddMode}
                pinned={Boolean(pinnedFields[idx])}
                onTogglePin={handleTogglePin}
                focused={focusedFieldIdx === idx}
                rtl={Boolean(f.config?.rtl)}
                plainText={Boolean(f.config?.plainText)}
                fontSize={f.config?.fontSize ?? undefined}
                pasteStripsFormatting={pasteStrips}
                onFocus={handleFieldFocus}
                onChange={handleFieldChange}
                startMedia={media.start}
              />

              {idx === 0 && fieldCheckBanner && (
                <div className="amgi-field-check-banner" role="status">
                  <span>{fieldCheckBanner.text}</span>
                  {fieldCheckBanner.canSearchDupes && (
                    <button
                      type="button"
                      className="amgi-btn amgi-btn-secondary amgi-btn-sm"
                      onClick={() => void handleShowDuplicates()}
                    >
                      브라우저에서 보기
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}

          {/* Tag Chip Input */}
          <TagChipInput
            ref={tagInputRef}
            tags={tags}
            showClearAll={isAddMode}
            onChange={(next) => {
              setTags(next);
              setDirty(true);
            }}
          />
        </div>

        {/* Wide Right Preview Pane */}
        {isWide && showPreview && (
          <aside className="amgi-editor-preview-pane" aria-label="카드 실시간 미리보기">
            {previewBody}
          </aside>
        )}
      </div>

      {/* Mobile Preview Sheet */}
      {!isWide && (
        <SheetOrDialog
          open={showPreview}
          onClose={() => setShowPreview(false)}
          title="카드 미리보기"
          maxWidth={680}
        >
          <div className="amgi-preview-sheet-body">
            {previewBody}
          </div>
        </SheetOrDialog>
      )}

      {/* Discard Unsaved Changes Confirm */}
      <SheetOrDialog
        open={discardDialogOpen}
        onClose={() => {
          leaveTargetRef.current = null;
          setDiscardDialogOpen(false);
        }}
        title="수정 내용 확인"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              onClick={() => {
                leaveTargetRef.current = null;
                setDiscardDialogOpen(false);
              }}
            >
              계속 편집
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-danger"
              onClick={() => {
                const target = leaveTargetRef.current;
                leaveTargetRef.current = null;
                setDiscardDialogOpen(false);
                setDirty(false);
                if (target) navigate(target);
                else goBack(isAddMode ? '#/decks' : '#/browse', { force: true });
              }}
            >
              버리고 나가기
            </button>
            <button
              type="button"
              disabled={saving}
              className="amgi-btn amgi-btn-primary"
              onClick={() => {
                leaveTargetRef.current = null;
                setDiscardDialogOpen(false);
                void handleSubmit({ exitAfterSave: true });
              }}
            >
              저장 후 나가기
            </button>
          </>
        }
      >
        <p className="amgi-prose amgi-sheet-text">
          저장하지 않은 수정 내용이 있습니다. 저장하고 나갈까요, 아니면 버릴까요?
        </p>
      </SheetOrDialog>

      {/* Missing cloze confirm (Anki desktop asks the same) */}
      <SheetOrDialog
        open={missingClozeConfirmOpen}
        onClose={() => setMissingClozeConfirmOpen(false)}
        title="빈칸 없음"
        footer={
          <>
            <button
              type="button"
              className="amgi-btn amgi-btn-secondary"
              onClick={() => setMissingClozeConfirmOpen(false)}
            >
              계속 편집
            </button>
            <button
              type="button"
              className="amgi-btn amgi-btn-primary"
              onClick={() => {
                setMissingClozeConfirmOpen(false);
                const exitAfterSave = pendingExitAfterSaveRef.current;
                pendingExitAfterSaveRef.current = false;
                void handleSubmit({ confirmedMissingCloze: true, exitAfterSave });
              }}
            >
              {isAddMode ? '그래도 추가' : '그래도 저장'}
            </button>
          </>
        }
      >
        <p className="amgi-prose amgi-sheet-text">
          빈칸 노트 유형인데 빈칸({'{{c1::...}}'})이 하나도 없습니다. 그래도{' '}
          {isAddMode ? '추가할까요?' : '저장할까요?'}
        </p>
      </SheetOrDialog>

      {/* Change Notetype in Edit Mode */}
      {!isAddMode && note && (
        <ChangeNotetypeDialog
          open={changeNtOpen}
          onClose={() => setChangeNtOpen(false)}
          noteIds={[anki.toNumber(note.id)]}
          oldNotetypeId={anki.notetypeKey(notetype.id)}
          notice={dirty ? '저장하지 않은 수정 내용은 노트 유형을 바꾸기 전에 먼저 저장됩니다.' : undefined}
          beforeChange={saveBeforeNotetypeChange}
          onChanged={() => {
            setChangeNtOpen(false);
            bumpCollection();
            void loadInitial();
          }}
        />
      )}
    </div>
  );
};
