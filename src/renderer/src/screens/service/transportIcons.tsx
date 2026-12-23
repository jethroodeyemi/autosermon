/**
 * The transport's icons: the media controls' and the Audio tab's, one set,
 * drawn as lines like the rest of the desk's icons. Text glyphs such as ⏮
 * and ▶ come out as coloured emoji on Windows and Mac.
 */
import React from 'react'

const glyph = (children: React.ReactNode, size = 15): React.JSX.Element => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
)

export const RestartIcon = (): React.JSX.Element => glyph(<><path d="M6 5v14" /><path d="M18 6l-9 6 9 6z" /></>)
export const BackIcon = (): React.JSX.Element => glyph(<><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /></>)
export const ForwardIcon = (): React.JSX.Element => glyph(<><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 4v5h-5" /></>)
export const PreviousIcon = (): React.JSX.Element => glyph(<><path d="M6 5v14" /><path d="M18 6l-9 6 9 6z" fill="currentColor" /></>)
export const NextIcon = (): React.JSX.Element => glyph(<><path d="M18 5v14" /><path d="M6 6l9 6-9 6z" fill="currentColor" /></>)
export const PlayIcon = ({ size }: { size?: number }): React.JSX.Element => glyph(<path d="M7 5l12 7-12 7z" fill="currentColor" />, size)
export const PauseIcon = ({ size }: { size?: number }): React.JSX.Element => glyph(<><path d="M8 5v14" /><path d="M16 5v14" /></>, size)
export const LoopIcon = ({ size }: { size?: number }): React.JSX.Element =>
  glyph(<><path d="M17 2l4 4-4 4" /><path d="M3 11V9a3 3 0 0 1 3-3h15" /><path d="M7 22l-4-4 4-4" /><path d="M21 13v2a3 3 0 0 1-3 3H3" /></>, size)
export const SoundIcon = ({ on }: { on: boolean }): React.JSX.Element =>
  glyph(
    on ? (
      <><path d="M11 5L6 9H2v6h4l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5a10 10 0 0 1 0 14" /></>
    ) : (
      <><path d="M11 5L6 9H2v6h4l5 4z" /><path d="M22 9l-6 6M16 9l6 6" /></>
    )
  )
export const ClearIcon = (): React.JSX.Element => glyph(<path d="M6 6l12 12M18 6L6 18" />)
/** A track in the Audio tab's list. */
export const NoteIcon = ({ size }: { size?: number }): React.JSX.Element =>
  glyph(<><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></>, size)
