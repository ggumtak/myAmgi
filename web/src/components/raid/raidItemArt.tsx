import type React from 'react';

/**
 * Item art for the raid (chests, resources): inline SVGs in the style of `raidArt.tsx` (2 px
 * dark outline, flat `--p1`…`--p3` fills, e-ink black on white via raid.css).
 */

type Palette = readonly [string, string, string];

const CHEST_PALETTE: readonly Palette[] = [
  ['#B9783F', '#7D878D', 'var(--yellow)'], // 나무: planks, iron bands, brass lock
  ['#C9D6DF', '#6E7D87', 'var(--blue)'], // 은: silver, dark steel, sapphire
  ['var(--yellow)', '#C26A1E', 'var(--red)'], // 금: gold, bronze, ruby
  ['var(--purple)', 'var(--yellow)', '#F4FAFF'], // 용사: violet, gold trim, star
];

/**
 * A chest seen from the front. The lid is its own group (`.raid-chest-lid`) so the opening
 * animation can lift it; `open` draws it lifted, with the glow of what is inside.
 */
export function ChestArt({
  type,
  size = 48,
  open = false,
  className = '',
}: {
  type: number;
  size?: number;
  open?: boolean;
  className?: string;
}) {
  const p = CHEST_PALETTE[type] ?? CHEST_PALETTE[0];
  const style = { '--p1': p[0], '--p2': p[1], '--p3': p[2] } as React.CSSProperties;
  const rich = type >= 1;
  return (
    <svg
      className={`raid-art raid-chest ${open ? 'is-open' : ''} ${className}`.trim()}
      viewBox="0 0 48 48"
      width={size}
      height={size}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      {open && <path className="raid-chest-glow" d="M10 24 4 6M17 22 14 2M24 22V0M31 22l3-20M38 24l6-18" />}
      <path className="o c1" d="M5 24h38v15c0 2-1.5 4-4 4H9c-2.5 0-4-2-4-4z" />
      {type === 0 && <path className="o k-line raid-chest-plank" d="M5 31.5h38M5 37h38" />}
      <path className="o c2" d="M11 24h5v19h-5zM32 24h5v19h-5z" />
      {rich && <path className="o c3" d="M5 40h38v-2H5z" />}
      <g className="raid-chest-lid">
        <path className="o c1" d="M5 24v-6c0-6 5-10 11-10h16c6 0 11 4 11 10v6z" />
        <path className="o c2" d="M11 24V10.5c1.5-1 3-2 5-2.5V24zM32 8c2 .5 3.5 1.5 5 2.5V24h-5z" />
        {type === 3 && <path className="o c2" d="M20 9.5l4-4 4 4-4 4z" />}
        <path className="o c2" d="M4 22h40v4H4z" />
      </g>
      <rect className="o c3" x="20" y="22" width="8" height="9" rx="2" />
      {type === 3 ? (
        <path className="k" d="M24 24l.9 1.9 2 .3-1.5 1.4.4 2-1.8-1-1.8 1 .4-2-1.5-1.4 2-.3z" />
      ) : (
        <path className="k" d="M24 24.5a1.4 1.4 0 0 1 .8 2.6V29h-1.6v-1.9a1.4 1.4 0 0 1 .8-2.6z" />
      )}
      {type === 2 && (
        <>
          <circle className="w" cx="9" cy="16" r="1.2" />
          <circle className="w" cx="39" cy="33" r="1.2" />
        </>
      )}
    </svg>
  );
}

/** 룬 가루: a little pouch with rune sparks. */
export function DustIcon({ size = 18 }: { size?: number }) {
  return (
    <svg className="raid-art raid-dust" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <path className="o c-dust" d="M8 9c-3 2-4 5-4 8 0 3 3 5 8 5s8-2 8-5c0-3-1-6-4-8z" />
      <path className="o c-dust-tie" d="M8 9h8l1-3-2-1-3 2-3-2-2 1z" />
      <path className="o w" d="M12 13l1 2 2 .5-2 .5-1 2-1-2-2-.5 2-.5z" />
    </svg>
  );
}

/** 기억 조각: a pale blue crystal shard. */
export function ShardIcon({ size = 18 }: { size?: number }) {
  return (
    <svg className="raid-art raid-shard" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <path className="o c-shard" d="M12 2l6 7-2 12h-8L6 9z" />
      <path className="o c-shard-face" d="M12 2v19M6 9h12" />
    </svg>
  );
}
