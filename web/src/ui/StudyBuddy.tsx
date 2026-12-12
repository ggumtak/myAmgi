import { useApp } from '../context/AppContext';
import { Figure, figureName, useFigureMotion } from '../components/study/FriendArt';
import { homeCompanion } from '../components/study/hatching';

/** The selected collectible also greets the learner on the goal and completion screens. */
export function StudyBuddy({ celebrate = false }: { celebrate?: boolean }) {
  // Host info and saved preferences arrive together. Avoid fetching a wave for the
  // initial light theme while an e-ink user's preferences are still loading.
  const { prefs, resolvedTheme, info } = useApp();
  const motion = useFigureMotion(resolvedTheme);
  const companion = homeCompanion(prefs);
  const name = companion ? figureName(companion) : celebrate ? 'cheer' : 'reader';
  return (
    <span className={`amgi-buddy ${celebrate ? 'is-happy' : ''}`} aria-hidden="true">
      <Figure key={name + celebrate} name={name} play={!!info && motion} />
    </span>
  );
}
