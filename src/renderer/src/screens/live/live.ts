/**
 * What every part of the Live page works with: the switcher as it is now, one
 * call that presses it, and which palettes are open.
 */
import { appLanguage, tr } from '@shared/i18n'
import { createContext, useContext } from 'react'
import type { StreamSettings, StreamState } from '@shared/types'
import { DSK_COUNT, KEY_COUNT, OWN_SOURCES, defaultDsk, defaultKey, type SwitcherCommand, type SwitcherView } from '@shared/switcher'

/** The palettes beside the panel, in their order. */
export type PaletteId =
  | 'auto'
  | 'transition'
  | `key${number}`
  | `dsk${number}`
  | 'super'
  | 'players'
  | 'colors'
  | 'camera'
  | 'audio'
  | 'macros'
  | 'outputs'
  | 'recording'
  | 'streaming'

export interface Live {
  state: StreamState
  view: SwitcherView
  stream: StreamSettings
  /** An ATEM that is not connected: nothing on the panel does anything. */
  off: boolean
  /** One press on the switcher; one that could not be made says why. */
  act: (command: SwitcherCommand) => void
  /** Anything else asked of the app, failures said the same way. */
  run: (what: () => Promise<unknown>) => Promise<void>
  /** The camera the Camera palette is on. */
  camera: string | null
  pickCamera: (source: string) => void
  /** Opens a palette and brings it into view. */
  show: (palette: PaletteId) => void
  /** Settings → Live, at a tab. */
  settings: (tab?: string) => void
}

export const LiveContext = createContext<Live | null>(null)

export const useLive = (): Live => {
  const live = useContext(LiveContext)
  if (!live) throw new Error('Outside the Live page.')
  return live
}

/**
 * An ATEM that has not answered has nothing to lay the panel out by: until it
 * does, the panel has the keys any switcher has.
 */
const UNANSWERED: Pick<SwitcherView, 'sources' | 'keys' | 'dsks'> = {
  sources: OWN_SOURCES.filter((s) => s.kind !== 'slides'),
  keys: Array.from({ length: KEY_COUNT }, () => ({ ...defaultKey(), onAir: false })),
  dsks: Array.from({ length: DSK_COUNT }, () => ({ ...defaultDsk(), tie: false, active: false, clock: null }))
}
export const laidOut = (live: Live): Live => (live.view.sources.length > 0 ? live : { ...live, view: { ...live.view, ...UNANSWERED } })

/** A label after a name: "Camera 1 white balance". English writes it small there; other languages may not. */
export const inName = (label: string): string => (appLanguage() === 'en' ? label.toLowerCase() : label)

/** What a source is called: on its key when `short`. */
export const nameOf = (view: Pick<SwitcherView, 'sources' | 'keySources' | 'outSources'>, key: string | null, short = false): string => {
  if (!key) return tr('None')
  const s = [...view.sources, ...view.keySources, ...view.outSources].find((x) => x.key === key)
  return s ? (short ? s.short : s.long) : tr('Not connected')
}
