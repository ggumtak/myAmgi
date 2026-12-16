import { BY_GRADE, CHANCE, FRIEND_DATA, FRIENDS, OUTFITS, type Counts, type Friend, type Grade, type Look, type Outfit } from './friends';
import { twentyIncome } from './friendIncome';

export { FRIENDS, type Friend };

// Keep the old six and their order independent of additions to the collection.
const LEGACY_FRIENDS = ['토끼', '곰', '고양이', '개구리', '여우', '펭귄'] as const;
const LEGACY_AT = [1, 5, 10, 15, 20, 25];
type Prefs = Record<string, unknown>;
export const MAX_HATCHED = 9_999_999;
export const MAX_DRAWS = 999_999;

export function friendsToday(dayKey: string) {
  const friends = [...LEGACY_FRIENDS];
  let state = Number(dayKey.replaceAll('-', ''));
  for (let i = friends.length - 1; i > 0; i--) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const j = Math.floor((state / 4294967296) * (i + 1));
    [friends[i], friends[j]] = [friends[j], friends[i]];
  }
  return friends;
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export const BOOK_EGGS = [10, 25, 45, 70, 100] as const;

export function earnedEggs(work: unknown) {
  const w = count(work);
  return 5 * Math.floor(w / 100) + BOOK_EGGS.filter(at => w % 100 >= at).length;
}

export function cardForEgg(k: number) {
  return Math.floor((k - 1) / 5) * 100 + BOOK_EGGS[(k - 1) % 5];
}

export function eggProgress(work: unknown, opened: unknown) {
  const w = count(work);
  const earned = earnedEggs(w);
  const hatched = count(opened);
  const ready = Math.max(0, earned - hatched);
  const page = w % 100;
  const slot = earned % 5;
  const previous = BOOK_EGGS[slot - 1] ?? 0;
  const filled = page - previous;
  const steps = BOOK_EGGS[slot] - previous;
  const number = hatched + 1;
  const golden = number % 5 === 0;
  return {
    earned, hatched, ready, books: Math.floor(w / 100), page, slot,
    filled, steps, remaining: steps - filled, stage: Math.floor(3 * filled / steps),
    nextGolden: slot === 4,
    next: ready ? { number, golden, taps: golden ? 7 : 3 } : null,
  };
}

function record(value: unknown): Prefs {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Prefs : {};
}

function legacyOpened(prefs: Prefs) {
  return Math.min(LEGACY_AT.length, count(prefs['friends.opened']));
}

// Seeded by the start day, not the day the egg is opened. Reject modulo bias.
function roll(day: number, k: number, lane: number, n: number) {
  const M = 4294967296;
  for (;; lane += 2) {
    let x = (day + Math.imul(k, 0x9e3779b9) + Math.imul(lane, 0x85ebca6b)) | 0;
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    const u = (x ^ (x >>> 16)) >>> 0;
    if (u < M - M % n) return u % n;
  }
}

export function guaranteedGrade(k: number) {
  if (k % 30 === 0) return '전설';
  if (k % 10 === 0) return '특별';
  if (k === 1) return '흔함';
}

export function untilGuaranteed(hatched: number) {
  const nextTen = 10 - hatched % 10;
  const legendary = 30 - hatched % 30;
  return { special: nextTen === legendary ? nextTen + 10 : nextTen, legendary };
}

function randomGrade(seed: number, k: number): Grade {
  const r = roll(seed, k, 0, 100);
  if (r < CHANCE.흔함) return '흔함';
  if (r < CHANCE.흔함 + CHANCE.드묾) return '드묾';
  return r < 100 - CHANCE.전설 ? '특별' : '전설';
}

const nonLegendary = FRIENDS.filter(f => FRIEND_DATA[f].grade !== '전설');

export function friendForEgg(seed: number, k: number, draws: Counts): Friend {
  const grade = guaranteedGrade(k);
  let candidates = grade ? BY_GRADE[grade] : k % 5 === 0 ? nonLegendary : BY_GRADE[randomGrade(seed, k)];
  if (k === 2 || k === 3 || k % 5 === 0) {
    let least = Infinity;
    for (const f of candidates) least = Math.min(least, draws[f] ?? 0);
    candidates = candidates.filter(f => (draws[f] ?? 0) === least);
  }
  return candidates[roll(seed, k, 1, candidates.length)];
}

// Virtual and visible openings must advance the same counters, including at the transfer limit.
export function drawEgg(seed: number, k: number, draws: Counts) {
  const friend = friendForEgg(seed, k, draws);
  draws[friend] = Math.min(MAX_DRAWS, (draws[friend] ?? 0) + 1);
  return friend;
}

export const CROWN_DAYS = 3;
export const APPEARANCES = FRIENDS.length * 2;
export type Companion = { friend: Friend; crowned: boolean; outfit?: Outfit };
export type Album = Partial<Record<string, string[]>>;
const friendName = /^[가-힣]{1,10}$/;

export function validDay(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

export function visit(album: Album, friend: string, day: string): Album {
  const days = album[friend] ?? [];
  // Keep at most three distinct study days, even with undo, restarts or a clock change.
  if (!validDay(day) || days.length >= CROWN_DAYS || days.includes(day)) return album;
  return { ...album, [friend]: [...days, day] };
}

export function readAlbum(prefs: Prefs): Album {
  let album: Album = {};
  for (const [friend, days] of Object.entries(record(prefs['friends.album']))) {
    if (!friendName.test(friend) || !Array.isArray(days)) continue;
    for (const day of days) {
      album = visit(album, friend, day);
      if (album[friend]?.length === CROWN_DAYS) break;
    }
  }
  const day = prefs['friends.day'];
  if (validDay(day)) {
    for (const friend of friendsToday(day).slice(0, legacyOpened(prefs))) album = visit(album, friend, day);
  }
  return album;
}

export function readDraws(prefs: Prefs, album = readAlbum(prefs)) {
  const draws: Counts = {};
  for (const [friend, value] of Object.entries(record(prefs['friends.draws']))) {
    const n = count(value);
    if (friendName.test(friend) && n && n <= MAX_DRAWS) draws[friend] = n;
  }
  for (const [friend, days] of Object.entries(album)) {
    draws[friend] = Math.max(draws[friend] ?? 0, days?.length ?? 0);
  }
  return draws;
}

// A crowned friend's album no longer gains dates. A past golden draw also can't
// be reconstructed from the new totals. This one-day list is for display only.
export function metToday(day: string, prefs: Prefs, album = readAlbum(prefs)) {
  const old = prefs['friends.day'] === day ? legacyOpened(prefs) : 0;
  const met = new Set<Friend>(friendsToday(day).slice(0, old));
  const saved = record(prefs['friends.today']);
  if (saved.day === day && Array.isArray(saved.names)) {
    for (const friend of saved.names) {
      if (FRIENDS.includes(friend) && album[friend]?.length) met.add(friend);
    }
  }
  for (const friend of FRIENDS) {
    if (album[friend]?.includes(day)) met.add(friend);
  }
  return [...met];
}

export interface Meeting {
  friend: Friend;
  previous: number;
  count: number;
  golden: number;
  first: boolean;
  unlocked: boolean;
}

/** Only the first settlement can grant old, unopened eggs. Already met friends count once. */
export function recoverLegacy(prefs: Prefs, day: string, reviews: number) {
  if (prefs['friends.day'] !== day) return {};
  const earned = LEGACY_AT.filter(at => reviews >= at).length;
  let album = readAlbum(prefs);
  const draws = readDraws(prefs, album);
  const names = metToday(day, prefs, album);
  for (const friend of friendsToday(day).slice(0, earned)) {
    if (names.includes(friend)) continue;
    album = visit(album, friend, day);
    draws[friend] = Math.min(MAX_DRAWS, (draws[friend] ?? 0) + 1);
    names.push(friend);
  }
  return names.length ? {
    'friends.album': album, 'friends.draws': draws, 'friends.today': { day, names },
  } : {};
}

/** Draw in order against the running totals. The result stays small even for a large batch. */
export function hatchEggs(prefs: Prefs, start: string, day: string, first: number, last: number) {
  const seed = Number(start.replaceAll('-', ''));
  let album = readAlbum(prefs);
  const previous = readDraws(prefs, album);
  const draws = { ...previous };
  const names = metToday(day, prefs, album);
  const before = twentyIncome(draws);
  const meetings = new Map<Friend, Meeting>();
  for (let k = first; k <= last; k++) {
    const friend = drawEgg(seed, k, draws);
    let meeting = meetings.get(friend);
    if (!meeting) {
      const updated = visit(album, friend, day);
      meeting = {
        friend, previous: previous[friend] ?? 0, count: 0, golden: 0, first: !album[friend],
        unlocked: updated !== album && updated[friend]?.length === CROWN_DAYS,
      };
      meetings.set(friend, meeting);
      album = updated;
      if (!names.includes(friend)) names.push(friend);
    }
    meeting.count++;
    if (k % 5 === 0) meeting.golden++;
  }
  return {
    result: {
      before, after: twentyIncome(draws),
      total: last - first + 1, golden: Math.floor(last / 5) - Math.floor((first - 1) / 5),
      meetings: [...meetings.values()],
    },
    patch: {
      'friends.hatched': last, 'friends.today': { day, names },
      'friends.draws': draws, 'friends.album': album,
    },
  };
}

export type HatchResult = ReturnType<typeof hatchEggs>['result'];

export function collected(album: Album) {
  return FRIENDS.reduce((total, friend) => {
    const n = album[friend]?.length ?? 0;
    return total + (n >= CROWN_DAYS ? 2 : n ? 1 : 0);
  }, 0);
}

export function companionFor(prefs: Prefs, friend: Friend, album: Album, draws: Counts): Companion {
  const pick = record(prefs['friends.home']);
  const look = record(prefs['friends.outfits'])[friend];
  const outfit = OUTFITS.find(o => o.id === look && draws[friend] >= o.at);
  if (outfit && album[friend]?.length) return { friend, crowned: false, outfit: outfit.id };
  const crowned = album[friend]?.length === CROWN_DAYS && look !== 'basic'
    && (pick.friend !== friend || pick.crowned === true);
  return { friend, crowned };
}

export function homeCompanion(prefs: Prefs, album = readAlbum(prefs)): Companion | null {
  const friend = record(prefs['friends.home']).friend as Friend;
  if (!FRIENDS.includes(friend) || !album[friend]?.length) return null;
  return companionFor(prefs, friend, album, readDraws(prefs, album));
}

export function lookPatch(prefs: Prefs, friend: Friend, look: Look): Prefs | null {
  const album = readAlbum(prefs);
  const days = album[friend]?.length ?? 0;
  if (!days || !FRIENDS.includes(friend)) return null;
  if (look === 'crown' && days < CROWN_DAYS) return null;
  if (look !== 'basic' && look !== 'crown') {
    const count = readDraws(prefs, album)[friend];
    if (!OUTFITS.some(o => o.id === look && count >= o.at)) return null;
  }
  const outfits: Record<string, string> = {};
  for (const [name, id] of Object.entries(record(prefs['friends.outfits']))) {
    if (friendName.test(name) && typeof id === 'string' && /^[a-z0-9-]{1,24}$/.test(id)) outfits[name] = id;
  }
  // An absent preference shows the crown when unlocked. Remember explicit basic choices.
  if (look === 'crown') delete outfits[friend];
  else outfits[friend] = look;
  if (Object.keys(outfits).length > 200) return null;
  const patch: Prefs = { 'friends.outfits': outfits };
  if (record(prefs['friends.home']).friend === friend) patch['friends.home'] = { friend, crowned: look === 'crown' };
  return patch;
}
