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

export const CROWN_DAYS = 3;
export const APPEARANCES = FRIENDS.length * 2;
export type Companion = { friend: Friend; crowned: boolean };
type Album = Partial<Record<Friend, string[]>>;

function validDay(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

export function visit(album: Album, friend: Friend, day: string): Album {
  const days = album[friend] ?? [];
  // Keep at most three distinct study days, even with undo, restarts or a clock change.
  if (!validDay(day) || days.length >= CROWN_DAYS || days.includes(day)) return album;
  return { ...album, [friend]: [...days, day] };
}

export function readAlbum(prefs: Record<string, unknown>): Album {
  let album: Album = {};
  const stored = prefs['friends.album'];
  if (stored && typeof stored === 'object') {
    for (const friend of FRIENDS) {
      const days = (stored as Album)[friend];
      if (Array.isArray(days)) {
        for (const day of days.slice(0, CROWN_DAYS)) album = visit(album, friend, day);
      }
    }
  }
  // A previous version stored just one day. Recover it before the next egg replaces it.
  const day = prefs['friends.day'];
  if (validDay(day)) {
    const { hatched } = eggProgress(HATCH_AT[HATCH_AT.length - 1], prefs['friends.opened']);
    for (const friend of friendsToday(day).slice(0, hatched)) album = visit(album, friend, day);
  }
  return album;
}

export function collected(album: Album) {
  return FRIENDS.reduce((total, friend) => {
    const n = album[friend]?.length ?? 0;
    return total + (n >= CROWN_DAYS ? 2 : n ? 1 : 0);
  }, 0);
}

export function homeCompanion(prefs: Record<string, unknown>, album = readAlbum(prefs)): Companion | null {
  const pick = prefs['friends.home'] as Partial<Companion> | undefined;
  if (!pick?.friend || !FRIENDS.includes(pick.friend)) return null;
  const n = album[pick.friend]?.length ?? 0;
  if (!n) return null;
  return { friend: pick.friend, crowned: n >= CROWN_DAYS && pick.crowned === true };
}
