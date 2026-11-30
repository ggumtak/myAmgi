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

// --- Gear ---------------------------------------------------------------------------------

const FAMILY_PALETTE: readonly Palette[] = [
  ['#B9783F', '#F3DDB6', 'var(--green)'], // 모험가: leather, linen
  ['var(--green)', '#7A4B2A', 'var(--yellow)'], // 숲 수호자: leaves, bark
  ['#BFE8FF', 'var(--blue)', '#F4FAFF'], // 서리: ice, deep blue
  ['var(--red)', 'var(--orange)', 'var(--yellow)'], // 화염: ember
  ['var(--yellow)', 'var(--purple)', '#F4FAFF'], // 별빛: gold, night violet
];

/** A family's small emblem, drawn on the piece (none for 모험가; a gem for uniques). */
function Motif({ family, x, y }: { family: number; x: number; y: number }) {
  const t = `translate(${x} ${y})`;
  switch (family) {
    case 1:
      return <path className="o raid-motif m-leaf" transform={t} d="M-4 4c0-6 3-8 8-8 0 5-3 8-8 8zM-4 4l5-5" />;
    case 2:
      return <path className="o raid-motif m-frost" transform={t} d="M0-5v10M-4.3-2.5l8.6 5M-4.3 2.5l8.6-5" />;
    case 3:
      return <path className="o raid-motif m-flame" transform={t} d="M0 5c-3 0-4-2-4-4 0-3 3-4 3-7 2 2 1 4 3 5 1-1 1-2 1-3 1 2 1 3 1 5 0 2-2 4-4 4z" />;
    case 4:
      return <path className="o raid-motif m-star" transform={t} d="M0-5l1.5 3.3 3.5.4-2.6 2.4.7 3.6L0 3l-3.1 1.7.7-3.6L-5-1.3l3.5-.4z" />;
    case 5:
      return <path className="o c3" transform={t} d="M0-4l3.5 4L0 4l-3.5-4z" />;
    default:
      return null;
  }
}

/** Shapes per slot in three looks: plain (일반·고급), knightly (희귀·영웅), regal (전설). */
function GearShape({ slot, look, family }: { slot: number; look: number; family: number }) {
  switch (slot) {
    case 0: // 투구
      return look === 0 ? (
        <>
          <path className="o c1" d="M9 31c0-11 7-19 15-19s15 8 15 19z" />
          <path className="o c2-line" d="M24 12v19M15 17c3 2 6 3 9 3s6-1 9-3" />
          <path className="o c2" d="M6 30h36a2 2 0 0 1 0 5H6a2 2 0 0 1 0-5z" />
          <Motif family={family} x={31} y={23} />
        </>
      ) : (
        <>
          {look === 2 && <path className="o c3" d="M13 13 11 3l6 4 7-6 7 6 6-4-2 10z" />}
          <path className="o c2" d="M22 11c-1-5 2-9 7-10-1 4 1 6-2 10z" />
          <path className="o c1" d="M9 33v-8c0-10 6-16 15-16s15 6 15 16v8c0 5-3 8-7 8h-3V31H19v10h-3c-4 0-7-3-7-8z" />
          <path className="o c2" d="M13 22h22v5H13z" />
          <path className="k" d="M16 23.7h16v1.6H16z" />
          <Motif family={family} x={24} y={16} />
          {look === 2 && <circle className="o w" cx="24" cy="6.5" r="1.8" />}
        </>
      );
    case 1: // 갑옷
      return look === 0 ? (
        <>
          <path className="o c1" d="M15 8 6 15l3 8 5-2v20h20V21l5 2 3-8-9-7c-2 3-5 4-9 4s-7-1-9-4z" />
          <path className="o c2" d="M14 31h20v4H14z" />
          <path className="o c2-line" d="M20 10c1 3 2 4 4 4s3-1 4-4" />
          <Motif family={family} x={24} y={23} />
        </>
      ) : (
        <>
          {look === 2 && <path className="o c3" d="M9 14 4 44h40l-5-30z" />}
          <path className="o c1" d="M15 9h18l5 5v11c0 9-6 15-14 18-8-3-14-9-14-18V14z" />
          <circle className="o c2" cx="10" cy="15" r="6" />
          <circle className="o c2" cx="38" cy="15" r="6" />
          <path className="o c2-line" d="M24 13v24M17 30c4 3 10 3 14 0" />
          <Motif family={family} x={24} y={22} />
          {look === 2 && <path className="o w" d="M24 33l2.5 3-2.5 3-2.5-3z" />}
        </>
      );
    case 2: // 장갑
      return (
        <>
          <path className="o c1" d="M15 31V18c0-4 3-7 7-7h6c4 0 6 3 6 7v13z" />
          <path className="o c1" d="M33 22c3-1 7 0 7 3 0 4-3 6-7 7z" />
          {look >= 1 && <path className="o c2" d="M17 14h4v4h-4zM22 13h4v4h-4zM27 14h4v4h-4z" />}
          {look === 0 ? (
            <path className="o c2" d="M13 31h23a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H13a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z" />
          ) : (
            <path className="o c2" d="M10 31h29l-3 11H13z" />
          )}
          {look === 2 && <path className="o c3" d="M10 31 7 26l6 5M39 31l3-5-6 5" />}
          <Motif family={family} x={24} y={24} />
          {look === 2 && <path className="o c3" d="M24 34l3 3-3 3-3-3z" />}
        </>
      );
    case 3: // 반지
      return (
        <>
          {look === 2 && <path className="o raid-gear-rays" d="M24 2v4M14 6l2 3M34 6l-2 3M10 14h4M34 14h4" />}
          <path className="o c1" fillRule="evenodd" d="M24 18a13 13 0 1 0 0.01 0zM24 22.5a8.5 8.5 0 1 1-0.01 0z" />
          {look === 2 && <path className="o c2-line" d="M13.5 37a12 12 0 0 0 21 0" />}
          {look === 0 ? (
            <circle className="o c3" cx="24" cy="18" r="4" />
          ) : (
            <>
              <path className="o c2" d="M18 20l2-4M30 20l-2-4" />
              <path className="o c3" d={look === 2 ? 'M24 6l8 8-8 9-8-9z' : 'M24 9l6 6-6 7-6-7z'} />
              <path className="w" d={look === 2 ? 'M21 13l3-3' : 'M22 14l2-2'} stroke="#fff" strokeWidth="1.5" />
            </>
          )}
        </>
      );
    default: // 목걸이
      return (
        <>
          {look === 0 ? (
            <path className="o c2-line raid-gear-cord" d="M8 6c2 16 8 22 16 22s14-6 16-22" />
          ) : (
            <path className="o raid-gear-chain" d="M8 6c2 16 8 22 16 22s14-6 16-22" />
          )}
          {look === 2 && <path className="o c1" d="M15 30c-5-1-8 2-9 5 4 0 6-1 9-3zM33 30c5-1 8 2 9 5-4 0-6-1-9-3z" />}
          {look === 0 ? (
            <path className="o c1" d="M20 27h8l-4 13z" />
          ) : look === 1 ? (
            <>
              <circle className="o c1" cx="24" cy="34" r="8" />
              <Motif family={family} x={24} y={34} />
            </>
          ) : (
            <>
              <path className="o c3" d="M24 26l8 9-8 10-8-10z" />
              <path className="w" d="M21 33l3-4" stroke="#fff" strokeWidth="1.5" />
            </>
          )}
        </>
      );
  }
}

/**
 * A piece of gear. Rarer pieces look richer: knightly shapes from 희귀, regal ones (crown,
 * cape, big gems) at 전설; 영웅 adds sparkles and 전설 rays behind the piece.
 */
export function GearArt({
  slot,
  family,
  rarity,
  palette,
  size = 40,
  silhouette = false,
}: {
  slot: number;
  family: number;
  rarity: number;
  palette?: readonly [string, string, string];
  size?: number;
  silhouette?: boolean;
}) {
  const p = palette ?? FAMILY_PALETTE[family] ?? FAMILY_PALETTE[0];
  const style = { '--p1': p[0], '--p2': p[1], '--p3': p[2] } as React.CSSProperties;
  const look = rarity >= 4 ? 2 : rarity >= 2 ? 1 : 0;
  return (
    <svg
      className={`raid-art raid-gear ${silhouette ? 'is-silhouette' : ''}`.trim()}
      viewBox="0 0 48 48"
      width={size}
      height={size}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      {rarity >= 4 && !silhouette && <path className="raid-gear-glow" d="M24 24 2 14M24 24 6 40M24 24l18 16M24 24l22-10M24 24V0" />}
      <GearShape slot={slot} look={look} family={family} />
      {rarity >= 3 && !silhouette && (
        <path className="raid-gear-sparkle" d="M41 4l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1zM6 36l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
      )}
    </svg>
  );
}

/** A piece in its rarity frame (영웅 doubled, 전설 with corner gems), with its level. */
export function GearTile({
  gear,
  level = 0,
  size = 44,
  silhouette = false,
  className = '',
}: {
  gear: { slot: number; family: number; rarity: number; palette?: readonly [string, string, string] };
  level?: number;
  size?: number;
  silhouette?: boolean;
  className?: string;
}) {
  return (
    <span className={`raid-gear-tile rarity-${gear.rarity} ${silhouette ? 'is-unknown' : ''} ${className}`.trim()}>
      <GearArt slot={gear.slot} family={gear.family} rarity={gear.rarity} palette={gear.palette} size={size} silhouette={silhouette} />
      {level > 0 && <span className="raid-gear-lv tabular">{level}</span>}
    </span>
  );
}
