/**
 * The AutoSermon mark: an A drawn like a steeple, crossed by a live waveform
 * ("Signal A"). Drawn in the text colour around it, so it follows the theme;
 * build/brand holds the same drawing as files.
 */
import React from 'react'

export const LogoMark: React.FC<{ size?: number; className?: string; style?: React.CSSProperties }> = ({
  size = 18,
  className,
  style
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    className={className}
    style={{ flex: 'none', display: 'block', ...style }}
    aria-hidden
    focusable="false"
  >
    <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <path strokeWidth={8} d="M10 56 32 9l22 47" />
      <path strokeWidth={4} d="M18 42h4l3-6 4 10 4-14 4 12 3-4h6" />
    </g>
  </svg>
)
