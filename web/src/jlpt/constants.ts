// Safe to import from the initial shell without pulling in the plan or its storage.
export const HOME_PREF = 'jlpt.showHome';
export const LEVELS = ['N5', 'N4', 'N3', 'N2', 'N1'] as const;
export type Level = typeof LEVELS[number];
/** Reviews added to a day's portion to lift it. Enough for any backlog. */
export const ALL_CARDS = 1_000_000;
