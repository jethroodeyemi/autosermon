/**
 * What a slide, a macro or a timer can do on the Live page's switcher: read
 * from what was saved, named, and turned into the press it stands for. The
 * same for this computer's switcher and an ATEM, as the panel's own keys are.
 */
import type { Id, SlideAction } from './types'
import { PIP_POSITIONS, SUPER_LAYOUTS, SWITCHER_STYLES, type AudioMix, type SwitcherCommand, type SwitcherStyle, type SwitcherView } from './switcher'

type SwitcherAction = Extract<SlideAction, { kind: 'switcher' }>

/** A Switcher action without its id and kind. */
export type SwitcherCall = SwitcherAction extends infer A ? (A extends SwitcherAction ? Omit<A, 'id' | 'kind'> : never) : never

/** An ATEM numbers its macros from 0, and has at most a hundred. */
const ATEM_MACROS = 100
/** More upstream or downstream keys, or media players, than any switcher has. */
const MOST = 8

export const PLAYER_OPS: ReadonlyArray<{ id: 'play' | 'pause' | 'restart'; label: string }> = [
  { id: 'play', label: 'Play' },
  { id: 'pause', label: 'Pause' },
  { id: 'restart', label: 'Restart' }
]
export const AUDIO_MIXES: ReadonlyArray<{ id: AudioMix; label: string }> = [
  { id: 'on', label: 'On' },
  { id: 'afv', label: 'AFV' },
  { id: 'off', label: 'Off' }
]

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() && v.length <= 200 ? v : null)
const count = (v: unknown, below: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < below ? v : null)
const oneOf = <T extends string>(v: unknown, all: ReadonlyArray<{ id: T }>): T | null => all.find((x) => x.id === v)?.id ?? null

/** One as it was saved or asked for, or null when it is not one: nothing is guessed (shared/slide-actions.ts). */
export const readSwitcherAction = (raw: Record<string, unknown>): SwitcherCall | null => {
  switch (raw.op) {
    case 'cut':
    case 'preview': {
      const source = text(raw.source)
      return source ? { op: raw.op, source } : null
    }
    case 'auto':
      return { op: 'auto' }
    case 'style': {
      const style = oneOf(raw.style, SWITCHER_STYLES)
      return style ? { op: 'style', style } : null
    }
    case 'key':
    case 'dsk': {
      const index = count(raw.index, MOST)
      return index !== null && typeof raw.on === 'boolean' ? { op: raw.op, index, on: raw.on } : null
    }
    case 'pip': {
      if (raw.position === null) return { op: 'pip', position: null }
      const position = oneOf(raw.position, PIP_POSITIONS)
      return position ? { op: 'pip', position } : null
    }
    case 'super': {
      const layout = oneOf(raw.layout, SUPER_LAYOUTS)
      return layout ? { op: 'super', layout } : null
    }
    case 'player': {
      const index = count(raw.index, MOST)
      const what = oneOf(raw.do, PLAYER_OPS)
      return index !== null && what ? { op: 'player', index, do: what } : null
    }
    case 'audio': {
      const channel = text(raw.channel)
      const mix = oneOf(raw.mix, AUDIO_MIXES)
      return channel && mix ? { op: 'audio', channel, mix } : null
    }
    case 'macro': {
      const index = count(raw.index, ATEM_MACROS)
      return index !== null ? { op: 'macro', index } : null
    }
    case 'black':
      return typeof raw.on === 'boolean' ? { op: 'black', on: raw.on } : null
    default:
      return null
  }
}

const quoted = (name: string | undefined): string => (name ? `“${name}”` : '(missing)')
const label = <T extends string>(id: T, all: ReadonlyArray<{ id: T; label: string }>): string => all.find((x) => x.id === id)?.label ?? id
const onOff = (on: boolean): string => (on ? 'on' : 'off')

/** Auto's name in a menu or a list: on its own it could be the app's Auto. */
export const AUTO_LABEL = 'Auto (Preview to Program)'

/** What one does, in a few words: "Cut to “Choir”", "Key 1 on". */
export const describeSwitcherAction = (
  a: SwitcherCall,
  names: { source?: (key: string) => string | undefined; channel?: (id: string) => string | undefined; atemMacro?: (index: number) => string | undefined } = {}
): string => {
  switch (a.op) {
    case 'cut':
      return `Cut to ${quoted(names.source?.(a.source))}`
    case 'preview':
      return `Preview ${quoted(names.source?.(a.source))}`
    case 'auto':
      return AUTO_LABEL
    case 'style':
      return `${label(a.style, SWITCHER_STYLES)} transition`
    case 'key':
      return `Key ${a.index + 1} ${onOff(a.on)}`
    case 'dsk':
      return `DSK ${a.index + 1} ${onOff(a.on)}`
    case 'pip':
      return a.position ? `Picture in picture: ${label(a.position, PIP_POSITIONS)}` : 'Picture in picture off'
    case 'super':
      return `Super source: ${label(a.layout, SUPER_LAYOUTS)}`
    case 'player':
      return `${label(a.do, PLAYER_OPS)} media player ${a.index + 1}`
    case 'audio':
      return `Audio ${quoted(names.channel?.(a.channel))} ${a.mix === 'afv' ? 'AFV' : onOff(a.mix === 'on')}`
    case 'macro': {
      const name = names.atemMacro?.(a.index)
      return `ATEM macro ${name ? `“${name}”` : a.index + 1}`
    }
    case 'black':
      return a.on ? 'Fade to black' : 'Up from black'
  }
}

/**
 * The press one stands for on the switcher as it is: null when it cannot be
 * done there (a source or a key it does not have, no such macro), and `done`
 * when it is that way already.
 */
export const switcherPress = (a: SwitcherCall, v: SwitcherView): SwitcherCommand | 'done' | null => {
  if (v.status !== 'connected') return null
  switch (a.op) {
    case 'cut':
    case 'preview':
      return v.sources.some((s) => s.key === a.source) ? { kind: a.op === 'cut' ? 'program' : 'preview', source: a.source } : null
    case 'auto':
      return { kind: 'auto' }
    case 'style':
      return (a.style === 'dve' && !v.transition.dve) || (a.style === 'sting' && !v.transition.sting) ? null : { kind: 'style', style: a.style }
    case 'key': {
      const key = v.keys[a.index]
      // A key with nothing in it would put nothing on air.
      return !key || (a.on && key.fill === null) ? null : { kind: 'keyOnAir', key: a.index, on: a.on }
    }
    case 'dsk': {
      const dsk = v.dsks[a.index]
      return !dsk || (a.on && dsk.fill === null) ? null : { kind: 'dskOnAir', dsk: a.index, on: a.on }
    }
    case 'pip':
      if (!v.keys[0]) return null
      // Off is the key off: it stays the box it is.
      return a.position ? { kind: 'pip', on: true, position: a.position } : { kind: 'keyOnAir', key: 0, on: false }
    case 'super':
      return v.super ? { kind: 'super', set: { layout: a.layout } } : null
    case 'player': {
      if (!v.players[a.index]?.clip) return null
      return a.do === 'restart' ? { kind: 'player', player: a.index, begin: true, playing: true } : { kind: 'player', player: a.index, playing: a.do === 'play' }
    }
    case 'audio':
      return v.audio?.channels.some((c) => c.id === a.channel) ? { kind: 'audio', channel: a.channel, mix: a.mix } : null
    case 'macro': {
      const id = String(a.index)
      return v.kind === 'atem' && v.macros.some((m) => m.id === id) ? { kind: 'macro', id } : null
    }
    case 'black': {
      // One button that toggles: pressed only when the program is not already as asked, or on its way there.
      const { black, active } = v.fade
      return (active ? !black : black) === a.on ? 'done' : { kind: 'fadeToBlack' }
    }
  }
}

/** What the switcher has that an action can name, for the menus that make one and the lists that name them. */
export interface SwitcherOffers {
  atem: boolean
  sources: Array<[string, string]>
  styles: SwitcherStyle[]
  keys: number
  dsks: number
  layouts: boolean
  players: number
  channels: Array<[Id, string]>
  macros: Array<[string, string]>
}

export const switcherOffers = (v: SwitcherView | undefined): SwitcherOffers => ({
  atem: v?.kind === 'atem',
  sources: (v?.sources ?? []).map((s) => [s.key, s.long]),
  styles: SWITCHER_STYLES.filter((s) => (s.id !== 'dve' || v?.transition.dve) && (s.id !== 'sting' || v?.transition.sting)).map((s) => s.id),
  keys: v?.keys.length ?? 0,
  dsks: v?.dsks.length ?? 0,
  layouts: !!v?.super,
  players: v?.players.length ?? 0,
  channels: (v?.audio?.channels ?? []).map((c) => [c.id, c.name]),
  macros: v?.kind === 'atem' ? v.macros.map((m) => [m.id, m.name]) : []
})
