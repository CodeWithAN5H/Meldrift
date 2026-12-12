import { useId } from 'react';

/**
 * The Meldrift mark: two shards of one obsidian plate, parted along a tilted
 * rift. Mint above, indigo below. The rift is the "drift"; the shape they make
 * together is the "meld", which is what the start-up animation plays out.
 */
export function MeldriftMark({ size = 26 }: { size?: number }) {
  const id = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role="img"
      aria-label="Meldrift"
      className="md-mark"
    >
      <defs>
        <linearGradient id={`${id}-top`} x1="16" y1="5.4" x2="16" y2="16.1" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7CF8E2" />
          <stop offset="100%" stopColor="#1CB79C" />
        </linearGradient>
        <linearGradient id={`${id}-bottom`} x1="16" y1="26.6" x2="16" y2="15.95" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8B78FF" />
          <stop offset="100%" stopColor="#4C36CC" />
        </linearGradient>
      </defs>
      <path
        className="md-mark__half md-mark__half--top"
        d="M16 5.4 L26.6 14.9 L5.4 16.1 Z"
        fill={`url(#${id}-top)`}
      />
      <path
        className="md-mark__half md-mark__half--bottom"
        d="M16 26.6 L26.6 15.95 L5.4 17.15 Z"
        fill={`url(#${id}-bottom)`}
      />
    </svg>
  );
}
