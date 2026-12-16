import { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { Figure, FriendArt, useFigureMotion } from '../components/study/FriendArt';
import { homeCompanion } from '../components/study/hatching';

/** The selected collectible also greets the learner on the goal and completion screens. */
export function StudyBuddy({ celebrate = false }: { celebrate?: boolean }) {
  // Host info and saved preferences arrive together. Avoid fetching a wave for the
  // initial light theme while an e-ink user's preferences are still loading.
  const { prefs, resolvedTheme, info } = useApp();
  const motion = useFigureMotion(resolvedTheme) && !!info;
  const [settled, setSettled] = useState(false);
  // Show the still immediately. Skip downloading a greeting when study starts right away.
  useEffect(() => {
    if (!motion || celebrate || settled) return;
    const timer = window.setTimeout(() => setSettled(true), 450);
    return () => window.clearTimeout(timer);
  }, [motion, celebrate, settled]);

  const companion = homeCompanion(prefs);
  const play = motion && (celebrate || settled);
  return (
    <span className={`amgi-buddy ${celebrate ? 'is-happy' : ''}`} aria-hidden="true">
      {companion
        ? <FriendArt key={companion.friend + celebrate} {...companion} play={play} />
        : <Figure name={celebrate ? 'cheer' : 'reader'} play={play} />}
    </span>
  );
}
