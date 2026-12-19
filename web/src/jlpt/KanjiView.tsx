import { KanjiText } from './KanjiSheet';
import { WINDOW } from './plan';
import type { Plan } from './usePlan';
import { InlineRetry } from './InlineRetry';

export function KanjiProgress({ plan }: { plan: Plan }) {
  if (plan.kanjiError) return <InlineRetry message={plan.kanjiError} retry={plan.retryKanji} />;
  if (!plan.kanji) return null;
  const { stats } = plan.kanji;
  const days = plan.time.studyDays;
  return (
    <section className="amgi-card jlpt-card jlpt-kanji-progress">
      <h2 className="jlpt-title">한자</h2>
      {stats.basic > 0 && (
        <div className="jlpt-line">
          <span>기초 덱 시작</span>
          <strong>{stats.basicStarted.toLocaleString()} / {stats.basic.toLocaleString()}자</strong>
        </div>
      )}
      <div className="jlpt-line">
        <span>{plan.goal.level}까지 목표 한자</span>
        <strong>시작 {stats.started.toLocaleString()}자 · 남음 {stats.remaining.toLocaleString()}자</strong>
      </div>
      {days > 0 && stats.remaining > 0 && (
        <div className="jlpt-muted">복습 기간 전까지 {plan.goal.level} 한자를 모두 시작하려면 하루 평균 {Math.ceil(stats.remaining / days)}자예요.</div>
      )}
      <div className="jlpt-line">
        <span>최근 {WINDOW}일 목표 한자</span>
        <strong>하루 {(stats.recent / WINDOW).toFixed(1)}자</strong>
      </div>
      {stats.next && (
        <details className="jlpt-next-kanji" open={stats.remaining === 0}>
          <summary>다음 목표 · {stats.next.level}까지 한자</summary>
          <strong>시작 {stats.next.started.toLocaleString()}자 · 남음 {stats.next.remaining.toLocaleString()}자</strong>
          {stats.next.missing > stats.missing && <div className="jlpt-muted">한자 카드가 없는 {stats.next.missing.toLocaleString()}자는 목표에서 제외했어요.</div>}
        </details>
      )}
      {stats.bookRemaining > 0 && (
        <div className="jlpt-line"><span>상용한자 덱 새 카드</span><strong>{stats.bookRemaining.toLocaleString()}장</strong></div>
      )}
      <div className="jlpt-muted jlpt-note">
        기초 한자와 {plan.goal.level}까지 어휘에 나오는 한자를 모두 포함해요. 어느 덱에서든 처음 공부한 날 한 번만 세요.
        {stats.missing > 0 && <div>한자 카드가 없는 {stats.missing.toLocaleString()}자는 목표에서 제외했어요.</div>}
      </div>
    </section>
  );
}

export function RelatedWords({ plan }: { plan: Plan }) {
  const data = plan.kanji;
  if (!data?.related.length) return null;
  return (
    <div className="jlpt-related">
      <details>
        <summary>오늘 배운 한자가 들어간 단어</summary>
        <dl lang="ja">
          {data.related.map(({ glyph, words }) => (
            <div key={glyph}>
              <dt><KanjiText>{glyph}</KanjiText></dt>
              <dd>{words.map(entry => (
                <div key={entry.id}>
                  <strong>{entry.word}</strong>
                  {entry.reading && entry.reading !== entry.word && <span>{entry.reading}</span>}
                </div>
              ))}</dd>
            </div>
          ))}
        </dl>
      </details>
      <div className="jlpt-muted">
        {data.upcoming ? `앞으로 배울 ${plan.goal.level} 단어 ${data.upcoming.toLocaleString()}개에 나와요.`
          : `앞으로 배울 ${plan.goal.level} 단어에는 나오지 않아요.`}
      </div>
    </div>
  );
}
