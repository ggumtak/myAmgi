import { useCallback, useRef, useState } from 'react';
import * as host from '../../host';
import { importOutcome, type ImportFileOutcome } from '../../importFile';
import { SheetOrDialog } from '../../ui';

export interface ImportProgressState {
  fileName: string;
  size: number;
  stage: 'upload' | 'prepare';
  /** Bytes already here, when known. */
  loaded?: number;
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)}GB`;
}

/** Korean message for a failed upload/import; network errors from fetch are English. */
export function importErrorMessage(err: unknown): string {
  if (err instanceof host.HostApiError && err.message) return err.message;
  if (err instanceof TypeError) {
    return '파일을 올리는 중 연결이 끊어졌습니다. 다시 시도해 주세요.';
  }
  if (err instanceof Error && /[가-힣]/.test(err.message)) return err.message;
  return '파일을 가져오지 못했습니다.';
}

/**
 * Blocking progress sheet shown while a picked file is uploaded to the host and handed
 * to the importer. Large `.apkg` files can take minutes; the menu that started the
 * import has already closed, so this is the only feedback.
 */
export function ImportProgressSheet({ state, onCancel }: { state: ImportProgressState | null; onCancel?: () => void }) {
  const size = state ? formatSize(state.size) : '';
  const loaded = state?.stage === 'upload' && state.size > 0 ? state.loaded : undefined;
  return (
    <SheetOrDialog
      open={state !== null}
      onClose={() => onCancel?.()}
      dismissible={!!onCancel}
      footer={onCancel && (
        <button type="button" className="amgi-btn amgi-btn-secondary" onClick={onCancel}>
          취소
        </button>
      )}
      title={state?.stage === 'prepare' ? '가져오기 준비 중' : '파일 올리는 중'}
      subtitle={state ? `${state.fileName}${size ? ` · ${size}` : ''}` : undefined}
    >
      <div className="amgi-import-progress" role="status" aria-live="polite">
        <span className="amgi-import-progress-bar" aria-hidden="true">
          <span
            className={`amgi-import-progress-bar-fill ${loaded === undefined ? '' : 'is-known'}`}
            style={loaded === undefined ? undefined : { width: `${Math.min(100, (loaded / state!.size) * 100)}%` }}
          />
        </span>
        {!!loaded && <p className="amgi-prose amgi-sheet-text" aria-live="off">{formatSize(loaded)} / {size} 옮기는 중</p>}
        <p className="amgi-prose amgi-sheet-text">
          {state?.stage === 'prepare'
            ? '파일 내용을 확인하고 있습니다.'
            : '파일을 앱으로 옮기고 있습니다. 큰 파일은 몇 분 걸릴 수 있으니 화면을 닫지 마세요.'}
        </p>
      </div>
    </SheetOrDialog>
  );
}

/**
 * Uploads `file` and asks the host how to import it, with a progress state for
 * `ImportProgressSheet`. Throws on failure (use `importErrorMessage`).
 */
export function useFileImport() {
  const [progress, setProgress] = useState<ImportProgressState | null>(null);
  const busyRef = useRef(false);

  const run = useCallback(async (file: File): Promise<ImportFileOutcome> => {
    if (busyRef.current) return { kind: 'none' };
    busyRef.current = true;
    setProgress({ fileName: file.name, size: file.size, stage: 'upload' });
    try {
      const uploaded = await host.uploadHostFile(file, file.name);
      setProgress({ fileName: file.name, size: file.size, stage: 'prepare' });
      return await importOutcome(uploaded.path, file.name);
    } finally {
      busyRef.current = false;
      setProgress(null);
    }
  }, []);

  return { progress, busy: progress !== null, run };
}
