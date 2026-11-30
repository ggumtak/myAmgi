import { RAID, gearValue } from './raidRules';
import type { GrowthKind } from './raidBosses';
import type { GearDef } from './raidItems';

/** How the raid screens word a bonus of each kind. */

/** "+12%", "+1.5%", "+0.24%": small bonuses keep their digits so a point is always seen. */
export const pctText = (x: number) => {
  const v = x * 100;
  const digits = v === 0 || v >= 10 ? 0 : v >= 1 ? 1 : 2;
  return `${Number(v.toFixed(digits))}%`;
};
export const KIND_TEXT: Record<GrowthKind, (x: number) => string> = {
  attack: (x) => `공격력 +${pctText(x)}`,
  crit: (x) => `장기기억 일격 +${Number(x.toFixed(3))}`,
  gold: (x) => `골드 +${pctText(x)}`,
  xp: (x) => `경험치 +${pctText(x)}`,
  bossDamage: (x) => `레이드 보스 피해 +${pctText(x)}`,
  charge: (x) => `번개 충전 −${x}회`,
  // Per combo the numbers are tiny; at a full combo they are what is felt.
  comboStep: (x) => `풀콤보 +${pctText(x * RAID.comboCap)}`,
  damage: (x) => `모든 피해 +${pctText(x)}`,
  skillDamage: (x) => `스킬 피해 +${pctText(x)}`,
  luck: (x) => `상자 희귀 이상 +${pctText(x)}`,
};
/** The same effects in a few characters, for the stat buttons ("공격 +3.1%"). */
export const KIND_SHORT: Record<GrowthKind, (x: number) => string> = {
  attack: (x) => `공격 +${pctText(x)}`,
  crit: (x) => `일격 +${Number(x.toFixed(3))}`,
  gold: (x) => `골드 +${pctText(x)}`,
  xp: (x) => `경험치 +${pctText(x)}`,
  bossDamage: (x) => `보스 +${pctText(x)}`,
  charge: (x) => `충전 −${x}`,
  comboStep: (x) => `콤보 +${pctText(x * RAID.comboCap)}`,
  damage: (x) => `피해 +${pctText(x)}`,
  skillDamage: (x) => `스킬 +${pctText(x)}`,
  luck: (x) => `상자 운 +${pctText(x)}`,
};
/** Just the number of an effect: the stat row names the effect right beside it. */
export const KIND_NUMBER: Record<GrowthKind, (x: number) => string> = {
  attack: pctText,
  crit: (x) => String(Number(x.toFixed(3))),
  gold: pctText,
  xp: pctText,
  bossDamage: pctText,
  charge: String,
  comboStep: (x) => pctText(x * RAID.comboCap),
  damage: pctText,
  skillDamage: pctText,
  luck: pctText,
};

/** A piece's main and sub bonus at `level` (level 1 for one not found yet). */
export function gearEffectText(g: GearDef, level: number): string {
  const main = gearValue(g.main.value, Math.max(1, level));
  const sub = gearValue(g.sub.value, Math.max(1, level));
  // A piece whose two bonuses are of one kind (서리 투구: crit twice) reads as their sum.
  if (g.main.kind === g.sub.kind) return KIND_TEXT[g.main.kind](main + sub);
  return `${KIND_TEXT[g.main.kind](main)} · ${KIND_TEXT[g.sub.kind](sub)}`;
}
