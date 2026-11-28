import type { SVGProps } from 'react';

/* Settings-only icons, drawn like ui/Icons.tsx (24px grid, round 2.2 strokes). */

interface IconProps extends SVGProps<SVGSVGElement> {
  size?: number;
  strokeWidth?: number;
}

const base = (size: number, strokeWidth: number, rest: SVGProps<SVGSVGElement>) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': rest['aria-label'] ? undefined : true,
  ...rest,
});

export function IconInfo({ size = 20, strokeWidth = 2.2, ...rest }: IconProps) {
  return (
    <svg {...base(size, strokeWidth, rest)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5" />
      <circle cx="12" cy="7.5" r="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconWrench({ size = 20, strokeWidth = 2.2, ...rest }: IconProps) {
  return (
    <svg {...base(size, strokeWidth, rest)}>
      <path d="M14.7 6.3a4 4 0 0 0 5.2 5.2l-8.6 8.6a2.1 2.1 0 0 1-3-3l8.6-8.6a4 4 0 0 1-2.2-2.2Z" />
      <path d="M14.7 6.3a4 4 0 0 1 5.2-3.4l-2.6 2.6.3 2.3 2.3.3 2.6-2.6a4 4 0 0 1-3.4 5.2" />
    </svg>
  );
}

export function IconArchive({ size = 20, strokeWidth = 2.2, ...rest }: IconProps) {
  return (
    <svg {...base(size, strokeWidth, rest)}>
      <rect x="3" y="4" width="18" height="5" rx="1.5" />
      <path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9" />
      <path d="M10 13h4" />
    </svg>
  );
}

export function IconPalette({ size = 20, strokeWidth = 2.2, ...rest }: IconProps) {
  return (
    <svg {...base(size, strokeWidth, rest)}>
      <path d="M12 3a9 9 0 0 0 0 18c1.1 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.8-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8Z" />
      <circle cx="7.5" cy="11" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="10" cy="7" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="7.5" r="1.1" fill="currentColor" stroke="none" />
    </svg>
  );
}
