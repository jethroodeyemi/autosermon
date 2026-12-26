/**
 * The pictures a macro's tile can carry (shared/macros.ts MACRO_ICONS), drawn
 * as line icons in the tile's text colour, with the names Change Icon lists.
 */
import { tr } from '@shared/i18n'
import React from 'react'
import { isMacroIcon, type MacroIcon } from '@shared/macros'

export const MACRO_ICON_LABEL: Record<MacroIcon, string> = {
  get macro() { return tr('Macro') },
  get play() { return tr('Play') },
  get stop() { return tr('Stop') },
  get record() { return tr('Record') },
  get broadcast() { return tr('Broadcast') },
  get camera() { return tr('Camera') },
  get microphone() { return tr('Microphone') },
  get music() { return tr('Music') },
  get message() { return tr('Message') },
  get layers() { return tr('Layers') },
  get timer() { return tr('Timer') },
  get screen() { return tr('Screen') },
  get light() { return tr('Light') },
  get star() { return tr('Star') },
  get bell() { return tr('Bell') },
  get flag() { return tr('Flag') },
  get bolt() { return tr('Bolt') },
  get cross() { return tr('Cross') }
}

const PATHS: Record<MacroIcon, React.ReactNode> = {
  macro: (
    <>
      <path d="M4 6h12M4 12h7M4 18h7" />
      <path d="M15 12.5l6 3.75-6 3.75z" />
    </>
  ),
  play: <path d="M7 4l13 8-13 8z" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="1.5" />,
  record: <circle cx="12" cy="12" r="7" fill="currentColor" />,
  broadcast: (
    <>
      <circle cx="12" cy="12" r="2" />
      <path d="M16.24 7.76a6 6 0 0 1 0 8.49M7.76 16.24a6 6 0 0 1 0-8.49M19.07 4.93a10 10 0 0 1 0 14.14M4.93 19.07a10 10 0 0 1 0-14.14" />
    </>
  ),
  camera: (
    <>
      <rect x="2" y="6" width="14" height="12" rx="2" />
      <path d="M16 10l6-3v10l-6-3z" />
    </>
  ),
  microphone: (
    <>
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4M8 22h8" />
    </>
  ),
  music: (
    <>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </>
  ),
  message: <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  layers: (
    <>
      <path d="M12 3l9 5-9 5-9-5 9-5z" />
      <path d="M3 13l9 5 9-5" />
    </>
  ),
  timer: (
    <>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2 2M10 2h4" />
    </>
  ),
  screen: (
    <>
      <rect x="2" y="4" width="20" height="13" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </>
  ),
  light: <path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.74V16h8v-1.26A7 7 0 0 0 12 2z" />,
  star: <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />,
  bell: <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" />,
  flag: <path d="M4 22V4M4 4h13l-2 4 2 4H4" />,
  bolt: <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />,
  cross: <path d="M12 2v20M6 8h12" />
}

/** A macro's picture at `size` pixels; one this window does not know is drawn as the plain macro. */
export const MacroGlyph: React.FC<{ icon: string; size?: number }> = ({ icon, size = 20 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    {PATHS[isMacroIcon(icon) ? icon : 'macro']}
  </svg>
)
