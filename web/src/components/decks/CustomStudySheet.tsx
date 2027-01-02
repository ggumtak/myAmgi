import { timings } from '../../phoneTimings';
import { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { SheetOrDialog } from '../../ui';
import { resetSessionProgress } from '../study/sessionProgress';
import { studyPath, type ReviewerMode } from '../study/studyPath';
import { startCustomStudy, studyChoices, type StudyMode } from './customStudy';

const scopes = ['오늘 복습할 카드', '새 카드', '복습 카드', '전체 카드'];
type Props = {
  deckId: number;
  onClose: () => void;
  onExpanded?: () => Promise<void>;
  reviewerMode?: ReviewerMode;
  /** How many new cards the plan still needs beyond the limit. */
  newCards?: number;
};

/** The deck menu, overview and end of review share the same choices and launch logic. */
export function CustomStudySheet({ deckId, onClose, onExpanded, reviewerMode, newCards }: Props) {
  const { navigate, markLocalActivity, bumpCollection } = useApp();
  const [options, setOptions] = useState<Awaited<ReturnType<typeof studyChoices>>>();
  const data = options?.choices;
  const resume = options?.resume;
  const [mode, setMode] = useState<StudyMode>('practice');
  const [values, setValues] = useState<Record<StudyMode, string>>({
    newLimitDelta: '10', reviewLimitDelta: '20', practice: '10',
    previewDays: '1', forgotDays: '1', reviewAheadDays: '1', cram: '100',
  });
  const [kind, setKind] = useState(0);
  const [include, setInclude] = useState<string[]>([]);
  const [exclude, setExclude] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    void studyChoices(deckId).then(result => {
      if (cancelled) return;
      setOptions(result);
      if (!result.choices) return;
      const { extra, defaults, deck, initial } = result.choices;
      setMode(initial);
      setValues(prev => ({
        ...prev,
        practice: String(Math.min(10, deck.totalIncludingChildren)),
        newLimitDelta: String(Math.min(extra.newLimitDelta, Math.max(1, newCards ?? (defaults.extendNew || 10)))),
        reviewLimitDelta: String(Math.min(extra.reviewLimitDelta, Math.max(1, defaults.extendReview || 20))),
      }));
      const tags = defaults.tags ?? [];
      setInclude(tags.filter(t => t.include).map(t => t.name));
      setExclude(tags.filter(t => t.exclude).map(t => t.name));
    }).catch(e => {
      if (!cancelled) setError(e.message || '맞춤 학습을 불러오지 못했어요.');
    });
    return () => { cancelled = true; };
  }, [deckId, newCards]);

  const byDays = mode === 'forgotDays' || mode === 'reviewAheadDays' || mode === 'previewDays';
  const extend = mode === 'newLimitDelta' || mode === 'reviewLimitDelta';
  const max = extend && data ? Math.min(9999, data.extra[mode]) : byDays ? 365 : 9999;
  const submit = async () => {
    if (!data || busy) return;
    const value = Number(values[mode]);
    if (!Number.isInteger(value) || value < 1 || value > max) {
      setError(`1~${max} 사이의 정수를 입력해 주세요.`);
      return;
    }
    // Raising the limit on the plan page stays there. The other actions open cards.
    if (!extend || !onExpanded || newCards === undefined) timings.first('custom');
    setError('');
    setBusy(true);
    try {
      const target = await startCustomStudy(deckId, mode, value, mode === 'cram'
        ? { kind, tagsToInclude: include, tagsToExclude: exclude } : undefined);
      markLocalActivity();
      if (target === deckId && onExpanded) {
        await onExpanded();
      } else {
        resetSessionProgress(target);
        navigate(studyPath(target, reviewerMode));
      }
      bumpCollection();
      onClose();
    } catch (e) {
      timings.cancel('F', true);
      const message = e instanceof Error ? e.message : '';
      setError(/기준에 맞는 카드가 없|no cards matched/i.test(message)
        ? '조건에 맞는 카드가 없어요. 기간을 늘리거나 일정 그대로 다시 풀기를 선택해 보세요.'
        : message || '맞춤 학습을 시작하지 못했어요.');
    } finally {
      setBusy(false);
    }
  };

  const option = (id: StudyMode, label: string, description: string) => (
    <button type="button" className={`amgi-radio-card ${mode === id ? 'active' : ''}`}
      aria-pressed={mode === id} disabled={busy} onClick={() => { setMode(id); setError(''); }}>
      <span className="amgi-radio-card-title">{label}</span>
      <span className="amgi-radio-card-desc">{description}</span>
    </button>
  );
  const tagGroup = (positive: boolean) => {
    const selected = positive ? include : exclude;
    const change = positive ? setInclude : setExclude;
    const other = positive ? setExclude : setInclude;
    return (
      <div className="amgi-field-group">
        <div className="amgi-tag-header-row">
          <span className="amgi-field-label">{positive ? '포함할' : '제외할'} 태그</span>
          {selected.length > 0 && <button type="button" className="amgi-chip" onClick={() => change([])}>초기화</button>}
        </div>
        <div className="amgi-tag-chips">
          {data?.defaults.tags.map(({ name }) => (
            <button type="button" className="amgi-chip" key={name} aria-pressed={selected.includes(name)}
              onClick={() => {
                change(selected.includes(name) ? selected.filter(t => t !== name) : [...selected, name]);
                other(prev => prev.filter(t => t !== name));
              }}>{name}</button>
          ))}
        </div>
      </div>
    );
  };
  const extra = data?.extra;
  return (
    <SheetOrDialog open onClose={onClose} dismissible={!busy} title="맞춤 학습"
      subtitle={data?.deck.fullName}
      footer={(error || data) && (
        <div className="amgi-custom-submit">
          {error && <p role="alert">{error}</p>}
          {data && <>
            <label htmlFor="amgi-custom-count">
              {byDays ? '기간 (일)' : extend ? `추가할 카드 수 (최대 ${max}장)` : '최대 카드 수'}
              <input id="amgi-custom-count" type="number" className="amgi-input tabular"
                min={1} max={max} disabled={busy} value={values[mode]}
                onChange={e => { setValues({ ...values, [mode]: e.target.value }); setError(''); }} />
            </label>
            <button type="button" className="amgi-btn amgi-btn-primary amgi-btn-block"
              onClick={() => void submit()} disabled={busy}>{busy ? '준비 중…'
                : extend ? `오늘 ${mode === 'newLimitDelta' ? '새' : '복습'} 카드 늘리기` : '맞춤 학습 시작'}</button>
          </>}
        </div>
      )}
    >
      {!options && !error && <p>학습할 수 있는 카드를 확인하고 있어요…</p>}
      {resume && (
        <button type="button" className="amgi-btn amgi-btn-primary amgi-btn-block"
          style={{ marginBottom: 12 }} disabled={busy} onClick={() => {
            timings.first('custom');
            onClose();
            navigate(studyPath(resume.deckId, reviewerMode));
          }}>
          진행 중인 맞춤 학습 이어서 풀기
        </button>
      )}
      {resume && !data && <p className="amgi-field-hint">이 덱의 카드가 ‘{resume.fullName}’에 있어요. 마치거나 맞춤 덱을 비우면 원래 덱으로 돌아와요.</p>}
      {data && extra && <div className="amgi-modal-form">
        {extra.newLimitDelta > 0 && option('newLimitDelta', '오늘 새 카드 더 공부하기', `한도 밖 새 카드 ${extra.newLimitDelta}장`)}
        {extra.reviewLimitDelta > 0 && option('reviewLimitDelta', '오늘 복습 카드 더 공부하기', `한도 밖 복습 카드 ${extra.reviewLimitDelta}장`)}
        {option('practice', '일정 그대로 다시 풀기', '이미 마친 카드도 복습 일정을 바꾸지 않고 무작위로 연습해요.')}
        {option('forgotDays', '최근 틀린 카드 다시 보기', '선택한 기간에 ‘다시’를 누른 카드를 모아요.')}
        {option('reviewAheadDays', '미리 복습하기', '앞으로 복습할 카드를 당겨서 학습해요.')}
        {option('previewDays', '최근 새 카드 미리 보기', '최근 추가한 새 카드를 훑어봐요.')}
        {option('cram', '태그별로 집중 학습하기', '카드 상태와 태그로 골라서 학습해요.')}
        {mode === 'cram' && <>
          <div className="amgi-tag-chips">
            {scopes.map((scope, i) => <button key={scope} type="button" className="amgi-chip"
              aria-pressed={kind === i} onClick={() => setKind(i)}>{scope}</button>)}
          </div>
          {!!data.defaults.tags?.length && <>{tagGroup(true)}{tagGroup(false)}</>}
        </>}
      </div>}
    </SheetOrDialog>
  );
}
