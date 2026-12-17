import type { HostPrefs } from '../host';
import { resolveHaptics, resolveSoundEffects } from '../studyPrefs';
import type { SessionRating } from '../components/study/sessionProgress';

export function feedbackSettings(prefs: HostPrefs, isEink: boolean) {
  const off = '흑백(전자책) 테마에서는 자동으로 꺼져 있어요';
  return [
    {
      id: 'pref-study-sfx', key: 'study.soundEffects', label: '효과음',
      checked: !isEink && resolveSoundEffects(prefs),
      description: isEink ? off : '책방에서 소리로 반응해요',
      quickDescription: isEink ? off : '책방에서 나는 소리',
    },
    {
      id: 'pref-study-haptics', key: 'study.haptics', label: '진동 피드백',
      checked: !isEink && resolveHaptics(prefs),
      description: isEink ? off : '친구를 만나고 물건을 살 때 짧게 울려요',
      quickDescription: isEink ? off : '책방에서 짧은 진동',
    },
  ];
}

export function predictNextCombo(current: number, rating: SessionRating) {
  if (rating === 'good' || rating === 'easy') return current + 1;
  if (rating === 'hard') return current;
  return 0;
}
