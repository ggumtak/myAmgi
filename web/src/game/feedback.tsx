import type { ReactNode } from 'react';
import { Rating, type SchedulingStates } from '../anki';
import type { HostPrefs } from '../host';
import { resolveHaptics, resolveSoundEffects } from '../studyPrefs';
import { IconAward, IconCheck, IconFlameFilled, IconRefresh, type HomeStreak } from '../ui';
import { playStudySound, triggerHaptic } from '../ui/soundEffects';
import type { SessionProgress, SessionRating } from '../components/study/sessionProgress';
import { firstReviewMessage } from '../components/study/streak';
import { isComboMilestone, isMatureGraduation } from '../components/study/studyHelpers';

export function feedbackSettings(prefs: HostPrefs, isEink: boolean) {
  const off = '흑백(전자책) 테마에서는 자동으로 꺼져 있어요';
  return [
    {
      id: 'pref-study-sfx', key: 'study.soundEffects', label: '효과음',
      checked: !isEink && resolveSoundEffects(prefs),
      description: isEink ? off : '정답·연속 콤보·완료 시 가벼운 소리로 알려줘요',
      quickDescription: isEink ? off : '정답 · 연속 기록 · 완료 시 부드러운 소리',
    },
    {
      id: 'pref-study-haptics', key: 'study.haptics', label: '진동 피드백',
      checked: !isEink && resolveHaptics(prefs),
      description: isEink ? off : '카드 뒤집기와 채점 시 짧은 진동으로 반응해요',
      quickDescription: isEink ? off : '정답 확인과 채점 시 짧은 진동',
    },
  ];
}

export function Combo({ count, isEink }: { count: number; isEink: boolean }) {
  if (count < 3) return null;
  return (
    <span className={`amgi-study-combo tabular ${isComboMilestone(count) ? 'is-milestone' : ''}`}
      aria-label={`${count}연속 정답`}>
      {!isEink && <IconFlameFilled size={13} />}
      <span>{count}연속</span>
    </span>
  );
}

export function predictNextCombo(current: number, rating: SessionRating) {
  if (rating === 'good' || rating === 'easy') return current + 1;
  if (rating === 'hard') return current;
  return 0;
}

export function retryLabel(session: SessionProgress, cardId: number) {
  return session.lastAnswerFailed(cardId) ? (
    <div className="amgi-study-card-top-left">
      <span className="amgi-study-redemption-chip" aria-label="방금 틀린 카드 다시 도전">
        <IconRefresh size={13} /><span>다시 도전</span>
      </span>
    </div>
  ) : null;
}

// One instance per mounted reviewer. Card audio, the recall clock and Anki never depend on it.
export function createFeedback(
  read: () => { prefs: HostPrefs; isEink: boolean },
  setMessage: (node: ReactNode) => void,
) {
  let timer: number | undefined;
  let seq = 0;

  function show(text: string, tone: 'good' | 'milestone' | 'mature') {
    window.clearTimeout(timer);
    setMessage(
      <div className="amgi-study-card-top-left">
        <span key={++seq} role="status" aria-live="polite" className={`amgi-study-feedback-chip amgi-study-feedback-${tone}`}>
          {tone === 'mature' ? <IconAward size={14} /> :
            tone === 'milestone' ? <IconFlameFilled size={14} /> : <IconCheck size={14} />}
          <span>{text}</span>
        </span>
      </div>
    );
    timer = window.setTimeout(() => setMessage(null), read().isEink ? 2400 : 1900);
  }

  function enabled() {
    const { prefs, isEink } = read();
    return { sound: !isEink && resolveSoundEffects(prefs), haptics: !isEink && resolveHaptics(prefs) };
  }

  return {
    dispose() { window.clearTimeout(timer); },
    flip() { triggerHaptic('flip', enabled().haptics); },
    nudge() {
      const { sound, haptics } = enabled();
      playStudySound('nudge', { enabled: sound });
      triggerHaptic('flip', haptics);
    },
    complete() {
      const { sound, haptics } = enabled();
      playStudySound('complete', { enabled: sound });
      triggerHaptic('complete', haptics);
      return read().isEink ? null : (
        <span className="amgi-study-burst" aria-hidden="true">
          <span /><span /><span /><span /><span /><span />
        </span>
      );
    },
    // Compute against the pre-answer state. Only celebrate once Anki accepts the rating.
    prepare(session: SessionProgress, streak: HomeStreak | null, cardId: number,
      rating: Rating, key: SessionRating, states: SchedulingStates, intervals?: string[]) {
      const { sound, haptics } = enabled();
      const passed = rating !== Rating.AGAIN;
      const retry = session.lastAnswerFailed(cardId);
      const combo = predictNextCombo(session.stats().combo, key);
      const milestone = (rating === Rating.GOOD || rating === Rating.EASY) && isComboMilestone(combo);
      const mature = isMatureGraduation(states, rating, intervals?.[rating === Rating.EASY ? 3 : 2]);
      return () => {
        const message = firstReviewMessage(streak, session.stats().answered);
        if (message || milestone) {
          playStudySound('milestone', { enabled: sound });
          triggerHaptic('milestone', haptics);
          show(message || `${combo}연속 정답!`, 'milestone');
        } else if (retry && passed) {
          playStudySound('easy', { enabled: sound, combo: Math.max(2, combo) });
          triggerHaptic('good', haptics);
          show('방금 틀린 카드 해결!', 'good');
        } else if (mature) {
          playStudySound('milestone', { enabled: sound });
          triggerHaptic('milestone', haptics);
          show('장기 기억 달성!', 'mature');
        } else {
          playStudySound(key, { enabled: sound, combo });
          triggerHaptic(passed ? 'good' : 'again', haptics);
        }
      };
    },
  };
}
