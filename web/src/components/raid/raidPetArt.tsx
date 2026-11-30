import type React from 'react';

/**
 * Pets, eggs and pet food (spec §11) in the raid's flat style. Each species has three stages:
 * a round baby, a grown form with its own features, and a final form with something grand
 * (wings, a crown of horns, a halo, many tails). Colours come in through `--p1`…`--p3`.
 */

type Palette = readonly [string, string, string];

const PET_PALETTE: readonly Palette[] = [
  ['var(--orange)', '#FFF3E0', 'var(--red)'], // 여우
  ['#F4FAFF', 'var(--pink)', 'var(--yellow)'], // 토끼
  ['var(--green)', 'var(--yellow)', 'var(--red)'], // 용
  ['#B9783F', '#F3DDB6', 'var(--yellow)'], // 부엉이
  ['var(--green)', '#9A6A3F', '#A7B0B6'], // 거북
  ['var(--purple)', '#F4FAFF', 'var(--yellow)'], // 고양이
  ['#D98A3A', '#F3DDB6', 'var(--yellow)'], // 다람쥐
  ['#F4FAFF', '#5B4A6B', 'var(--blue)'], // 양
];

const eyes = (lx: number, rx: number, y: number, r = 2.4) => (
  <>
    <circle className="k" cx={lx} cy={y} r={r} />
    <circle className="k" cx={rx} cy={y} r={r} />
    <circle className="w" cx={lx + 0.8} cy={y - 0.8} r={r * 0.38} />
    <circle className="w" cx={rx + 0.8} cy={y - 0.8} r={r * 0.38} />
  </>
);
const sparkle = (x: number, y: number, r = 2.5) => (
  <path className="o raid-pet-star" d={`M${x} ${y - r}l${r * 0.3} ${r * 0.7} ${r * 0.7} ${r * 0.3}-${r * 0.7} ${r * 0.3}-${r * 0.3} ${r * 0.7}-${r * 0.3}-${r * 0.7}-${r * 0.7}-${r * 0.3} ${r * 0.7}-${r * 0.3}z`} />
);

function Fox({ stage }: { stage: number }) {
  const tail = 'M28 38c10 2 16-6 14-15-3 5-8 8-14 8z';
  return (
    <>
      {stage === 2 ? (
        [-30, 0, 30].map((a) => (
          <g key={a} transform={`rotate(${a} 30 36)`}>
            <path className="o c1" d={tail} />
            <path className="o c2" d="M42 23c-1 4-3 6-5 7 2-3 3-5 5-7z" />
          </g>
        ))
      ) : (
        <>
          <path className="o c1" d={stage === 0 ? 'M28 38c7 1 11-4 10-10-2 3-5 5-10 5z' : tail} />
          {stage === 1 && <path className="o c3" d="M41 24c1-3 0-6-2-8 0 3-2 4-2 6 1 2 3 2 4 2z" />}
        </>
      )}
      <ellipse className="o c1" cx="22" cy="36" rx="10" ry="8" />
      <ellipse className="o c2" cx="22" cy="38" rx="5" ry="5" />
      <path className="o c1" d="M13 17 11 5l9 7zM31 17l2-12-9 7z" />
      <path className="o c3" d="M13 14 12.5 8l4 3.5zM31 14l.5-6-4 3.5z" />
      <circle className="o c1" cx="22" cy="22" r="10" />
      <path className="o c2" d="M14 25c3 6 13 6 16 0-4 2-12 2-16 0z" />
      {eyes(18, 26, 21)}
      <circle className="k" cx="22" cy="27" r="1.4" />
      {stage >= 1 && <path className="o c3" d="M22 12c-2 2-2 4 0 5 2-1 2-3 0-5z" />}
      {stage === 2 && (
        <>
          <path className="o c3" d="M4 12c2-1 4 0 4 2-1 2-3 2-4 0zM42 6c2-1 4 0 4 2-1 2-3 2-4 0z" />
          {sparkle(8, 32)}
        </>
      )}
    </>
  );
}

function Rabbit({ stage }: { stage: number }) {
  const ry = [6, 9, 11][stage];
  return (
    <>
      {stage === 2 && <path className="o c3" d="M8 18a17 17 0 0 1 32 0 14 14 0 0 0-32 0z" />}
      <ellipse className="o c1" cx="18" cy={16 - ry / 2} rx="4" ry={ry} transform={`rotate(-12 18 ${16 - ry / 2})`} />
      <ellipse className="o c1" cx="30" cy={16 - ry / 2} rx="4" ry={ry} transform={`rotate(12 30 ${16 - ry / 2})`} />
      <ellipse className="c2" cx="18" cy={16 - ry / 2} rx="1.8" ry={ry - 3} transform={`rotate(-12 18 ${16 - ry / 2})`} />
      <ellipse className="c2" cx="30" cy={16 - ry / 2} rx="1.8" ry={ry - 3} transform={`rotate(12 30 ${16 - ry / 2})`} />
      <circle className="o c1" cx="24" cy="36" r="10" />
      <circle className="o c1" cx="24" cy="24" r="10" />
      {eyes(20, 28, 23)}
      <circle className="c2" cx="16.5" cy="27" r="2" opacity="0.8" />
      <circle className="c2" cx="31.5" cy="27" r="2" opacity="0.8" />
      <path className="o c2" d="M22.5 26.5h3l-1.5 1.6z" />
      <path className="o k-line" d="M22 29.5q2 1.5 4 0" />
      {stage >= 1 && <path className="o c3" d="M26 14a4 4 0 1 1-4-3 3 3 0 1 0 4 3z" />}
      {stage === 2 && (
        <>
          {sparkle(7, 26)}
          {sparkle(42, 30, 2)}
        </>
      )}
    </>
  );
}

function Dragon({ stage }: { stage: number }) {
  return (
    <>
      {stage >= 1 && (
        <path
          className="o c3"
          d={stage === 2 ? 'M15 30 1 12c0 10 3 17 10 21zM33 30l14-18c0 10-3 17-10 21z' : 'M15 31 5 21c0 7 2 11 7 13zM33 31l10-10c0 7-2 11-7 13z'}
        />
      )}
      <path className="o c1" d="M31 39c6 2 11 0 13-5-3 1-7 1-10-1z" />
      <ellipse className="o c1" cx="24" cy="35" rx="10" ry="9" />
      <ellipse className="o c2" cx="24" cy="37" rx="5.5" ry="6" />
      <path className="o c2-line" d="M19.5 35h9M19.5 39h9" />
      <path
        className="o c2"
        d={stage === 0 ? 'M17 13l-1-4 4 3zM31 13l1-4-4 3z' : stage === 1 ? 'M16 14l-3-8 6 5zM32 14l3-8-6 5z' : 'M16 14C11 10 10 4 13 1c0 5 3 8 6 10zM32 14c5-4 6-10 3-13 0 5-3 8-6 10z'}
      />
      <ellipse className="o c1" cx="24" cy="21" rx="11" ry="9" />
      <path className="o c1" d="M18 25c0 4 3 6 6 6s6-2 6-6z" />
      <circle className="k" cx="22" cy="27" r="0.9" />
      <circle className="k" cx="26" cy="27" r="0.9" />
      {eyes(19, 29, 19)}
      {stage === 2 && <path className="o c3" d="M18 12l2-5 2 3 2-5 2 5 2-3 2 5z" />}
      {stage >= 1 && <path className="o c3" d="M24 44l1-3h-2z" />}
    </>
  );
}

function Owl({ stage }: { stage: number }) {
  return (
    <>
      {stage >= 1 && <path className="o c1" d="M13 14l-1-8 6 5zM35 14l1-8-6 5z" />}
      <path className="o c1" d="M9 31c0-13 7-21 15-21s15 8 15 21-7 13-15 13S9 44 9 31z" />
      <path className="o c1" d="M9 30c-3 4-3 9 0 11 2-2 3-6 3-9zM39 30c3 4 3 9 0 11-2-2-3-6-3-9z" />
      <ellipse className="o c2" cx="24" cy="35" rx="8" ry="7" />
      <path className="o c1-line raid-pet-feather" d="M20 33l2 2 2-2 2 2 2-2M21 37l1.5 1.5L24 37l1.5 1.5L27 37" />
      <circle className="o c2" cx="18" cy="22" r="6" />
      <circle className="o c2" cx="30" cy="22" r="6" />
      {eyes(18, 30, 22, 3)}
      {stage === 1 && <path className="o k-line" d="M12 22a6 6 0 0 0 12 0 6 6 0 0 0-12 0M24 22a6 6 0 0 0 12 0 6 6 0 0 0-12 0" />}
      <path className="o c3" d="M22 26h4l-2 4z" />
      {stage === 2 && (
        <>
          <path className="o c3" d="M24 3l2 4.5 5 .5-3.7 3.3 1 4.8L24 13.6l-4.3 2.5 1-4.8L17 8l5-.5z" />
          {sparkle(24, 36, 2.6)}
        </>
      )}
    </>
  );
}

function Turtle({ stage }: { stage: number }) {
  return (
    <>
      <ellipse className="o c1" cx="12" cy="40" rx="4" ry="3" />
      <ellipse className="o c1" cx="33" cy="40" rx="4" ry="3" />
      <circle className="o c1" cx="39" cy="30" r="6.5" />
      {eyes(38, 41.5, 29, 1.6)}
      <path className="o k-line" d="M38 33q2 1 3.5 0" />
      {stage === 2 && (
        <>
          <path className="o c3" d="M14 20 21 8l6 9 4-5 6 9z" />
          <path className="o raid-pet-trunk" d="M24 18v-6" />
          <circle className="o c1" cx="24" cy="8" r="5" />
        </>
      )}
      <path className="o c2" d="M5 37c0-11 8-18 17-18s17 7 17 18z" />
      <path className="o c3-line raid-pet-shell" d="M10 37l4-8h10l4 8M14 29l3-8M24 29l-3-8M24 29l6 0 5 8" />
      <path className="o c1" d="M4 37h36v2H4z" />
      {stage === 1 && (
        <>
          <ellipse className="o c3" cx="15" cy="22" rx="4" ry="3" />
          <ellipse className="o c3" cx="27" cy="20" rx="3" ry="2.5" />
        </>
      )}
    </>
  );
}

function Cat({ stage }: { stage: number }) {
  return (
    <>
      {stage === 2 && <circle className="o raid-pet-halo" cx="22" cy="26" r="21" />}
      <path className="o c1" d="M30 42c9 0 12-7 9-14-1-3-4-3-4 0 2 5 0 9-5 9z" />
      {stage === 2 && sparkle(38, 26, 3)}
      <ellipse className="o c1" cx="22" cy="36" rx="10" ry="8" />
      <path className="o c1" d="M13 17l-1-10 8 6zM31 17l1-10-8 6z" />
      <path className="o c2" d="M13.5 14l-.5-5 4 3zM30.5 14l.5-5-4 3z" />
      <circle className="o c1" cx="22" cy="22" r="10" />
      {eyes(18, 26, 21, 2.6)}
      <path className="o c3" d="M21 25h2l-1 1.4z" />
      <path className="o k-line" d="M20 28q2 1.5 4 0M8 24h6M8 28l6-1M30 24h6M30 27l6 1" />
      {stage >= 1 && sparkle(22, 14, 2.6)}
      {stage === 2 && (
        <>
          {sparkle(5, 10, 2)}
          {sparkle(42, 8, 2)}
        </>
      )}
    </>
  );
}

function Squirrel({ stage }: { stage: number }) {
  return (
    <>
      <path className="o c1" d="M27 42c11 0 17-8 15-18-1-9-9-13-15-9 7 0 9 5 9 11-1 6-5 9-9 9z" />
      <path className="o c2-line" d="M33 18c4 2 6 6 5 11" />
      {stage >= 1 && <path className="o c3" d="M38 20l-3 6h3l-2 6 5-8h-3l2-4z" />}
      {stage === 2 && <path className="o raid-pet-bolt" d="M4 10l4 4-2 1 4 4M44 4l-3 4 2 1-3 4" />}
      <ellipse className="o c1" cx="20" cy="36" rx="8.5" ry="8" />
      <ellipse className="o c2" cx="20" cy="38" rx="4.5" ry="5" />
      <circle className="o c1" cx="13" cy="15" r="3.5" />
      <circle className="o c1" cx="27" cy="15" r="3.5" />
      <circle className="o c1" cx="20" cy="23" r="9" />
      {eyes(16.5, 23.5, 22, 2.2)}
      <circle className="c2" cx="14" cy="26" r="2.4" />
      <circle className="c2" cx="26" cy="26" r="2.4" />
      <path className="o w" d="M19 27h2v2.5h-2z" />
      {stage === 2 && <path className="o c3" d="M15 11l2-4 3 3 3-3 2 4z" />}
    </>
  );
}

function Sheep({ stage }: { stage: number }) {
  const puff = stage === 0 ? 0 : 1.5;
  return (
    <>
      {stage === 2 && (
        <>
          <path className="o raid-pet-rainbow" d="M6 22a18 18 0 0 1 36 0" />
          <path className="o c3" d="M10 30C2 28 0 21 2 16c3 4 6 6 9 7zM38 30c8-2 10-9 8-14-3 4-6 6-9 7z" />
        </>
      )}
      <path className="o c2" d="M17 41v4M29 41v4" />
      <circle className="o c1" cx="15" cy="33" r={7 + puff} />
      <circle className="o c1" cx="33" cy="33" r={7 + puff} />
      <circle className="o c1" cx="20" cy="38" r={6 + puff} />
      <circle className="o c1" cx="28" cy="38" r={6 + puff} />
      <circle className="o c1" cx="24" cy="29" r={8 + puff} />
      <circle className="o c1" cx="24" cy="15" r={6 + puff} />
      <path className="o c2" d="M15 22c-3 0-5-2-4-4 2-1 4 0 5 2zM33 22c3 0 5-2 4-4-2-1-4 0-5 2z" />
      <ellipse className="o c2" cx="24" cy="23" rx="7" ry="8" />
      <circle className="w" cx="21" cy="22" r="1.8" />
      <circle className="w" cx="27" cy="22" r="1.8" />
      <circle className="k" cx="21.3" cy="22.3" r="0.9" />
      <circle className="k" cx="27.3" cy="22.3" r="0.9" />
      <path className="o raid-pet-mouth" d="M22 27q2 1.5 4 0" />
      {stage >= 1 && <path className="o c3" d="M38 10c-2 3-3 5-1 6s3-1 1-6z" />}
    </>
  );
}

const SHAPES = [Fox, Rabbit, Dragon, Owl, Turtle, Cat, Squirrel, Sheep];

export function PetArt({
  species,
  stage = 0,
  size = 48,
  silhouette = false,
  className = '',
}: {
  species: number;
  stage?: number;
  size?: number;
  silhouette?: boolean;
  className?: string;
}) {
  const p = PET_PALETTE[species] ?? PET_PALETTE[0];
  const style = { '--p1': p[0], '--p2': p[1], '--p3': p[2] } as React.CSSProperties;
  const Shape = SHAPES[species] ?? Fox;
  // A baby is drawn smaller, standing on the same ground.
  const scale = [0.8, 0.92, 1][stage] ?? 1;
  return (
    <svg
      className={`raid-art raid-pet ${silhouette ? 'is-silhouette' : ''} ${className}`.trim()}
      viewBox="0 0 48 48"
      width={size}
      height={size}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      <g transform={`translate(24 46) scale(${scale}) translate(-24 -46)`}>
        <Shape stage={stage} />
      </g>
    </svg>
  );
}

/** An egg with up to three crack stages as it nears hatching. */
export function EggArt({ cracks = 0, size = 48, className = '' }: { cracks?: number; size?: number; className?: string }) {
  return (
    <svg className={`raid-art raid-egg ${className}`.trim()} viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" focusable="false">
      <path className="o c-egg" d="M24 4c9 0 15 14 15 24 0 9-7 16-15 16S9 37 9 28C9 18 15 4 24 4z" />
      <circle className="c-egg-spot" cx="18" cy="20" r="3" />
      <circle className="c-egg-spot" cx="29" cy="15" r="2" />
      <circle className="c-egg-spot" cx="30" cy="32" r="3.5" />
      <circle className="c-egg-spot" cx="17" cy="35" r="2" />
      {cracks >= 1 && <path className="o k-line" d="M15 24l4 3 3-3 3 3" />}
      {cracks >= 2 && <path className="o k-line" d="M25 27l3-2 4 3 3-2" />}
      {cracks >= 3 && <path className="o k-line" d="M22 24l1-5-2-3M32 26l1 5-3 3" />}
    </svg>
  );
}

/** 펫 간식: a little bone-shaped biscuit. */
export function FoodIcon({ size = 18 }: { size?: number }) {
  return (
    <svg className="raid-art raid-food" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <path className="o c-food" d="M6 9a3 3 0 1 1 3-3l6 6a3 3 0 1 1 3 3 3 3 0 1 1-3 3l-6-6a3 3 0 1 1-3-3z" />
    </svg>
  );
}
