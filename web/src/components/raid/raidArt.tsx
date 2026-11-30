import type React from 'react';

/**
 * Raid art: small inline SVGs in the app's flat style (UI_SPEC §1): rounded shapes, a 2 px
 * dark outline at every size, two or three flat colours and a face. Colours come in through
 * `--p1`…`--p3` so raid.css can turn everything black-on-white on e-ink and grey for unseen
 * codex entries. Shapes: `.o` outlined, `.c1`–`.c3` palette fills, `.k` ink (eyes, mouths),
 * `.w` white highlights.
 */

const ART = {
  brown: '#B9783F',
  bronze: '#D98A3A',
  steel: '#BFD3DE',
  beige: '#F3DDB6',
  stone: '#A7B0B6',
  snow: '#F4FAFF',
  gold: 'var(--yellow)',
} as const;

type Palette = readonly [string, string, string];

const SPECIES_PALETTE: readonly Palette[] = [
  ['var(--green)', 'var(--green-soft)', 'var(--pink)'], // 슬라임
  ['var(--red)', ART.beige, ART.snow], // 버섯돌이
  [ART.snow, 'var(--purple)', 'var(--pink)'], // 꼬마 유령
  ['var(--purple)', ART.snow, 'var(--pink)'], // 박쥐
  [ART.stone, '#7D878D', 'var(--green)'], // 돌멩이
  ['var(--green)', 'var(--pink)', ART.beige], // 선인장
  ['var(--pink)', 'var(--purple)', ART.snow], // 해파리
  [ART.brown, 'var(--pink)', ART.beige], // 두더지
  [ART.snow, 'var(--orange)', ART.brown], // 눈덩이
  ['var(--blue)', ART.snow, 'var(--purple)'], // 도깨비불
  ['var(--green)', ART.gold, 'var(--red)'], // 대왕 슬라임
  [ART.stone, 'var(--blue)', 'var(--green)'], // 망각 골렘
  [ART.steel, 'var(--blue)', ART.snow], // 서리 늑대왕
  ['var(--orange)', 'var(--red)', ART.gold], // 불꽃 거북
  ['var(--purple)', 'var(--green)', ART.gold], // 밤의 마녀
];

/** Body colours for the second, third … pass through the roster. */
const TIER_BODY = ['var(--blue)', 'var(--purple)', 'var(--orange)', 'var(--red)', 'var(--pink)', 'var(--yellow)'];

const eyes = (lx: number, rx: number, y: number, r = 2.6) => (
  <>
    <circle className="k" cx={lx} cy={y} r={r} />
    <circle className="k" cx={rx} cy={y} r={r} />
    <circle className="w" cx={lx + 0.9} cy={y - 0.9} r={0.9} />
    <circle className="w" cx={rx + 0.9} cy={y - 0.9} r={0.9} />
  </>
);

const SPECIES_SHAPES: Record<number, React.ReactNode> = {
  0: (
    <>
      <path className="o c1" d="M6 40c0-14 7-28 18-28s18 14 18 28c0 2-2 3-4 3H10c-2 0-4-1-4-3z" />
      <ellipse className="w" cx="16" cy="23" rx="2.5" ry="4" opacity="0.55" />
      {eyes(19, 29, 29)}
      <path className="o k-line" d="M20 35q4 3 8 0" />
      <circle className="c3" cx="15" cy="34" r="2" opacity="0.7" />
      <circle className="c3" cx="33" cy="34" r="2" opacity="0.7" />
    </>
  ),
  1: (
    <>
      <path className="o c2" d="M15 27h18v12c0 3-2 5-5 5h-8c-3 0-5-2-5-5z" />
      <path className="o c1" d="M5 27c0-11 9-19 19-19s19 8 19 19c0 1-1 2-2 2H7c-1 0-2-1-2-2z" />
      <circle className="o c3" cx="15" cy="18" r="3" />
      <circle className="o c3" cx="29" cy="15" r="3.5" />
      <circle className="o c3" cx="36" cy="23" r="2.2" />
      {eyes(20, 28, 34, 2.2)}
      <path className="o k-line" d="M22 39q2 1.5 4 0" />
    </>
  ),
  2: (
    <>
      <path
        className="o c1"
        d="M9 42V22C9 13 16 6 24 6s15 7 15 16v20l-5-4-5 4-5-4-5 4-5-4z"
      />
      <ellipse className="k" cx="19" cy="21" rx="2.4" ry="3.2" />
      <ellipse className="k" cx="29" cy="21" rx="2.4" ry="3.2" />
      <ellipse className="o c2" cx="24" cy="30" rx="3" ry="3.6" />
      <circle className="c3" cx="14" cy="27" r="2" opacity="0.8" />
      <circle className="c3" cx="34" cy="27" r="2" opacity="0.8" />
    </>
  ),
  3: (
    <>
      <path className="o c1" d="M18 25 4 14c0 9 3 16 10 18l2-3 2 3z" />
      <path className="o c1" d="M30 25 44 14c0 9-3 16-10 18l-2-3-2 3z" />
      <circle className="o c1" cx="24" cy="27" r="11" />
      <path className="o c1" d="M16 18l1-7 5 5M32 18l-1-7-5 5" />
      {eyes(20, 28, 25, 2.4)}
      <path className="o c2" d="M20 31h8l-1 1-1.5 3-1.5-3-1 0-1.5 3-1.5-3z" />
    </>
  ),
  4: (
    <>
      <path className="o c1" d="M7 38c-2-8 2-19 10-24 7-4 17-3 22 4 5 6 4 15 1 20-1 2-3 3-5 3H11c-2 0-3-1-4-3z" />
      <path className="o c2-line" d="M30 15l-3 6 4 4" />
      <path className="o k-line" d="M15 25l6 2M33 25l-6 2" />
      {eyes(18, 30, 30, 2.2)}
      <path className="o k-line" d="M20 37q4-2 8 0" />
      <path className="o c3" d="M12 18q4-6 10-6-3 4-10 6z" />
    </>
  ),
  5: (
    <>
      <path className="o c1" d="M8 26c0-3 2-5 5-5s4 2 4 5v4h-9z" />
      <path className="o c1" d="M40 20c0-3-2-5-5-5s-4 2-4 5v8h9z" />
      <rect className="o c1" x="15" y="10" width="18" height="34" rx="9" />
      <path className="o c3" d="M11 44h26" />
      <circle className="o c2" cx="24" cy="9" r="3.5" />
      {eyes(20, 28, 24, 2.2)}
      <path className="o k-line" d="M21 30q3 2.5 6 0" />
      <path className="w" d="M19 16h1M28 16h1M18 36h1M29 37h1" strokeWidth="1.5" stroke="#fff" />
    </>
  ),
  6: (
    <>
      <path className="o c2-line" d="M14 28q-3 6 0 10t0 8M21 29q-2 6 1 10M27 29q2 6-1 10M34 28q3 6 0 10t0 8" />
      <path className="o c1" d="M6 28C6 16 14 7 24 7s18 9 18 21c0 1-1 2-2 2H8c-1 0-2-1-2-2z" />
      <ellipse className="w" cx="16" cy="16" rx="3" ry="2" opacity="0.6" />
      {eyes(19, 29, 21, 2.3)}
      <path className="o k-line" d="M21 25.5q3 2 6 0" />
    </>
  ),
  7: (
    <>
      <path className="o c1" d="M6 44c0-16 8-30 18-30s18 14 18 30z" />
      <ellipse className="o c3" cx="24" cy="32" rx="9" ry="8" />
      <path className="k-line o" d="M15 24q2-2 4 0M29 24q2-2 4 0" />
      <ellipse className="o c2" cx="24" cy="28" rx="3.6" ry="2.6" />
      <path className="o c3" d="M8 40l-3-3 2-1-1-3 4 2M40 40l3-3-2-1 1-3-4 2" />
      <path className="o k-line" d="M22 34q2 1.5 4 0" />
    </>
  ),
  8: (
    <>
      <path className="o c3-line" d="M8 22 2 16M5 19l-3 1M40 22l6-6M43 19l3 1" />
      <circle className="o c1" cx="24" cy="27" r="16" />
      {eyes(18, 30, 23, 2.4)}
      <path className="o c2" d="M24 27l9 2-9 2z" />
      <circle className="k" cx="19" cy="34" r="1" />
      <circle className="k" cx="23" cy="35.5" r="1" />
      <circle className="k" cx="27" cy="35" r="1" />
      <ellipse className="w" cx="16" cy="16" rx="3" ry="1.8" opacity="0.8" />
    </>
  ),
  9: (
    <>
      <path className="o c1" d="M24 44c-9 0-15-6-15-14 0-7 5-11 7-18 3 4 4 6 4 9 2-5 4-11 9-16 0 7 6 11 8 17 2 5 2 9 1 11-2 7-7 11-14 11z" />
      <path className="o c3" d="M24 43c-5 0-8-3-8-8 0-4 3-6 5-10 1 3 3 4 4 6 1-2 2-4 3-5 2 3 4 6 4 9 0 5-4 8-8 8z" />
      {eyes(20, 28, 33, 2.2)}
      <path className="o k-line" d="M22 38q2 1.5 4 0" />
    </>
  ),
  10: (
    <>
      <path className="o c1" d="M4 42c0-15 8-27 20-27s20 12 20 27c0 1-1 2-3 2H7c-2 0-3-1-3-2z" />
      <path className="o c2" d="M14 16 12 5l7 5 5-7 5 7 7-5-2 11z" />
      <circle className="o c3" cx="24" cy="11" r="1.8" />
      <ellipse className="w" cx="14" cy="26" rx="2.5" ry="4" opacity="0.55" />
      <path className="o k-line" d="M15 25l6 2.5M33 25l-6 2.5" />
      {eyes(19, 29, 30, 2.6)}
      <path className="o k" d="M18 36q6 5 12 0z" />
    </>
  ),
  11: (
    <>
      <rect className="o c1" x="9" y="8" width="30" height="24" rx="5" />
      <rect className="o c1" x="12" y="30" width="24" height="14" rx="4" />
      <rect className="o c1" x="2" y="24" width="8" height="14" rx="3" />
      <rect className="o c1" x="38" y="24" width="8" height="14" rx="3" />
      <path className="o c3" d="M9 13c5-3 9 1 14-2 4-2 8 0 11-1 3 0 5 1 5 3v2c-10 0-20 0-30 0z" />
      <rect className="o c2" x="15" y="18" width="18" height="6" rx="3" />
      <circle className="w" cx="21" cy="21" r="1.6" />
      <circle className="w" cx="27" cy="21" r="1.6" />
      <path className="o k-line" d="M19 28h10" />
    </>
  ),
  12: (
    <>
      <path className="o c1" d="M8 6l9 9h14l9-9 1 17c0 11-8 20-17 20S7 34 7 23z" />
      <path className="o c3" d="M12 10l3 5M36 10l-3 5" />
      <path className="o c2" d="M15 9l3-6 3 5 3-6 3 6 3-5 3 6-9 3z" />
      <path className="o c3" d="M15 30c3 6 6 8 9 8s6-2 9-8c-3 2-6 3-9 3s-6-1-9-3z" />
      <path className="o k-line" d="M14 21l6 2M34 21l-6 2" />
      {eyes(18, 30, 25, 2.2)}
      <path className="o k" d="M22 31h4l-2 2.5z" />
      <path className="o w" d="M20 35l1 3 1-3M26 35l1 3 1-3" />
    </>
  ),
  13: (
    <>
      <ellipse className="o c3" cx="8" cy="34" rx="5" ry="4" />
      <path className="o c3" d="M10 42h6v3h-6zM32 42h6v3h-6z" />
      <path className="o c1" d="M10 40c0-12 6-21 16-21s16 9 16 21z" />
      <path className="o c2" d="M18 22l3-6 3 5 3-6 3 6 3-4 1 6" />
      <path className="o c2-line" d="M18 32h16M26 23v17" />
      <path className="o c2" d="M24 14c-3-3-1-7 1-10 0 3 3 4 3 7 0 2-2 4-4 3z" />
      <circle className="k" cx="6" cy="33" r="1.4" />
      <path className="o k-line" d="M3 36h3" />
    </>
  ),
  14: (
    <>
      <path className="o c1" d="M4 22c8-2 14-2 20-2s12 0 20 2c-6 3-14 4-20 4S10 25 4 22z" />
      <path className="o c1" d="M14 21 22 2l4 6 2-1-2 13z" />
      <path className="o c3" d="M15 18h13l-.5 3H14.5z" />
      <path className="o c2" d="M12 26c0 10 5 17 12 17s12-7 12-17z" />
      {eyes(19, 29, 31, 2.2)}
      <path className="o k-line" d="M20 37q4 3 8 0" />
      <path className="o k" d="M24 33l1.5 2.5h-3z" />
      <path className="o c3" d="M38 8a5 5 0 1 0 3 8 4 4 0 1 1-3-8z" />
    </>
  ),
};

/** 관문 보스: their own larger-than-life shapes (ids match the roster's wall designs). */
const WALL_SHAPES: Record<number, React.ReactNode> = {
  // 고대 용: a horned head with a long snout, a fierce eye and a row of teeth.
  100: (
    <>
      <path className="o c2" d="M12 14 6 2l12 8zM30 10l8-9 2 14z" />
      <path className="o c1" d="M6 30c0-11 8-19 19-19 8 0 14 4 17 10l4 2-1 6-6 1c-2 7-8 12-16 12H14c-5 0-8-5-8-12z" />
      <path className="o w" d="M18 38l2 4 2-4 2 4 2-4 2 4 2-4" />
      <path className="o c3" d="M28 22c2-3 6-3 7 0-2 2-5 2-7 0z" />
      <circle className="k" cx="31.5" cy="22" r="1.5" />
      <path className="o k-line" d="M27 18l8-2" />
      <circle className="k" cx="43" cy="26" r="1" />
      <path className="o c2-line" d="M10 26c3-1 5 0 7 2M9 32c3-1 5 0 7 2" />
    </>
  ),
  // 성채 골렘: a walking fortress with battlements, a gate mouth and one glowing eye slit.
  101: (
    <>
      <path className="o c1" d="M8 14h5v-4h5v4h4v-4h5v4h4v-4h5v4h4v28H8z" />
      <rect className="o c1" x="2" y="22" width="7" height="14" rx="2" />
      <rect className="o c1" x="39" y="22" width="7" height="14" rx="2" />
      <rect className="o c3" x="14" y="20" width="20" height="5" rx="2.5" />
      <path className="w" d="M17 22.5h14" stroke="#fff" strokeWidth="1.5" />
      <path className="o c2" d="M18 42V34c0-4 3-6 6-6s6 2 6 6v8z" />
      <path className="o k-line" d="M21 42v-7M24 42v-8M27 42v-7" />
      <path className="o c2-line" d="M12 30h4M32 30h4M12 36h3M33 36h3" />
    </>
  ),
  // 심해 크라켄: a huge domed head over a crown of curling tentacles.
  102: (
    <>
      <path className="o c1" d="M6 34c-4 4-2 10 3 9M14 36c-3 5 0 9 4 8M34 36c3 5 0 9-4 8M42 34c4 4 2 10-3 9" />
      <path className="o c1" d="M20 37c-1 4 1 8 4 8s5-4 4-8" />
      <path className="o c1" d="M7 26C7 13 14 4 24 4s17 9 17 22c0 6-4 11-17 11S7 32 7 26z" />
      <circle className="o c3" cx="15" cy="12" r="2" />
      <circle className="o c3" cx="31" cy="9" r="2.5" />
      <circle className="o c3" cx="35" cy="17" r="1.6" />
      <ellipse className="o w" cx="17" cy="25" rx="4" ry="4.5" />
      <ellipse className="o w" cx="31" cy="25" rx="4" ry="4.5" />
      <circle className="k" cx="18" cy="26" r="2" />
      <circle className="k" cx="30" cy="26" r="2" />
      <path className="o c2" d="M20 32q4 3 8 0z" />
    </>
  ),
  // 망각의 흑기사: a great helm with a visor slit, a plume and pauldrons.
  103: (
    <>
      <path className="o c2" d="M24 5c6-4 14-2 16 4-5-1-9 0-13 3z" />
      <path className="o c1" d="M4 40c0-6 4-10 10-10h20c6 0 10 4 10 10v4H4z" />
      <path className="o c1" d="M12 30V18c0-7 5-12 12-12s12 5 12 12v12c0 3-3 5-6 5H18c-3 0-6-2-6-5z" />
      <path className="o c3" d="M14 20h20v4H14z" />
      <path className="k" d="M16 21.2h16v1.6H16z" />
      <path className="o c2-line" d="M24 26v7M20 28v4M28 28v4" />
      <circle className="o c3" cx="9" cy="38" r="2" />
      <circle className="o c3" cx="39" cy="38" r="2" />
    </>
  ),
  // 별의 눈: an eye the size of a moon, held up by feathered wings and star points.
  104: (
    <>
      <path className="o c2" d="M10 24C2 22 0 14 2 8c4 4 8 5 12 6M38 24c8-2 10-10 8-16-4 4-8 5-12 6" />
      <path className="o c2" d="M6 32c-4 2-5 7-3 10 3-2 6-3 9-6M42 32c4 2 5 7 3 10-3-2-6-3-9-6" />
      <path className="o c3" d="M24 0l2 6 6 1-5 3 2 6-5-4-5 4 2-6-5-3 6-1z" />
      <circle className="o c1" cx="24" cy="28" r="15" />
      <ellipse className="o w" cx="24" cy="28" rx="10" ry="7" />
      <circle className="o c2" cx="24" cy="28" r="5" />
      <circle className="k" cx="24" cy="28" r="2.4" />
      <circle className="w" cx="25.5" cy="26.5" r="1" />
    </>
  ),
};

export function MonsterArt({
  speciesId,
  tier = 0,
  size = 36,
  silhouette = false,
  className = '',
}: {
  speciesId: number;
  tier?: number;
  size?: number;
  silhouette?: boolean;
  className?: string;
}) {
  const p = SPECIES_PALETTE[speciesId] ?? SPECIES_PALETTE[0];
  const body = tier > 0 && speciesId < 10 ? TIER_BODY[(tier - 1) % TIER_BODY.length] : p[0];
  const style = { '--p1': body, '--p2': p[1], '--p3': p[2] } as React.CSSProperties;
  return (
    <svg
      className={`raid-art ${silhouette ? 'is-silhouette' : ''} ${className}`.trim()}
      viewBox="0 0 48 48"
      width={size}
      height={size}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      {SPECIES_SHAPES[speciesId] ?? SPECIES_SHAPES[0]}
    </svg>
  );
}

/**
 * A raid boss: a monster shape in the boss's own colours, with its tier's mark (horns, a
 * crown, an aura ring), inside a frame; 관문 보스 get a bigger double frame.
 */
export function RaidBossArt({
  art,
  wall = false,
  size = 36,
  silhouette = false,
  className = '',
}: {
  art: { shape: number; colors: readonly [string, string, string]; mark: number };
  wall?: boolean;
  size?: number;
  silhouette?: boolean;
  className?: string;
}) {
  const style = { '--p1': art.colors[0], '--p2': art.colors[1], '--p3': art.colors[2] } as React.CSSProperties;
  return (
    <svg
      className={`raid-art raid-boss-art ${wall ? 'is-wall' : ''} ${silhouette ? 'is-silhouette' : ''} ${className}`.trim()}
      viewBox="-6 -8 60 60"
      width={size}
      height={size}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      {art.mark === 3 && <circle className="o raid-boss-aura" cx="24" cy="26" r="27" />}
      {wall && <rect className="o raid-boss-frame" x="-4" y="-6" width="56" height="56" rx="10" />}
      {WALL_SHAPES[art.shape] ?? SPECIES_SHAPES[art.shape] ?? SPECIES_SHAPES[0]}
      {art.mark === 1 && <path className="o c3" d="M10 14 4 -2l12 10zM38 14l6-16-12 10z" />}
      {art.mark >= 2 && <path className="o raid-crown" d="M14 6 12 -6l6 5 6-7 6 7 6-5-2 12z" />}
    </svg>
  );
}

/**
 * The sword grows with each form: a longer, wider blade, a richer guard, runes, flames and
 * finally star rays. A gem sits in the guard from +5 and the edge shines from +10.
 */
const WEAPON_PALETTE: readonly Palette[] = [
  [ART.brown, '#8A5A2B', 'var(--green)'],
  [ART.bronze, '#9C5A1C', 'var(--orange)'],
  [ART.steel, '#5E6E78', 'var(--blue)'],
  ['#C8B8FF', 'var(--purple)', 'var(--blue)'],
  ['var(--red)', ART.gold, 'var(--orange)'],
  [ART.gold, 'var(--blue)', ART.snow],
];

const BLADES: readonly string[] = [
  'M20.5 30V10c0-3 1.5-6 3.5-6s3.5 3 3.5 6v20z',
  'M20.5 30V9l3.5-6 3.5 6v21z',
  'M20 30V7l4-6 4 6v23z',
  'M18.5 30V8l5.5-7 5.5 7v22z',
  'M18 30c-1-4 1-7 0-11s1-8 2-11l4-7 4 7c1 3 3 7 2 11s1 7 0 11z',
  'M18 30V8l6-8 6 8v22z',
];

export function WeaponArt({
  form,
  plus = 0,
  size = 24,
  className = '',
}: {
  form: number;
  plus?: number;
  size?: number;
  className?: string;
}) {
  const f = Math.min(form, WEAPON_PALETTE.length - 1);
  const p = WEAPON_PALETTE[f];
  const style = { '--p1': p[0], '--p2': p[1], '--p3': p[2] } as React.CSSProperties;
  return (
    <svg
      className={`raid-art raid-weapon ${plus >= 10 ? 'is-honed' : ''} ${className}`.trim()}
      viewBox="0 0 48 48"
      width={size}
      height={size}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      <g transform="rotate(45 24 24)">
        {f === 5 && <path className="o raid-weapon-rays" d="M24 -4v6M12 2l3 5M36 2l-3 5M8 14h6M34 14h6" />}
        <path className="o c1" d={BLADES[f]} />
        {plus >= 10 && <path className="raid-weapon-edge" d={f === 0 ? 'M26 28V10' : 'M26.5 28V8'} />}
        <path className="w" d="M23.2 27V9" stroke="#fff" strokeWidth="1.6" opacity="0.6" />
        {f >= 2 && <path className="o c2-line" d="M24 26V12" />}
        {f === 3 && <path className="o c3-line" d="M21.5 12l2.5 2.5 2.5-2.5M21.5 20l2.5 2.5 2.5-2.5" />}
        {f === 4 && <path className="o c3" d="M24 26c-2-3 0-6 0-9 2 3 2 6 0 9z" />}
        {f <= 1 && <rect className="o c2" x={f === 0 ? 16 : 14} y="29" width={f === 0 ? 16 : 20} height="5" rx="2.5" />}
        {f === 2 && <path className="o c2" d="M12 30h24l-2 4H14z M10 31.5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M34 31.5a2 2 0 1 0 4 0 2 2 0 1 0-4 0" />}
        {f === 3 && <path className="o c2" d="M9 27c4 1 8 3 10 3h10c2 0 6-2 10-3-1 4-5 7-10 7H19c-5 0-9-3-10-7z" />}
        {f === 4 && <path className="o c2" d="M6 26c4 0 7 3 12 4h12c5-1 8-4 12-4-2 5-6 8-12 8H18c-6 0-10-3-12-8z" />}
        {f === 5 && <path className="o c2" d="M10 30l4-3 3 3h14l3-3 4 3-4 4H14z" />}
        <rect className="o c2" x="21.5" y="34" width="5" height="9" rx="2" />
        <circle className="o c3" cx="24" cy="45" r={f >= 3 ? 3 : 2.6} />
        {plus >= 5 && <path className="o raid-weapon-gem" d="M24 28.5l2.5 3-2.5 3-2.5-3z" />}
        {f === 5 && <path className="o c2" d="M24 13l1.5 3 3 .4-2.3 2 .6 3-2.8-1.5-2.8 1.5.6-3-2.3-2 3-.4z" />}
      </g>
    </svg>
  );
}

const JOB_PALETTE: readonly Palette[] = [
  [ART.brown, ART.beige, 'var(--green)'],
  ['var(--blue)', ART.steel, ART.snow],
  [ART.steel, 'var(--blue)', 'var(--red)'],
  ['var(--purple)', ART.gold, ART.snow],
  [ART.gold, 'var(--red)', 'var(--blue)'],
];

/** The hero's emblem: a shield that grows a helmet, a bolt and finally a crown with the job. */
export function HeroEmblem({ job, size = 40 }: { job: number; size?: number }) {
  const p = JOB_PALETTE[Math.min(job, JOB_PALETTE.length - 1)];
  const style = { '--p1': p[0], '--p2': p[1], '--p3': p[2] } as React.CSSProperties;
  return (
    <svg className="raid-art" viewBox="0 0 48 48" width={size} height={size} style={style} aria-hidden="true" focusable="false">
      <path className="o c1" d="M24 4l17 6v12c0 11-7 19-17 23C14 41 7 33 7 22V10z" />
      <path className="o c2" d="M24 10l11 4v8c0 7-5 13-11 16-6-3-11-9-11-16v-8z" />
      {job === 0 && <path className="o c3" d="M24 16v16M19 21h10" />}
      {job === 1 && <path className="o c3" d="M18 31l12-14M18 17l12 14" />}
      {job === 2 && <path className="o c3" d="M17 25c0-5 3-8 7-8s7 3 7 8v4H17zM17 24h14M24 17v12" />}
      {job === 3 && <path className="o c3" d="M26 14l-6 11h5l-3 9 8-12h-5l3-8z" />}
      {job >= 4 && (
        <>
          <path className="o c3" d="M16 30l-1-11 5 4 4-7 4 7 5-4-1 11z" />
          <circle className="o w" cx="24" cy="24" r="1.6" />
        </>
      )}
    </svg>
  );
}

export function CoinIcon({ size = 16 }: { size?: number }) {
  return (
    <svg className="raid-art raid-coin" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <circle className="o c-gold" cx="12" cy="12" r="9" />
      <path className="o c-gold-line" d="M12 7v10M9.5 9.5h4a1.5 1.5 0 0 1 0 3h-3a1.5 1.5 0 0 0 0 3h4" />
    </svg>
  );
}

export function CoreIcon({ size = 16 }: { size?: number }) {
  return (
    <svg className="raid-art raid-core" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <path className="o c-core" d="M12 2l7 7-7 13-7-13z" />
      <path className="w" d="M9 9h6" stroke="#fff" strokeWidth="1.5" opacity="0.7" />
    </svg>
  );
}

/** Line icons for the seven skills, in the order of `SKILLS`. */
export function SkillIcon({ id, size = 22 }: { id: number; size?: number }) {
  const paths: Record<number, React.ReactNode> = {
    0: <path d="M5 19C9 11 13 7 19 5M5 13c3-4 6-6 10-7" />,
    1: <path d="M12 3v18M3 12h18M7 7l10 10M17 7 7 17" />,
    2: (
      <>
        <ellipse cx="12" cy="7" rx="7" ry="3" />
        <path d="M5 7v5c0 1.7 3 3 7 3s7-1.3 7-3V7M5 12v5c0 1.7 3 3 7 3s7-1.3 7-3v-5" />
      </>
    ),
    3: (
      <>
        <circle cx="12" cy="12" r="3" />
        <circle cx="12" cy="12" r="8" strokeDasharray="3 3" />
      </>
    ),
    4: <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4" />,
    5: <path d="M13 2 5 14h6l-1 8 8-12h-6z" />,
    6: <path d="M4 8h11a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M5 16h6" />,
  };
  return (
    <svg
      className="raid-skill-icon"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {paths[id]}
    </svg>
  );
}
