export const HATCH_AT = [1, 5, 10, 15, 20, 25] as const;
export const FRIENDS = ['토끼', '곰', '고양이', '개구리', '여우', '펭귄'] as const;
export type Friend = typeof FRIENDS[number];

// One shuffled set per Anki study day. Reloading or undoing cannot reroll an egg.
export function friendsToday(dayKey: string) {
  const friends = [...FRIENDS];
  let state = Number(dayKey.replaceAll('-', ''));
  for (let i = friends.length - 1; i > 0; i--) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const j = Math.floor((state / 4294967296) * (i + 1));
    [friends[i], friends[j]] = [friends[j], friends[i]];
  }
  return friends;
}

export function eggProgress(today: number, opened: unknown) {
  const earned = HATCH_AT.filter(at => today >= at).length;
  const hatched = typeof opened === 'number' && Number.isInteger(opened)
    ? Math.max(0, Math.min(earned, opened)) : 0;
  const next = HATCH_AT[earned];
  const previous = HATCH_AT[earned - 1] ?? 0;
  return {
    earned, hatched, ready: earned - hatched, remaining: next ? next - today : 0,
    steps: next ? next - previous : 0, filled: today - previous,
  };
}
