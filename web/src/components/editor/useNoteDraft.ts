import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { useApp } from '../../context/AppContext';
import { copy } from '../../copy/edits';
import { useToast } from '../../ui';
import { listDrafts, markTold, newDraftId, removeDraft, saveDraft, type DraftContent } from './noteDraft';

const WRITE_AFTER_MS = 400;

/** A draft she asked for outside the editor. The editor takes it back without asking again. */
let asked: string | null = null;
export const isAsked = (id: string) => asked === id && ((asked = null), true);

function useKeptToast() {
  const { navigate } = useApp();
  const { showToast } = useToast();
  return useCallback((id: string, noteId: number) => {
    showToast(copy['draft.kept'], 'info', {
      label: copy['draft.resume'],
      onClick: () => {
        asked = id;
        navigate(noteId ? `#/note/${noteId}` : '#/note/new');
      },
    });
  }, [navigate, showToast]);
}

/** Once per draft: the app was closed or stopped in the middle of a note. */
export function useDraftNotice() {
  const tell = useKeptToast();
  useEffect(() => {
    if (window.location.hash.startsWith('#/note/')) return;
    const draft = listDrafts().find(d => !d.told);
    if (!draft) return;
    markTold(draft);
    tell(draft.id, draft.noteId);
  }, [tell]);
}

/**
 * Keeps what is unsaved in the editor on this device while `dirtyRef` is set.
 * `route` changes when the editor is pointed at another note.
 */
export function useNoteDraft(route: string, dirtyRef: RefObject<boolean>, content: () => DraftContent | null, edited: unknown[]) {
  const tell = useKeptToast();
  const id = useRef('');
  if (!id.current) id.current = newDraftId();
  const latest = useRef(content);
  latest.current = content;
  const timer = useRef(0);

  const write = useCallback((told?: boolean) => {
    window.clearTimeout(timer.current);
    timer.current = 0;
    return dirtyRef.current && saveDraft(id.current, latest.current(), Date.now(), told);
  }, [dirtyRef]);

  useEffect(() => {
    if (dirtyRef.current && !timer.current) timer.current = window.setTimeout(write, WRITE_AFTER_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, edited);

  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') write(); };
    const onPageHide = () => write();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [write]);

  // Leaving without having been asked, for example because a file was opened.
  useEffect(() => () => {
    const content = latest.current();
    if (write(true) && content) tell(id.current, content.noteId);
    window.clearTimeout(timer.current);
    timer.current = 0;
    dirtyRef.current = false;
    id.current = newDraftId();
  }, [route, write, tell, dirtyRef]);

  return {
    id,
    /** The content is saved or deliberately discarded. */
    clear: useCallback((draftId = id.current) => {
      if (draftId === id.current) {
        window.clearTimeout(timer.current);
        timer.current = 0;
      }
      removeDraft(draftId);
    }, []),
    /** Continue the given draft. What is unsaved now becomes a draft of its own. */
    adopt: useCallback((draftId: string) => {
      write();
      id.current = draftId;
    }, [write]),
  };
}
