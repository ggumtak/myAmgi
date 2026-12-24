import { useState } from 'react';
import { buildErrorReport, copyText } from '../clipboard';
import { copy } from '../copy/remaining';
import { IconCheck, IconCopy, IconRefresh, IconShield } from './Icons';
import { noReply } from './noReply';

export interface ErrorStateProps {
  title?: string;
  message: string;
  /** Goes into the copied report. Shown on screen only with `showLog`. */
  errorLog?: string;
  showLog?: boolean;
  onRetry?: () => void;
  retryLabel?: string;
}

export function ErrorState({
  title = '문제가 발생했습니다',
  message,
  errorLog,
  showLog = false,
  onRetry,
  retryLabel = '다시 시도',
}: ErrorStateProps) {
  const [copyState, setCopyState] = useState<'idle' | 'busy' | 'copied' | 'failed'>('idle');

  const handleCopy = async () => {
    if (copyState === 'busy') return;
    setCopyState('busy');
    try {
      const payload = await buildErrorReport({ title, message, errorLog });
      await copyText(payload);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
    window.setTimeout(() => setCopyState('idle'), 2000);
  };

  return (
    <div className="amgi-error-card" role="alert">
      <span className="amgi-error-icon" aria-hidden="true">
        <IconShield size={34} />
      </span>
      <h2 className="amgi-error-head">{title}</h2>
      <p className="amgi-error-msg">{noReply(message) ? copy['read.timeout'] : message}</p>
      {showLog && errorLog && <pre className="amgi-error-detail">{errorLog}</pre>}
      <div className="amgi-error-actions">
        {onRetry && (
          <button
            type="button"
            className="amgi-btn amgi-btn-primary amgi-btn-block"
            onClick={onRetry}
          >
            <IconRefresh size={18} />
            <span>{retryLabel}</span>
          </button>
        )}
        <button
          type="button"
          className="amgi-btn amgi-btn-secondary amgi-btn-block"
          disabled={copyState === 'busy'}
          onClick={() => void handleCopy()}
        >
          {copyState === 'copied' ? <IconCheck size={18} /> : <IconCopy size={18} />}
          <span>
            {copyState === 'copied'
              ? '복사됨'
              : copyState === 'failed'
                ? '복사하지 못했습니다'
                : copyState === 'busy'
                  ? '복사 중...'
                  : '오류 로그 복사'}
          </span>
        </button>
      </div>
    </div>
  );
}
