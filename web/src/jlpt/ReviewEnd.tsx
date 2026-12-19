import { useEffect, useState } from 'react';
import { studyPath } from '../components/study/studyPath';
import { useApp } from '../context/AppContext';
import { EmptyState } from '../ui';
import { nextReview } from './data';

export default function ReviewEnd({ deckId, atNew, leave, wait }: {
  deckId: number; wait?: string; atNew: boolean; leave: () => void;
}) {
  const { navigate, collectionVersion } = useApp();
  const [result, setResult] = useState<Awaited<ReturnType<typeof nextReview>> | null>();
  const [request, retry] = useState(0);
  const waiting = !!wait;
  useEffect(() => {
    if (waiting) return;
    const controller = new AbortController();
    setResult(undefined);
    void Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return nextReview(deckId, controller.signal);
    }).then(data => {
      if (!controller.signal.aborted) setResult(data);
    }).catch(() => { if (!controller.signal.aborted) setResult(null); });
    return () => controller.abort();
  }, [collectionVersion, deckId, request, waiting]);
  const next = result?.target;
  const blocked = atNew && result?.blocked;
  const title = result === undefined ? '다음 복습을 확인하고 있어요.' : !result ? '다음 복습을 불러오지 못했어요.'
    : blocked ? '새 카드 뒤에 복습이 남았어요.' : next ? '이번 복습을 마쳤어요.' : '지금 할 핵심 복습을 마쳤어요.';
  if (wait) return <EmptyState fill title="다음 학습 카드를 기다리고 있어요."
    body={`${wait} 뒤에 다시 확인해요.`} actions={<button type="button" className="amgi-btn amgi-btn-secondary"
      onClick={leave}>오늘의 JLPT로</button>} />;
  return <EmptyState fill title={title}
    body={blocked ? '남은 복습을 먼저 보려면 덱 설정에서 카드 순서를 확인해 주세요.' : undefined}
    actions={<>
      {next && <button type="button" className="amgi-btn amgi-btn-primary"
        onClick={() => window.location.replace(studyPath(next.deckId, 'jlpt-review'))}>
        다음 복습 · {result?.label} {next.due}장
      </button>}
      {result === null && <button type="button" className="amgi-btn amgi-btn-primary"
        onClick={() => retry(n => n+1)}>다시 시도</button>}
      <button type="button" className={next || result === null ? 'amgi-btn amgi-btn-secondary' : 'amgi-btn amgi-btn-primary'}
        onClick={leave}>오늘의 JLPT로</button>
      {blocked && <button type="button" className="amgi-btn amgi-btn-secondary"
        onClick={() => navigate(`#/deck-options/${deckId}`)}>덱 설정</button>}
    </>} />;
}
