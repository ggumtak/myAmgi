import { copyText } from '../../clipboard';
import { copy } from '../../copy/edits';
import { useToast } from '../../ui';
import { draftText, draftWhen, type NoteDraft } from './noteDraft';

export function DraftBanner({ draft, changed, busy, onResume, onDrop }: {
  draft: NoteDraft;
  /** The note is no longer the one that was edited. */
  changed: boolean;
  /** A picture or sound is on its way into the note that is open now. */
  busy: boolean;
  onResume: () => void;
  onDrop: () => void;
}) {
  const { showToast } = useToast();
  const text = changed ? copy['draft.changed'] : copy[draft.noteId ? 'draft.edit' : 'draft.new'](draftWhen(draft.at));
  return (
    <div className="amgi-field-check-banner" role="status">
      <span>
        {text}
        {draft.partial && ` ${copy['draft.partial']}`}
      </span>
      <span className="amgi-draft-actions">
        <button type="button" className="amgi-btn amgi-btn-secondary amgi-btn-sm" onClick={onDrop}>
          {copy['draft.drop']}
        </button>
        <button
          type="button"
          className="amgi-btn amgi-btn-primary amgi-btn-sm"
          disabled={busy && !changed}
          onClick={changed ? () => void copyText(draftText(draft)).then(
            () => showToast(copy['draft.copied'], 'success'),
            (err) => showToast(err instanceof Error ? err.message : String(err), 'error')
          ) : onResume}
        >
          {copy[changed ? 'draft.copy' : 'draft.resume']}
        </button>
      </span>
    </div>
  );
}
