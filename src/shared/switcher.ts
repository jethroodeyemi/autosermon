/**
 * The switcher on the Live page: what it has, how it is set, and one press on
 * it.
 *
 * The page is laid out as an ATEM Mini Extreme is, and works the same whether
 * the switcher is an ATEM on the network or this computer. Both answer with a
 * `SwitcherView` — the buses, the transition, the keys, the audio mixer, the
 * cameras, the macros — and both take a `SwitcherCommand`, so the page, the
 * assistant, a slide's actions and automatic switching need not know which it
 * is. The ATEM's view is made from what it reports about itself
 * (main/services/stream/atem-view.ts); this computer's from its own switcher
 * (main/services/stream/soft.ts), whose set-up is `SwitcherPanel`, kept with
 * the stream's settings.
 *
 * Positions and sizes are parts of the picture, 0 to 1, from its top left;
 * times are in ms; levels in dB. The ATEM's own units are its adapter's
 * business.
 *
 * Pure: types, defaults, reading back, and the geometry of the wipes and
 * boxes, which the pictures are drawn from and the tests read here.
 */
import { tr, trx } from './i18n'
import type { AudioInput, Id, StreamSourceKey, VideoInput } from './types'

/* -------------------------------------------------------------- sources */

/** What a source is, for its button's place on the panel. */
export type SwitcherSourceKind = 'input' | 'slides' | 'media' | 'super' | 'color' | 'bars' | 'black' | 'other'

export interface SwitcherSource {
  key: StreamSourceKey
  /** On its button: "Cam 1", "MP1". */
  short: string
  long: string
  kind: SwitcherSourceKind
}

/** This computer's own sources, after its cameras. */
export const OWN_SOURCES: readonly SwitcherSource[] = [
  { key: 'slides', get short() { return trx('key', 'Slides') }, get long() { return tr('Slides') }, kind: 'slides' },
  { key: 'media:1', short: 'MP1', get long() { return tr('Media player 1') }, kind: 'media' },
  { key: 'media:2', short: 'MP2', get long() { return tr('Media player 2') }, kind: 'media' },
  { key: 'super', short: 'SSrc', get long() { return tr('Super source') }, kind: 'super' },
  { key: 'color:1', get short() { return tr('Col1') }, get long() { return tr('Color 1') }, kind: 'color' },
  { key: 'color:2', get short() { return tr('Col2') }, get long() { return tr('Color 2') }, kind: 'color' },
  { key: 'bars', get short() { return tr('Bars') }, get long() { return tr('Color bars') }, kind: 'bars' },
  { key: 'black', get short() { return tr('Blk') }, get long() { return tr('Black') }, kind: 'black' }
]

/** Cameras this computer's switcher takes: the first ones in Settings → Inputs. */
export const MAX_INPUTS = 8

/** This computer's sources: its cameras by their places, then its own. */
export const appSources = (video: readonly Pick<VideoInput, 'id' | 'name'>[]): SwitcherSource[] => [
  ...video.slice(0, MAX_INPUTS).map((v): SwitcherSource => ({ key: `cam:${v.id}`, short: v.name, long: v.name, kind: 'input' })),
  ...OWN_SOURCES
]

/** What a Live screen can show besides a source: this computer's own answer to an ATEM's outputs. */
export const OUT_SOURCES: readonly SwitcherSource[] = [
  { key: 'program', short: 'PGM', get long() { return tr('Program') }, kind: 'other' },
  { key: 'preview', short: 'PVW', get long() { return tr('Preview') }, kind: 'other' },
  { key: 'multiview', short: 'M/V', get long() { return tr('Multiview') }, kind: 'other' },
  { key: 'clean', get short() { return trx('feed', 'Clean') }, get long() { return tr('Clean feed') }, kind: 'other' }
]

/** What a Live screen can show: anything this computer's switcher has, and of an ATEM what a capture device brings in. */
export const liveScreenSources = (view: { kind: 'app' | 'atem'; outSources: readonly SwitcherSource[] } | null | undefined): readonly SwitcherSource[] =>
  view?.kind === 'app' ? view.outSources : OUT_SOURCES.filter((s) => s.key === 'program' || s.key === 'multiview')

/* ---------------------------------------------------------- transitions */

export type SwitcherStyle = 'mix' | 'dip' | 'wipe' | 'dve' | 'sting'
export const SWITCHER_STYLES: ReadonlyArray<{ id: SwitcherStyle; label: string }> = [
  { id: 'mix', get label() { return tr('Mix') } },
  { id: 'dip', get label() { return tr('Dip') } },
  { id: 'wipe', get label() { return tr('Wipe') } },
  { id: 'dve', label: 'DVE' },
  { id: 'sting', get label() { return tr('Sting') } }
]

export type WipePattern =
  | 'leftToRight'
  | 'topToBottom'
  | 'horizontalBarnDoor'
  | 'verticalBarnDoor'
  | 'cornersIn'
  | 'rectangle'
  | 'diamond'
  | 'circle'
  | 'topLeftBox'
  | 'topRightBox'
  | 'bottomRightBox'
  | 'bottomLeftBox'
  | 'topCenterBox'
  | 'rightCenterBox'
  | 'bottomCenterBox'
  | 'leftCenterBox'
  | 'topLeftDiagonal'
  | 'topRightDiagonal'

/** The ATEM's patterns, by its names and in its order: a pattern's place here is its number there. */
export const WIPE_PATTERNS: ReadonlyArray<{ id: WipePattern; label: string }> = [
  { id: 'leftToRight', get label() { return tr('Left to right') } },
  { id: 'topToBottom', get label() { return tr('Top to bottom') } },
  { id: 'horizontalBarnDoor', get label() { return tr('Horizontal barn door') } },
  { id: 'verticalBarnDoor', get label() { return tr('Vertical barn door') } },
  { id: 'cornersIn', get label() { return tr('Corners in') } },
  { id: 'rectangle', get label() { return tr('Rectangle iris') } },
  { id: 'diamond', get label() { return tr('Diamond iris') } },
  { id: 'circle', get label() { return tr('Circle iris') } },
  { id: 'topLeftBox', get label() { return tr('Top left box') } },
  { id: 'topRightBox', get label() { return tr('Top right box') } },
  { id: 'bottomRightBox', get label() { return tr('Bottom right box') } },
  { id: 'bottomLeftBox', get label() { return tr('Bottom left box') } },
  { id: 'topCenterBox', get label() { return tr('Top center box') } },
  { id: 'rightCenterBox', get label() { return tr('Right center box') } },
  { id: 'bottomCenterBox', get label() { return tr('Bottom center box') } },
  { id: 'leftCenterBox', get label() { return tr('Left center box') } },
  { id: 'topLeftDiagonal', get label() { return tr('Top left diagonal') } },
  { id: 'topRightDiagonal', get label() { return tr('Top right diagonal') } }
]

/** Patterns that open from a point, which can be moved. */
const IRISES: ReadonlySet<WipePattern> = new Set(['rectangle', 'diamond', 'circle'])
export const isIris = (pattern: WipePattern): boolean => IRISES.has(pattern)

export type DveMove = 'pushUp' | 'pushDown' | 'pushLeft' | 'pushRight' | 'squeezeUp' | 'squeezeDown' | 'squeezeLeft' | 'squeezeRight'
export const DVE_MOVES: ReadonlyArray<{ id: DveMove; label: string }> = [
  { id: 'pushUp', get label() { return tr('Push up') } },
  { id: 'pushDown', get label() { return tr('Push down') } },
  { id: 'pushLeft', get label() { return tr('Push left') } },
  { id: 'pushRight', get label() { return tr('Push right') } },
  { id: 'squeezeUp', get label() { return tr('Squeeze up') } },
  { id: 'squeezeDown', get label() { return tr('Squeeze down') } },
  { id: 'squeezeLeft', get label() { return tr('Squeeze left') } },
  { id: 'squeezeRight', get label() { return tr('Squeeze right') } }
]

export interface WipeSettings {
  pattern: WipePattern
  /** The soft edge, as a part of the picture's width. */
  softness: number
  /** The border's width, as a part of the picture's width; 0 for none. */
  border: number
  /** What fills the border. */
  borderSource: StreamSourceKey | null
  /** Where an iris opens from. */
  x: number
  y: number
  reverse: boolean
  /** Every other transition runs in reverse. */
  flipFlop: boolean
}

export interface DveSettings {
  /** Null while the ATEM has a move the page does not offer. */
  move: DveMove | null
  reverse: boolean
  flipFlop: boolean
}

export interface StingSettings {
  /** The media player whose clip plays over the change: 0 or 1. */
  player: number
  durationMs: number
  /** How far into the clip the picture under it changes. */
  triggerMs: number
  /** The change under it as a mix this long; 0 for a cut. */
  mixMs: number
}

/** The panel's Effect buttons, in rows of two, as an ATEM Mini Extreme's. */
export interface EffectChoice {
  id: string
  label: string
  style: SwitcherStyle
  pattern?: WipePattern
  move?: DveMove
}
export const EFFECTS: readonly EffectChoice[] = [
  { id: 'pushUp', get label() { return tr('Push up') }, style: 'dve', move: 'pushUp' },
  { id: 'pushDown', get label() { return tr('Push down') }, style: 'dve', move: 'pushDown' },
  { id: 'pushLeft', get label() { return tr('Push left') }, style: 'dve', move: 'pushLeft' },
  { id: 'pushRight', get label() { return tr('Push right') }, style: 'dve', move: 'pushRight' },
  { id: 'circle', get label() { return tr('Circle iris') }, style: 'wipe', pattern: 'circle' },
  { id: 'rectangle', get label() { return tr('Rectangle iris') }, style: 'wipe', pattern: 'rectangle' },
  { id: 'topLeftDiagonal', get label() { return tr('Top left diagonal') }, style: 'wipe', pattern: 'topLeftDiagonal' },
  { id: 'topRightDiagonal', get label() { return tr('Top right diagonal') }, style: 'wipe', pattern: 'topRightDiagonal' },
  { id: 'leftToRight', get label() { return tr('Left to right') }, style: 'wipe', pattern: 'leftToRight' },
  { id: 'topToBottom', get label() { return tr('Top to bottom') }, style: 'wipe', pattern: 'topToBottom' },
  { id: 'mix', get label() { return tr('Mix') }, style: 'mix' },
  { id: 'dip', get label() { return tr('Dip') }, style: 'dip' }
]

/** The panel's Duration buttons, in ms. */
export const DURATIONS: readonly number[] = [500, 1000, 1500, 2000]
export const RATE_MS = { min: 100, max: 10_000 }

/* ----------------------------------------------------------------- keys */

export type KeyType = 'luma' | 'chroma' | 'pattern' | 'dve'
export const KEY_TYPES: ReadonlyArray<{ id: KeyType; label: string }> = [
  { id: 'luma', get label() { return tr('Luma') } },
  { id: 'chroma', get label() { return tr('Chroma') } },
  { id: 'pattern', get label() { return tr('Pattern') } },
  { id: 'dve', label: 'DVE' }
]

/** How brightness cuts a key's hole. */
export interface LumaLevels {
  preMultiplied: boolean
  clip: number
  gain: number
  invert: boolean
}

/** An ATEM's advanced chroma key: the colour keyed out, and how much around it goes with it. */
export interface ChromaLevels {
  color: string
  /** How solid what is not the key colour stays. */
  foreground: number
  /** How much of what is close to the key colour goes. */
  background: number
  /** The edge moved in or out: 0.5 is as cut. */
  edge: number
  /** The key colour taken out of what stays: the green cast on hair and shoulders. */
  spill: number
  /** The key colour's haze over the whole picture taken out. */
  flare: number
}

export interface PatternKey {
  pattern: WipePattern
  size: number
  softness: number
  x: number
  y: number
  invert: boolean
}

/** A box: its middle, its size against the whole picture, and what is cropped off each side of what is in it. */
export interface BoxPlace {
  x: number
  y: number
  size: number
  crop: { left: number; top: number; right: number; bottom: number }
}

export interface BoxBorder {
  on: boolean
  /** Part of the picture's width. */
  width: number
  color: string
}

export interface KeySettings {
  type: KeyType
  fill: StreamSourceKey | null
  /** A luma key's own picture for the hole; null where the fill's does it. */
  key: StreamSourceKey | null
  luma: LumaLevels
  chroma: ChromaLevels
  pattern: PatternKey
  dve: BoxPlace & { border: BoxBorder }
}

export interface DskSettings {
  fill: StreamSourceKey | null
  key: StreamSourceKey | null
  luma: LumaLevels
  /** Its own fade, for Auto. */
  rateMs: number
}

export type PipPosition = 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight' | 'leftHalf' | 'rightHalf'

const NO_CROP = { left: 0, top: 0, right: 0, bottom: 0 }
const SMALL = 0.3
const NEAR = 0.04 + SMALL / 2

/** The panel's Picture in picture buttons: Key 1 as a box in one of these places. */
export const PIP_POSITIONS: ReadonlyArray<{ id: PipPosition; label: string; place: BoxPlace }> = [
  { id: 'topLeft', get label() { return tr('Top left') }, place: { x: NEAR, y: NEAR, size: SMALL, crop: NO_CROP } },
  { id: 'topRight', get label() { return tr('Top right') }, place: { x: 1 - NEAR, y: NEAR, size: SMALL, crop: NO_CROP } },
  { id: 'bottomLeft', get label() { return tr('Bottom left') }, place: { x: NEAR, y: 1 - NEAR, size: SMALL, crop: NO_CROP } },
  { id: 'bottomRight', get label() { return tr('Bottom right') }, place: { x: 1 - NEAR, y: 1 - NEAR, size: SMALL, crop: NO_CROP } },
  { id: 'leftHalf', get label() { return tr('Left half') }, place: { x: 0.25, y: 0.5, size: 1, crop: { left: 0.25, top: 0, right: 0.25, bottom: 0 } } },
  { id: 'rightHalf', get label() { return tr('Right half') }, place: { x: 0.75, y: 0.5, size: 1, crop: { left: 0.25, top: 0, right: 0.25, bottom: 0 } } }
]

const close = (a: number, b: number): boolean => Math.abs(a - b) < 0.006
const sameBox = (a: BoxPlace, b: BoxPlace): boolean =>
  close(a.x, b.x) &&
  close(a.y, b.y) &&
  close(a.size, b.size) &&
  close(a.crop.left, b.crop.left) &&
  close(a.crop.right, b.crop.right) &&
  close(a.crop.top, b.crop.top) &&
  close(a.crop.bottom, b.crop.bottom)

/** The button lit for where a key's box is; null when it is somewhere of the operator's own. */
export const pipPositionOf = (key: Pick<KeySettings, 'type' | 'dve'> | undefined): PipPosition | null =>
  key?.type === 'dve' ? (PIP_POSITIONS.find((p) => sameBox(p.place, key.dve))?.id ?? null) : null

/* --------------------------------------------------------- super source */

export interface SuperBox extends BoxPlace {
  on: boolean
  source: StreamSourceKey | null
}

export interface SuperSettings {
  boxes: SuperBox[]
  /** Behind the boxes. */
  background: StreamSourceKey | null
  border: BoxBorder
}

export interface SuperLayout {
  id: string
  label: string
  boxes: Array<BoxPlace | null>
}

const box = (x: number, y: number, size: number, crop: Partial<BoxPlace['crop']> = {}): BoxPlace => ({ x, y, size, crop: { ...NO_CROP, ...crop } })

/** Four boxes laid out the ways an ATEM's super source presets lay them. */
export const SUPER_LAYOUTS: readonly SuperLayout[] = [
  { id: 'sideBySide', get label() { return tr('Side by side') }, boxes: [box(0.255, 0.5, 0.47), box(0.745, 0.5, 0.47), null, null] },
  { id: 'bigLeft', get label() { return tr('Big left') }, boxes: [box(0.36, 0.5, 0.66), box(0.85, 0.66, 0.26), null, null] },
  { id: 'bigRight', get label() { return tr('Big right') }, boxes: [box(0.64, 0.5, 0.66), box(0.15, 0.66, 0.26), null, null] },
  { id: 'three', get label() { return tr('One and two') }, boxes: [box(0.335, 0.5, 0.61), box(0.825, 0.335, 0.31), box(0.825, 0.665, 0.31), null] },
  { id: 'four', get label() { return tr('Four') }, boxes: [box(0.255, 0.255, 0.47), box(0.745, 0.255, 0.47), box(0.255, 0.745, 0.47), box(0.745, 0.745, 0.47)] }
]

/* ---------------------------------------------------------------- audio */

export type AudioMix = 'on' | 'off' | 'afv'
export const GAIN_DB = { min: -60, max: 10 }
export const DELAY_MS_MAX = 500
/** The sound of what the app plays: media on the slides, and the Audio tab's track. A media player's is under its source's own key. */
export const APP_SOUND = 'app'

export interface AudioChannel {
  /** An audio input's id, `app`, or a media player's source; the input's number on an ATEM. */
  id: string
  name: string
  /** The source it comes in with, whose column it is in on the panel; null for a microphone. */
  source: StreamSourceKey | null
  mix: AudioMix
  gainDb: number
  /** Null where it cannot be delayed. */
  delayMs: number | null
}

export interface AudioView {
  channels: AudioChannel[]
  masterDb: number
  /** Null on a switcher with no headphones of its own to set. */
  headphones: { on: boolean; gainDb: number } | null
}

/** Peak levels, in dB (left, right), sent many times a second while the page is open. */
export interface SwitcherLevels {
  channels: Record<string, [number, number]>
  master: [number, number]
}

/* -------------------------------------------------------------- cameras */

export type CameraControlId = 'gain' | 'black' | 'iris' | 'shutter' | 'focus' | 'zoom' | 'whiteBalance' | 'tint' | 'contrast' | 'saturation'
export const CAMERA_CONTROLS: ReadonlyArray<{ id: CameraControlId; label: string }> = [
  { id: 'gain', get label() { return tr('Gain') } },
  { id: 'black', get label() { return tr('Black level') } },
  { id: 'iris', get label() { return tr('Iris') } },
  { id: 'shutter', get label() { return tr('Shutter') } },
  { id: 'focus', get label() { return tr('Focus') } },
  { id: 'zoom', get label() { return tr('Zoom') } },
  { id: 'whiteBalance', get label() { return tr('White balance') } },
  { id: 'tint', get label() { return tr('Tint') } },
  { id: 'contrast', get label() { return tr('Contrast') } },
  { id: 'saturation', get label() { return tr('Saturation') } }
]

/** One control a camera has: where it is from 0 to 1, what that is called, and whether the camera is setting it itself. */
export interface CameraControl {
  id: CameraControlId
  value: number
  text: string
  /** Null where the camera has no automatic setting for it. */
  auto: boolean | null
}

/* ----------------------------------------------------------------- view */

/** A run on the wall clock: at `at` it was `from`, and it ends at 1 `leftMs` after. */
export interface RunClock {
  at: number
  from: number
  leftMs: number
}

/** Where a run has got to, 0 to 1. */
export const runPosition = (clock: RunClock, now: number): number =>
  clock.leftMs <= 0 ? 1 : Math.min(1, Math.max(0, clock.from + ((now - clock.at) / clock.leftMs) * (1 - clock.from)))

export interface TransitionView {
  style: SwitcherStyle
  /** How long the style chosen takes. */
  rateMs: number
  /** Under way: running, or held part way by the fader bar. */
  active: boolean
  position: number
  /** The clock this computer's runs on; null for the ATEM's, which reports where it is. */
  clock: RunClock | null
  /** The next one runs on Preview, not on air. */
  preview: boolean
  next: { background: boolean; keys: boolean[] }
  dip: StreamSourceKey | null
  wipe: WipeSettings
  /** Null on an ATEM without one. */
  dve: DveSettings | null
  sting: StingSettings | null
}

export interface FadeView {
  black: boolean
  active: boolean
  clock: RunClock | null
  rateMs: number
}

export interface DskView extends DskSettings {
  onAir: boolean
  tie: boolean
  active: boolean
  clock: RunClock | null
}

export interface PlayerView {
  source: StreamSourceKey
  /** What it holds: a library file here, a still or a clip of the ATEM's media pool there. */
  media: { id: string; name: string } | null
  /** A clip, which plays. */
  clip: boolean
  playing: boolean
  loop: boolean
  /** This computer's: when the clip was, or would have been, at its first frame, so every window shows it where it is. */
  startedAt: number | null
  /** And where it is stopped, in seconds. */
  pausedAt: number | null
}

export interface SwitcherView {
  kind: 'app' | 'atem'
  /** Always connected for this computer. */
  status: 'off' | 'connecting' | 'connected' | 'lost'
  address: string
  /** Why the last connection failed. */
  error: string | null
  model: string
  /** The protocol an ATEM speaks, as its firmware names it. */
  firmware: string
  /** The sources on the buses, in the panel's order. */
  sources: SwitcherSource[]
  /** What else a key can take: another screen here, a media player's key there. */
  keySources: SwitcherSource[]
  program: StreamSourceKey | null
  preview: StreamSourceKey | null
  transition: TransitionView
  fade: FadeView
  keys: Array<KeySettings & { onAir: boolean }>
  dsks: DskView[]
  colors: Array<{ source: StreamSourceKey; color: string }>
  players: PlayerView[]
  /** An ATEM's media pool; null here, where a player takes any file of the library. */
  pool: Array<{ id: string; name: string }> | null
  super: SuperSettings | null
  audio: AudioView | null
  cameras: Record<StreamSourceKey, CameraControl[]>
  /** Where its pictures go: an ATEM's outputs, or this computer's Live screens. */
  outs: Array<{ id: string; name: string; source: StreamSourceKey | null }>
  outSources: SwitcherSource[]
  macros: Array<{ id: string; name: string }>
  macroRunning: string | null
  /** The ATEM macro being recorded. */
  macroRecording: string | null
  /** An ATEM's own multiview, for clicking its windows on the picture. */
  multiview: { windowCount: number; layout: number; swapped: boolean; windows: Array<{ index: number; source: StreamSourceKey }> } | null
  /** An ATEM's own streaming and recording; null on one without, and here, where the app does both. */
  streaming: {
    state: 'idle' | 'connecting' | 'streaming' | 'stopping'
    service: string
    seconds: number
    kbps: number
    /** How much of its buffer is waiting to go out, 0 to 100. */
    cache: number
  } | null
  recording: {
    state: 'idle' | 'recording' | 'stopping'
    seconds: number
    error: string | null
    /** Minutes left on its disk; null with none in it. */
    minutesLeft: number | null
    disks: number
    /** Every input recorded beside the program (the ISO models). */
    iso: boolean | null
    name: string
  } | null
}

/* ------------------------------------------------------------- commands */

/** One press on the panel, for whichever switcher it is. */
export type SwitcherCommand =
  | { kind: 'program'; source: StreamSourceKey }
  | { kind: 'preview'; source: StreamSourceKey }
  | { kind: 'cut' }
  | { kind: 'auto' }
  /** The fader bar, 0 to 1. */
  | { kind: 'position'; position: number }
  | { kind: 'fadeToBlack' }
  | { kind: 'fadeRate'; ms: number }
  | { kind: 'style'; style: SwitcherStyle; pattern?: WipePattern; move?: DveMove }
  /** How long the style chosen takes. */
  | { kind: 'rate'; ms: number }
  | { kind: 'previewTransition'; on: boolean }
  /** What the next transition takes: the background, or an upstream key by number from 0. */
  | { kind: 'next'; part: 'background' | number; on: boolean }
  | { kind: 'dip'; source: StreamSourceKey }
  | { kind: 'wipe'; set: Partial<WipeSettings> }
  | { kind: 'dve'; set: Partial<DveSettings> }
  | { kind: 'sting'; set: Partial<StingSettings> }
  | { kind: 'keyOnAir'; key: number; on: boolean }
  | { kind: 'key'; key: number; set: KeyPatch }
  | { kind: 'pip'; on?: boolean; position?: PipPosition }
  | { kind: 'dskOnAir'; dsk: number; on: boolean }
  | { kind: 'dskTie'; dsk: number; on: boolean }
  | { kind: 'dskAuto'; dsk: number }
  | { kind: 'dsk'; dsk: number; set: DskPatch }
  | { kind: 'color'; color: number; value: string }
  /** `begin`: back to a clip's first frame, playing on if it was. */
  | { kind: 'player'; player: number; media?: string | null; playing?: boolean; loop?: boolean; begin?: boolean }
  | { kind: 'superBox'; box: number; set: Partial<SuperBox> }
  | { kind: 'super'; set: { background?: StreamSourceKey | null; border?: Partial<BoxBorder>; layout?: string } }
  | { kind: 'audio'; channel: string; mix?: AudioMix; gainDb?: number; delayMs?: number }
  | { kind: 'master'; gainDb: number }
  /** `device`: the output they are plugged into, by name; '' for the system's own. This computer's only. */
  | { kind: 'headphones'; on?: boolean; gainDb?: number; device?: string }
  | { kind: 'camera'; source: StreamSourceKey; control: CameraControlId; value?: number; step?: number; auto?: boolean }
  | { kind: 'cameraReset'; source: StreamSourceKey }
  | { kind: 'out'; out: string; source: StreamSourceKey }
  | { kind: 'macro'; id: string }
  | { kind: 'macroStop' }
  | { kind: 'macroRecord'; id: string; name: string }
  | { kind: 'macroRecordStop' }
  | { kind: 'streaming'; on: boolean }
  | { kind: 'recording'; on: boolean }
  | { kind: 'recordingSettings'; name?: string; iso?: boolean; switchDisk?: boolean }
  | { kind: 'multiviewWindow'; window: number; source: StreamSourceKey }

export interface KeyPatch {
  type?: KeyType
  fill?: StreamSourceKey | null
  key?: StreamSourceKey | null
  luma?: Partial<LumaLevels>
  chroma?: Partial<ChromaLevels>
  pattern?: Partial<PatternKey>
  dve?: Partial<BoxPlace> & { border?: Partial<BoxBorder> }
}

export interface DskPatch {
  fill?: StreamSourceKey | null
  key?: StreamSourceKey | null
  luma?: Partial<LumaLevels>
  rateMs?: number
}

/* ------------------------------------------ this computer's own set-up */

export interface ChannelSettings {
  mix: AudioMix
  gainDb: number
  delayMs: number
}

/** This computer's switcher as it is set, kept with the stream's settings and saved as it is worked. */
export interface SwitcherPanel {
  style: SwitcherStyle
  rates: { mix: number; dip: number; wipe: number; dve: number; fade: number }
  dip: StreamSourceKey
  wipe: WipeSettings
  dve: DveSettings
  sting: StingSettings
  keys: KeySettings[]
  dsks: Array<DskSettings & { onAir: boolean }>
  colors: string[]
  players: Array<{ assetId: Id | null; loop: boolean }>
  super: SuperSettings
  audio: {
    /** By channel; one not named is as `channelDefault` has it. */
    channels: Record<string, ChannelSettings>
    masterDb: number
    headphones: { on: boolean; gainDb: number; device: string }
  }
}

export const KEY_COUNT = 2
export const DSK_COUNT = 2
export const BOX_COUNT = 4

const defaultLuma = (): LumaLevels => ({ preMultiplied: false, clip: 0.1, gain: 0.7, invert: false })
const defaultChroma = (): ChromaLevels => ({ color: '#00b140', foreground: 0.5, background: 0.5, edge: 0.5, spill: 0.5, flare: 0 })
const defaultBorder = (on: boolean): BoxBorder => ({ on, width: 0.003, color: '#ffffff' })

export const defaultKey = (): KeySettings => ({
  type: 'dve',
  fill: null,
  key: null,
  luma: defaultLuma(),
  chroma: defaultChroma(),
  pattern: { pattern: 'circle', size: 0.5, softness: 0, x: 0.5, y: 0.5, invert: false },
  dve: { ...PIP_POSITIONS[1].place, crop: { ...NO_CROP }, border: defaultBorder(false) }
})

export const defaultDsk = (): DskSettings & { onAir: boolean } => ({ fill: null, key: null, luma: { ...defaultLuma(), preMultiplied: true }, rateMs: 500, onAir: false })

/** In superWith's order: a settings file is written again when it would read differently. */
export const defaultSuper = (): SuperSettings => ({
  background: 'black',
  border: defaultBorder(false),
  boxes: Array.from({ length: BOX_COUNT }, (_, i) => {
    const place = SUPER_LAYOUTS[0].boxes[i]
    return { ...(place ?? box(0.5, 0.5, 0.4)), crop: { ...NO_CROP }, on: place !== null, source: null }
  })
})

export const defaultPanel = (): SwitcherPanel => ({
  style: 'mix',
  rates: { mix: 500, dip: 1000, wipe: 1000, dve: 1000, fade: 1000 },
  dip: 'color:1',
  wipe: { pattern: 'leftToRight', softness: 0, border: 0, borderSource: 'color:2', x: 0.5, y: 0.5, reverse: false, flipFlop: false },
  dve: { move: 'pushLeft', reverse: false, flipFlop: false },
  sting: { player: 0, durationMs: 1000, triggerMs: 500, mixMs: 0 },
  keys: Array.from({ length: KEY_COUNT }, defaultKey),
  dsks: Array.from({ length: DSK_COUNT }, defaultDsk),
  colors: ['#000000', '#ffffff'],
  players: [
    { assetId: null, loop: true },
    { assetId: null, loop: true }
  ],
  super: defaultSuper(),
  audio: { channels: {}, masterDb: 0, headphones: { on: false, gainDb: 0, device: '' } }
})

/**
 * How a channel is until it is set: a microphone or a feed from the desk is
 * on; one that comes in with a camera, and a media player's clip, follow
 * their picture; the app's own sound is off, since the desk that feeds the
 * stream usually has it already.
 */
export const channelDefault = (id: string, video: readonly Pick<VideoInput, 'audioInputId'>[]): ChannelSettings => ({
  mix: id === APP_SOUND ? 'off' : id.startsWith('media:') || video.some((v) => v.audioInputId === id) ? 'afv' : 'on',
  gainDb: 0,
  delayMs: 0
})

/** This computer's audio channels: its audio inputs, each in its camera's column when it comes in with one, then the slides' and the media players'. */
export const appChannels = (
  video: readonly Pick<VideoInput, 'id' | 'audioInputId'>[],
  audio: readonly Pick<AudioInput, 'id' | 'name'>[],
  set: SwitcherPanel['audio']['channels']
): AudioChannel[] => {
  const cameras = video.slice(0, MAX_INPUTS)
  const channel = (id: string, name: string, source: StreamSourceKey | null): AudioChannel => ({
    id,
    name,
    source,
    ...(set[id] ?? channelDefault(id, cameras))
  })
  return [
    ...audio.map((a) => {
      const camera = cameras.find((v) => v.audioInputId === a.id)
      return channel(a.id, a.name, camera ? `cam:${camera.id}` : null)
    }),
    channel(APP_SOUND, tr('Slides'), 'slides'),
    channel('media:1', tr('Media player 1'), 'media:1'),
    channel('media:2', tr('Media player 2'), 'media:2')
  ]
}

/** How much of a channel is heard, 0 to 1 before its level: a channel that follows its camera, as much of it as is on air. */
export const channelShare = (mix: AudioMix, source: StreamSourceKey | null, onAir: Readonly<Record<StreamSourceKey, number>>): number =>
  mix === 'on' ? 1 : mix === 'off' ? 0 : source ? Math.min(1, onAir[source] ?? 0) : 1

/** A level in dB as a gain; the bottom of a fader is silence. */
export const dbToGain = (db: number): number => (db <= GAIN_DB.min ? 0 : 10 ** (db / 20))

/* ------------------------------------------------------------- reading */

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const num = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback
const whole = (v: unknown, min: number, max: number, fallback: number): number => Math.round(num(v, min, max, fallback))
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback)
const pick = <T extends string>(v: unknown, options: ReadonlyArray<{ id: T }>, fallback: T): T =>
  options.some((o) => o.id === v) ? (v as T) : fallback
export const hexColor = (v: unknown, fallback: string): string =>
  typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : fallback

/** A source of this computer's switcher, or a screen a key can take; null for anything else. */
export const appSourceKey = (v: unknown): StreamSourceKey | null =>
  typeof v === 'string' && /^(cam:[\w-]{1,100}|screen:[\w-]{1,200}|slides|media:[12]|super|color:[12]|bars|black)$/.test(v) ? v : null

const source = (raw: Record<string, unknown>, field: string, fallback: StreamSourceKey | null): StreamSourceKey | null =>
  raw[field] === null ? null : (appSourceKey(raw[field]) ?? fallback)

const luma = (raw: unknown, was: LumaLevels): LumaLevels => {
  const r = isRecord(raw) ? raw : {}
  return {
    preMultiplied: bool(r.preMultiplied, was.preMultiplied),
    clip: num(r.clip, 0, 1, was.clip),
    gain: num(r.gain, 0, 1, was.gain),
    invert: bool(r.invert, was.invert)
  }
}

const chroma = (raw: unknown, was: ChromaLevels): ChromaLevels => {
  const r = isRecord(raw) ? raw : {}
  return {
    color: hexColor(r.color, was.color),
    foreground: num(r.foreground, 0, 1, was.foreground),
    background: num(r.background, 0, 1, was.background),
    edge: num(r.edge, 0, 1, was.edge),
    spill: num(r.spill, 0, 1, was.spill),
    flare: num(r.flare, 0, 1, was.flare)
  }
}

const place = (raw: unknown, was: BoxPlace): BoxPlace => {
  const r = isRecord(raw) ? raw : {}
  const c = isRecord(r.crop) ? r.crop : {}
  return {
    x: num(r.x, -1, 2, was.x),
    y: num(r.y, -1, 2, was.y),
    size: num(r.size, 0.05, 1, was.size),
    crop: {
      left: num(c.left, 0, 0.95, was.crop.left),
      top: num(c.top, 0, 0.95, was.crop.top),
      right: num(c.right, 0, 0.95, was.crop.right),
      bottom: num(c.bottom, 0, 0.95, was.crop.bottom)
    }
  }
}

const border = (raw: unknown, was: BoxBorder): BoxBorder => {
  const r = isRecord(raw) ? raw : {}
  return { on: bool(r.on, was.on), width: num(r.width, 0, 0.05, was.width), color: hexColor(r.color, was.color) }
}

/** A key with what a press or a file sets on it, everything else as it was. */
export const keyWith = (was: KeySettings, raw: unknown): KeySettings => {
  const r = isRecord(raw) ? raw : {}
  const p = isRecord(r.pattern) ? r.pattern : {}
  const d = isRecord(r.dve) ? r.dve : {}
  return {
    type: pick(r.type, KEY_TYPES, was.type),
    fill: source(r, 'fill', was.fill),
    key: source(r, 'key', was.key),
    luma: luma(r.luma, was.luma),
    chroma: chroma(r.chroma, was.chroma),
    pattern: {
      pattern: pick(p.pattern, WIPE_PATTERNS, was.pattern.pattern),
      size: num(p.size, 0, 1, was.pattern.size),
      softness: num(p.softness, 0, 0.5, was.pattern.softness),
      x: num(p.x, 0, 1, was.pattern.x),
      y: num(p.y, 0, 1, was.pattern.y),
      invert: bool(p.invert, was.pattern.invert)
    },
    dve: { ...place(d, was.dve), border: border(d.border, was.dve.border) }
  }
}

export const dskWith = <T extends DskSettings>(was: T, raw: unknown): T => {
  const r = isRecord(raw) ? raw : {}
  return {
    ...was,
    fill: source(r, 'fill', was.fill),
    key: source(r, 'key', was.key),
    luma: luma(r.luma, was.luma),
    rateMs: whole(r.rateMs, RATE_MS.min, RATE_MS.max, was.rateMs)
  }
}

export const wipeWith = (was: WipeSettings, raw: unknown): WipeSettings => {
  const r = isRecord(raw) ? raw : {}
  return {
    pattern: pick(r.pattern, WIPE_PATTERNS, was.pattern),
    softness: num(r.softness, 0, 0.5, was.softness),
    border: num(r.border, 0, 0.1, was.border),
    borderSource: source(r, 'borderSource', was.borderSource),
    x: num(r.x, 0, 1, was.x),
    y: num(r.y, 0, 1, was.y),
    reverse: bool(r.reverse, was.reverse),
    flipFlop: bool(r.flipFlop, was.flipFlop)
  }
}

export const dveWith = (was: DveSettings, raw: unknown): DveSettings => {
  const r = isRecord(raw) ? raw : {}
  return { move: pick(r.move, DVE_MOVES, was.move ?? 'pushLeft'), reverse: bool(r.reverse, was.reverse), flipFlop: bool(r.flipFlop, was.flipFlop) }
}

export const stingWith = (was: StingSettings, raw: unknown): StingSettings => {
  const r = isRecord(raw) ? raw : {}
  const durationMs = whole(r.durationMs, 200, 30_000, was.durationMs)
  return {
    player: whole(r.player, 0, 1, was.player),
    durationMs,
    triggerMs: Math.min(durationMs, whole(r.triggerMs, 0, 30_000, was.triggerMs)),
    mixMs: whole(r.mixMs, 0, 5000, was.mixMs)
  }
}

export const superBoxWith = (was: SuperBox, raw: unknown): SuperBox => {
  const r = isRecord(raw) ? raw : {}
  // A super source inside itself would draw itself without end.
  const from = source(r, 'source', was.source)
  return { ...place(r, was), on: bool(r.on, was.on), source: from === 'super' ? was.source : from }
}

/** The super source with its background, its border, or one of the layouts put on its boxes; what is in each box stays. */
export const superWith = (was: SuperSettings, raw: unknown): SuperSettings => {
  const r = isRecord(raw) ? raw : {}
  const layout = SUPER_LAYOUTS.find((l) => l.id === r.layout)
  const back = source(r, 'background', was.background)
  return {
    background: back === 'super' ? was.background : back,
    border: border(r.border, was.border),
    boxes: layout
      ? was.boxes.map((b, i) => {
          const at = layout.boxes[i]
          return at ? { ...b, ...at, crop: { ...at.crop }, on: true } : { ...b, on: false }
        })
      : was.boxes
  }
}

export const channelWith = (was: ChannelSettings, raw: unknown): ChannelSettings => {
  const r = isRecord(raw) ? raw : {}
  return {
    mix: r.mix === 'on' || r.mix === 'off' || r.mix === 'afv' ? r.mix : was.mix,
    gainDb: num(r.gainDb, GAIN_DB.min, GAIN_DB.max, was.gainDb),
    delayMs: whole(r.delayMs, 0, DELAY_MS_MAX, was.delayMs)
  }
}

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** This computer's switcher read from anywhere, every part of it whole. */
export const coercePanel = (raw: unknown): SwitcherPanel => {
  const d = defaultPanel()
  if (!isRecord(raw)) return d
  const rates = isRecord(raw.rates) ? raw.rates : {}
  const rate = (v: unknown, was: number): number => whole(v, RATE_MS.min, RATE_MS.max, was)
  const sup = isRecord(raw.super) ? raw.super : {}
  const audio = isRecord(raw.audio) ? raw.audio : {}
  const phones = isRecord(audio.headphones) ? audio.headphones : {}
  const channels: SwitcherPanel['audio']['channels'] = {}
  for (const [id, c] of Object.entries(isRecord(audio.channels) ? audio.channels : {}).slice(0, 64)) {
    if (/^[\w:-]{1,100}$/.test(id) && isRecord(c)) channels[id] = channelWith({ mix: 'on', gainDb: 0, delayMs: 0 }, c)
  }
  return {
    style: pick(raw.style, SWITCHER_STYLES, d.style),
    rates: {
      mix: rate(rates.mix, d.rates.mix),
      dip: rate(rates.dip, d.rates.dip),
      wipe: rate(rates.wipe, d.rates.wipe),
      dve: rate(rates.dve, d.rates.dve),
      fade: rate(rates.fade, d.rates.fade)
    },
    dip: source(raw, 'dip', d.dip) ?? d.dip,
    wipe: wipeWith(d.wipe, raw.wipe),
    dve: dveWith(d.dve, raw.dve),
    sting: stingWith(d.sting, raw.sting),
    keys: d.keys.map((k, i) => keyWith(k, list(raw.keys)[i])),
    dsks: d.dsks.map((k, i) => {
      const r = list(raw.dsks)[i]
      return { ...dskWith(k, r), onAir: isRecord(r) ? bool(r.onAir, k.onAir) : k.onAir }
    }),
    colors: d.colors.map((c, i) => hexColor(list(raw.colors)[i], c)),
    players: d.players.map((p, i) => {
      const r = list(raw.players)[i]
      return isRecord(r) ? { assetId: typeof r.assetId === 'string' && r.assetId ? r.assetId.slice(0, 200) : null, loop: bool(r.loop, p.loop) } : p
    }),
    super: { ...superWith(d.super, { ...sup, layout: undefined }), boxes: d.super.boxes.map((b, i) => superBoxWith(b, list(sup.boxes)[i])) },
    audio: {
      channels,
      masterDb: num(audio.masterDb, GAIN_DB.min, GAIN_DB.max, 0),
      headphones: {
        on: bool(phones.on, false),
        gainDb: num(phones.gainDb, GAIN_DB.min, GAIN_DB.max, 0),
        device: typeof phones.device === 'string' ? phones.device.slice(0, 300) : ''
      }
    }
  }
}

/** The sources a panel names that a camera's removal leaves with nothing to show. */
export const withoutSource = (panel: SwitcherPanel, gone: (key: StreamSourceKey) => boolean): SwitcherPanel => {
  const keep = <T extends StreamSourceKey | null>(k: T): T | null => (k && gone(k) ? null : k)
  return {
    ...panel,
    dip: gone(panel.dip) ? 'color:1' : panel.dip,
    wipe: { ...panel.wipe, borderSource: keep(panel.wipe.borderSource) },
    keys: panel.keys.map((k) => ({ ...k, fill: keep(k.fill), key: keep(k.key) })),
    dsks: panel.dsks.map((k) => ({ ...k, fill: keep(k.fill), key: keep(k.key) })),
    super: { ...panel.super, background: keep(panel.super.background), boxes: panel.super.boxes.map((b) => ({ ...b, source: keep(b.source) })) }
  }
}
