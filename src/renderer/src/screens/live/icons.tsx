/** The panel's pictures: wipe patterns, DVE moves, box places and super source layouts, drawn as the hardware's keys have them. */
import React from 'react'
import { PIP_POSITIONS, SUPER_LAYOUTS, type DveMove, type PipPosition, type WipePattern } from '@shared/switcher'
import { boxRect } from '@shared/switcher-picture'

/** A 16 by 10 frame with what is in it. */
const Frame: React.FC<React.PropsWithChildren> = ({ children }) => (
  <svg viewBox="0 0 16 10" width="19" height="12" aria-hidden style={{ display: 'block', overflow: 'visible' }}>
    <rect x="0.4" y="0.4" width="15.2" height="9.2" rx="0.8" fill="none" stroke="currentColor" strokeWidth="0.8" opacity="0.55" />
    {children}
  </svg>
)

const PATTERNS: Record<WipePattern, string> = {
  leftToRight: 'M0 0h8v10H0z',
  topToBottom: 'M0 0h16v5H0z',
  horizontalBarnDoor: 'M5 0h6v10H5z',
  verticalBarnDoor: 'M0 3h16v4H0z',
  cornersIn: 'M0 0h5v3H0zM11 0h5v3h-5zM0 7h5v3H0zM11 7h5v3h-5z',
  rectangle: 'M4.5 2.8h7v4.4h-7z',
  diamond: 'M8 1.4 13.4 5 8 8.6 2.6 5z',
  circle: 'M8 1.8a3.2 3.2 0 1 1 0 6.4 3.2 3.2 0 0 1 0-6.4z',
  topLeftBox: 'M0 0h9v6H0z',
  topRightBox: 'M7 0h9v6H7z',
  bottomRightBox: 'M7 4h9v6H7z',
  bottomLeftBox: 'M0 4h9v6H0z',
  topCenterBox: 'M4 0h8v6H4z',
  rightCenterBox: 'M8 2h8v6H8z',
  bottomCenterBox: 'M4 4h8v6H4z',
  leftCenterBox: 'M0 2h8v6H0z',
  topLeftDiagonal: 'M0 0h16L0 10z',
  topRightDiagonal: 'M0 0h16v10z'
}

export const PatternIcon: React.FC<{ pattern: WipePattern }> = ({ pattern }) => (
  <Frame>
    <path d={PATTERNS[pattern]} fill="currentColor" />
  </Frame>
)

const TURN: Record<string, number> = { Up: 0, Right: 90, Down: 180, Left: 270 }

/** A push slides the new picture in whole; a squeeze presses the old one against the side. */
export const MoveIcon: React.FC<{ move: DveMove }> = ({ move }) => {
  const way = move.replace(/^(push|squeeze)/, '')
  const upright = way === 'Up' || way === 'Down'
  const side: Record<string, string> = { Up: 'M1 1h14v1.6H1z', Down: 'M1 7.4h14V9H1z', Left: 'M1 1h1.8v8H1z', Right: 'M13.2 1H15v8h-1.8z' }
  return (
    <Frame>
      <g transform={`rotate(${TURN[way]} 8 5) translate(8 5) scale(${upright ? 0.9 : 1.25})`}>
        <path d="M0-3.4 3-.2H1.1v3.6h-2.2V-.2H-3z" fill="currentColor" />
      </g>
      {move.startsWith('squeeze') && <path d={side[way]} fill="currentColor" />}
    </Frame>
  )
}

export const PipIcon: React.FC<{ position: PipPosition }> = ({ position }) => {
  const at = PIP_POSITIONS.find((p) => p.id === position)
  if (!at) return null
  const r = boxRect(at.place)
  return (
    <Frame>
      <rect x={r.left * 16} y={r.top * 10} width={r.width * 16} height={r.height * 10} fill="currentColor" />
    </Frame>
  )
}

export const LayoutIcon: React.FC<{ layout: string }> = ({ layout }) => (
  <Frame>
    {SUPER_LAYOUTS.find((l) => l.id === layout)?.boxes.map((b, i) => {
      if (!b) return null
      const r = boxRect(b)
      return <rect key={i} x={r.left * 16 + 0.3} y={r.top * 10 + 0.3} width={r.width * 16 - 0.6} height={r.height * 10 - 0.6} fill="currentColor" />
    })}
  </Frame>
)

/** An eyedropper: takes a colour off the screen. */
export const DropperIcon: React.FC = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden>
    <path d="M9 4.5 11.4 2A1.8 1.8 0 0 1 14 4.6L11.5 7M7.6 5l3.400 3.400M8.700 6.200 3 11.900V13.500h1.600l5.700-5.700" />
  </svg>
)

export const UpIcon: React.FC<{ down?: boolean }> = ({ down }) => (
  <svg viewBox="0 0 10 6" width="10" height="6" aria-hidden style={{ display: 'block', transform: down ? 'scaleY(-1)' : undefined }}>
    <path d="M5 0l5 6H0z" fill="currentColor" />
  </svg>
)
