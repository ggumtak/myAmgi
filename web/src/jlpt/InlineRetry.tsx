export const retryLabel = '다시 시도';

export function InlineRetry({ message, retry }: { message?: string; retry: () => void }) {
  return (
    <div className="jlpt-line jlpt-muted jlpt-retry">
      {message && <span role="status">{message}</span>}
      <button type="button" className="amgi-btn amgi-btn-secondary" onClick={retry}>{retryLabel}</button>
    </div>
  );
}
