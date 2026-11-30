import { describe, expect, it } from 'vitest';
import { RAID_BOSSES } from './raidBosses';
import { CHEST, CHESTS, EPIC, PITY_EVERY } from './raidItems';
import {
  chestsEarnedOf,
  chestsWaiting,
  chestsWaitingAll,
  initialRaidState,
  monsterHp,
  newGauges,
  resolveAnswer,
  startChallenge,
  xpToNext,
  type AnswerInput,
  type RaidState,
} from './raidRules';
import { chestRoll, chestsToPity, nextChestItem, openAllChests, openChest } from './raidChest';
import { RaidSession } from './raidSession';
import { mergeRaidStates, normalizeRaidState } from './raidState';

const good: AnswerInput = { rating: 'good', mature: false, ms: 5000 };
const xpForLevel = (level: number) => {
  let xp = 0;
  for (let l = 1; l < level; l++) xp += xpToNext(l);
  return xp;
};
const withChests = (s: RaidState, type: number, n: number): RaidState => ({
  ...s,
  chestsEarned: s.chestsEarned.map((x, t) => (t === type ? x + n : x)),
});

describe('earning chests', () => {
  it('gives a 나무 상자 for a stage boss kill', () => {
    const s: RaidState = { ...initialRaidState(), stage: 5, stageDamage: monsterHp(5) - 1 };
    const r = resolveAnswer(s, newGauges(), good);
    expect(r.outcome.chests[CHEST.wood]).toBe(1);
    expect(r.state.chestsEarned[CHEST.wood]).toBe(1);
    const normal = resolveAnswer({ ...s, stage: 4, stageDamage: monsterHp(4) - 1 }, newGauges(), good);
    expect(normal.outcome.chests.every((n) => n === 0)).toBe(true);
  });

  it('gives an 은 상자 for a raid first clear and a 금 상자 for a 관문 보스, none for a repeat', () => {
    const clear = (id: number, clears = 0) => {
      let s: RaidState = { ...initialRaidState(), raidClears: RAID_BOSSES.map((_, i) => (i < id ? 1 : i === id ? clears : 0)) };
      s = startChallenge(s, id, 10);
      s = { ...s, challenge: { ...s.challenge!, damage: RAID_BOSSES[id].hp - 1 } };
      return resolveAnswer(s, newGauges(), good).outcome.chests;
    };
    expect(clear(0)[CHEST.silver]).toBe(1);
    expect(clear(4)[CHEST.gold]).toBe(1);
    expect(clear(0, 1).every((n) => n === 0)).toBe(true);
  });

  it('pays chests at some daily thresholds and at the 3rd and 5th expedition deck', () => {
    let s = initialRaidState();
    let g = newGauges();
    const wood: number[] = [];
    const silver: number[] = [];
    for (let i = 1; i <= 420; i++) {
      const r = resolveAnswer(s, g, { ...good, day: 7 });
      if (r.outcome.chests[CHEST.wood] && !r.outcome.kills.some((k) => k.boss)) wood.push(r.state.daily.hits);
      if (r.outcome.chests[CHEST.silver]) silver.push(r.state.daily.hits);
      s = r.state;
      g = r.gauges;
    }
    expect(wood).toEqual([60, 150]);
    expect(silver).toEqual([300, 400]);

    s = initialRaidState();
    const decks: number[] = [];
    for (const deck of [1, 2, 3, 4, 5]) {
      for (let i = 0; i < 10; i++) {
        const r = resolveAnswer(s, newGauges(), { ...good, deckId: deck, day: 9 });
        if (r.outcome.chests[CHEST.silver]) decks.push(r.state.expedition.decks.length);
        s = r.state;
      }
    }
    expect(decks).toEqual([3, 5]);
  });

  it('derives 용사의 상자 from the level, so an old save gets exactly those', () => {
    const old = normalizeRaidState({ v: 1, xp: xpForLevel(32), stage: 40, goldEarned: 900 })!;
    expect(chestsEarnedOf(old, CHEST.hero)).toBe(6);
    expect(chestsWaitingAll(old)).toBe(6);
    for (const c of CHESTS) if (c.id !== CHEST.hero) expect(chestsWaiting(old, c.id)).toBe(0);
    // Crossing level 35 announces one more.
    const near: RaidState = { ...old, xp: xpForLevel(35) - 1 };
    expect(resolveAnswer(near, newGauges(), good).outcome.chests[CHEST.hero]).toBe(1);
  });
});

describe('opening chests', () => {
  it('holds the same thing in chest #n of a type on any device', () => {
    const a = withChests(initialRaidState(), CHEST.silver, 30);
    const b: RaidState = { ...a, goldEarned: 777, kills: 12 };
    for (let i = 0; i < 25; i++) {
      const ia = nextChestItem({ ...a, chestsOpened: a.chestsOpened.map((x, t) => (t === CHEST.silver ? i : x)) }, CHEST.silver);
      const ib = nextChestItem({ ...b, chestsOpened: b.chestsOpened.map((x, t) => (t === CHEST.silver ? i : x)) }, CHEST.silver);
      expect(ia).toEqual(ib);
      expect(ia.index).toBe(i);
    }
    expect(chestRoll(1, 5, 0)).toBe(chestRoll(1, 5, 0));
    expect(chestRoll(1, 5, 0)).not.toBe(chestRoll(1, 6, 0));
  });

  it('opens one at a time, counts it opened and pays its contents', () => {
    const s = withChests(initialRaidState(), CHEST.wood, 2);
    const item = nextChestItem(s, CHEST.wood);
    const r = openChest(s, CHEST.wood);
    expect(r.item).toEqual(item);
    expect(r.state.chestsOpened[CHEST.wood]).toBe(1);
    expect(r.state.goldEarned).toBe(item.gold);
    expect(chestsWaiting(r.state, CHEST.wood)).toBe(1);
    const none = openChest(initialRaidState(), CHEST.wood);
    expect(none.item).toBeNull();
    const all = openAllChests(s);
    expect(all.items).toHaveLength(2);
    expect(chestsWaitingAll(all.state)).toBe(0);
  });

  it('rolls rarer chests rarer, and 행운 tilts the odds up', () => {
    const rate = (type: number, stats: number[]) => {
      let s: RaidState = { ...withChests(initialRaidState(), type, 2000), stats };
      let rare = 0;
      for (let i = 0; i < 2000; i++) {
        const r = openChest(s, type);
        if (r.item!.rarity >= 2) rare++;
        s = r.state;
      }
      return rare / 2000;
    };
    const wood = rate(CHEST.wood, [0, 0, 0, 0]);
    const gold = rate(CHEST.gold, [0, 0, 0, 0]);
    expect(wood).toBeGreaterThan(0.08);
    expect(wood).toBeLessThan(0.2);
    expect(gold).toBe(1);
    expect(rate(CHEST.wood, [0, 0, 0, 200])).toBeGreaterThan(wood * 1.25);
  });

  it(`guarantees a 영웅+ item at least once in every ${PITY_EVERY} silver and gold chests`, () => {
    let s = withChests(withChests(initialRaidState(), CHEST.silver, 150), CHEST.gold, 50);
    let since = 0;
    let worst = 0;
    for (let i = 0; i < 200; i++) {
      const type = i % 4 === 3 ? CHEST.gold : CHEST.silver;
      const toPity = chestsToPity(s);
      const r = openChest(s, type);
      s = r.state;
      if (toPity === 1) expect(r.item!.rarity).toBeGreaterThanOrEqual(EPIC);
      since = r.item!.rarity >= EPIC ? 0 : since + 1;
      worst = Math.max(worst, since);
    }
    expect(worst).toBeLessThan(PITY_EVERY);
  });
});

describe('chests across devices and undo', () => {
  it('merges earned and opened counts by max', () => {
    const a: RaidState = { ...withChests(initialRaidState(), CHEST.wood, 5), chestsOpened: [3, 0, 0, 0] };
    const b: RaidState = { ...withChests(initialRaidState(), CHEST.silver, 2), chestsOpened: [1, 1, 0, 0] };
    const m = mergeRaidStates(a, b);
    expect(m.chestsEarned).toEqual([5, 2, 0, 0]);
    expect(m.chestsOpened).toEqual([3, 1, 0, 0]);
    // A record written by a client without chests keeps this device's counts.
    const older = normalizeRaidState({ v: 1, xp: 10 })!;
    expect(mergeRaidStates(m, older).chestsEarned).toEqual([5, 2, 0, 0]);
  });

  it('takes a chest an answer earned back on undo, and keeps one opened meanwhile opened', () => {
    const s: RaidState = { ...withChests(initialRaidState(), CHEST.wood, 1), stage: 5, stageDamage: monsterHp(5) - 1 };
    const session = new RaidSession();
    const r = session.answer(s, good, 501);
    expect(r.state.chestsEarned[CHEST.wood]).toBe(2);
    const opened = openChest(r.state, CHEST.wood).state;
    const undone = session.undo(opened, 501, 502)!;
    expect(undone.chestsEarned[CHEST.wood]).toBe(1);
    expect(undone.chestsOpened[CHEST.wood]).toBe(1);
    expect(chestsWaiting(undone, CHEST.wood)).toBe(0);
    const redone = session.redo(undone, 502, 503)!;
    expect(redone.chestsEarned[CHEST.wood]).toBe(2);
  });
});
