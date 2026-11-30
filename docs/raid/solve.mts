// Re-solves the raid boss HP table (BOSS_HP in web/src/components/raid/raidBosses.ts) after any
// change to the raid numbers, so the cadence tests in raidSim.test.ts hold again.
// Run from web/:  npx esbuild ../docs/raid/solve.mts --bundle --platform=node --format=esm \
//   --outfile=/tmp/raid-solve.mjs && node /tmp/raid-solve.mjs      (takes a few minutes)
// It rewrites only the BOSS_HP block of raidBosses.ts; then run `npm test` and review the diff.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RAID_BOSSES, isWallBoss } from '../../web/src/components/raid/raidBosses';
import { medianFirstClears, simulatePlayer } from '../../web/src/components/raid/raidSim';

/** Days between first clears the ordinary simulated player should see (internal targets). */
const ORDINARY_STEP = 2.1;
const ITERATIONS = 30;
const WALL_STEP = 6;
/** Boss 1 must fall to a brand-new hero's first 30 hits. */
const FIRST_HP = 340;

/** Target first-clear day of every boss (internal; never shown or reported). */
const targets: number[] = [];
for (let i = 0, t = 1; i < RAID_BOSSES.length; i++) {
  if (i > 0) t += isWallBoss(i) ? WALL_STEP : ORDINARY_STEP;
  targets.push(t);
}
const apply = (hp: number[]) => RAID_BOSSES.forEach((b, i) => ((b as { hp: number }).hp = hp[i]));
const round = (h: number) => (h >= 10_000 ? Math.round(h / 100) * 100 : Math.round(h / 10) * 10);

/** How far a table is from the cadence: gaps over the limits weigh most. */
function score(days: (number | undefined)[]): number {
  let out = 0;
  for (let i = 0; i < days.length; i++) {
    const d = days[i] ?? 400;
    out += Math.abs(d - targets[i]) / 10;
    if (i > 0) {
      const gap = d - (days[i - 1] ?? 400);
      out += Math.max(0, gap - (isWallBoss(i) ? 9 : 7)) * 10;
    }
  }
  return out + (days[0] === 1 ? 0 : 100);
}

// Start from the simulated player's power curve, then correct each boss towards its target
// day by the power it had there, keeping the best table seen (the system feeds back: clears
// pay rewards that raise the power).
let hp: number[] = RAID_BOSSES.map(() => 1e15);
apply(hp);
const free = simulatePlayer(170);
const cpAt = (power: number[], day: number) => power[Math.min(power.length - 1, Math.max(0, Math.round(day) - 1))];
hp = targets.map((t, i) => (i === 0 ? FIRST_HP : round(2 * cpAt(free.power, t - 1))));
let best = { score: Infinity, hp };
for (let it = 0; it < ITERATIONS; it++) {
  for (let i = 1; i < hp.length; i++) hp[i] = Math.max(hp[i], hp[i - 1] + (hp[i - 1] >= 10_000 ? 100 : 10));
  apply(hp);
  const days = medianFirstClears(170);
  const power = simulatePlayer(170).power;
  const sc = score(days);
  if (sc < best.score) best = { score: sc, hp: hp.slice() };
  console.log(`iteration ${it + 1}/${ITERATIONS}: score ${sc.toFixed(1)} (best ${best.score.toFixed(1)})`);
  hp = hp.map((h, i) => {
    if (i === 0) return FIRST_HP;
    const ratio = cpAt(power, targets[i]) / cpAt(power, days[i] ?? 170);
    return round(h * Math.min(1.4, Math.max(0.7, ratio ** 0.5)));
  });
}
hp = best.hp;

const file = resolve('src/components/raid/raidBosses.ts');
const src = readFileSync(file, 'utf8');
const start = src.indexOf('const BOSS_HP: readonly number[] = [');
const end = src.indexOf('];', start);
const rows: string[] = [];
for (let i = 0; i < hp.length; i += 8) rows.push('  ' + hp.slice(i, i + 8).map((h) => h.toLocaleString('en').replace(/,/g, '_')).join(', ') + ',');
writeFileSync(file, src.slice(0, start) + 'const BOSS_HP: readonly number[] = [\n' + rows.join('\n') + '\n' + src.slice(end));
console.log('BOSS_HP rewritten; now run npm test.');
