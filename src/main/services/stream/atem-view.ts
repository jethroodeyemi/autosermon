/**
 * An ATEM switcher as the Live page's switcher (shared/switcher.ts), and its
 * units both ways.
 *
 * The library's state is the whole switcher — every keyer's mask, every EQ
 * band — in its protocol's units: frames, thousandths of a grid 32 across
 * and 18 down, hundredths of a dB. The page takes one view whichever
 * switcher it shows, in parts of the picture, ms and dB. The numbers cross
 * over here and nowhere else. Everything comes from what the switcher
 * reports about itself, so the panel fits whichever model and firmware it is.
 */
import { tr } from '../../../shared/i18n'
import type { AtemState } from 'atem-connection'
// The enums alone: the package root loads a native font library the app does not need to start.
import * as Enums from 'atem-connection/dist/enums'
import type { StreamSourceKey } from '../../../shared/types'
import {
  GAIN_DB,
  WIPE_PATTERNS,
  defaultKey,
  defaultPanel,
  type AudioChannel,
  type AudioMix,
  type AudioView,
  type BoxBorder,
  type BoxPlace,
  type CameraControl,
  type ChromaLevels,
  type DskView,
  type DveMove,
  type KeySettings,
  type KeyType,
  type LumaLevels,
  type PatternKey,
  type PlayerView,
  type SuperSettings,
  type SwitcherSource,
  type SwitcherSourceKind,
  type SwitcherStyle,
  type SwitcherView,
  type TransitionView,
  type WipePattern,
  type WipeSettings
} from '../../../shared/switcher'

/** The panel before any switcher has answered. */
export const offView = (address = '', status: SwitcherView['status'] = 'off', error: string | null = null): SwitcherView => ({
  kind: 'atem',
  status,
  address,
  error,
  model: '',
  firmware: '',
  sources: [],
  keySources: [],
  program: null,
  preview: null,
  transition: {
    style: 'mix',
    rateMs: 1000,
    active: false,
    position: 0,
    clock: null,
    preview: false,
    next: { background: true, keys: [] },
    dip: null,
    wipe: { ...defaultPanel().wipe, borderSource: null },
    dve: null,
    sting: null
  },
  fade: { black: false, active: false, clock: null, rateMs: 1000 },
  keys: [],
  dsks: [],
  colors: [],
  players: [],
  pool: [],
  super: null,
  audio: null,
  cameras: {},
  outs: [],
  outSources: [],
  macros: [],
  macroRunning: null,
  macroRecording: null,
  multiview: null,
  streaming: null,
  recording: null
})

/* ---------------------------------------------------------------- names */

const MODEL_NAMES: Partial<Record<Enums.Model, string>> = {
  [Enums.Model.TVS]: 'Television Studio',
  [Enums.Model.OneME]: '1 M/E Production Switcher',
  [Enums.Model.TwoME]: '2 M/E Production Switcher',
  [Enums.Model.PS4K]: 'Production Studio 4K',
  [Enums.Model.OneME4K]: '1 M/E Production Studio 4K',
  [Enums.Model.TwoME4K]: '2 M/E Production Studio 4K',
  [Enums.Model.TwoMEBS4K]: '2 M/E Broadcast Studio 4K',
  [Enums.Model.TVSHD]: 'Television Studio HD',
  [Enums.Model.TVSProHD]: 'Television Studio Pro HD',
  [Enums.Model.TVSPro4K]: 'Television Studio Pro 4K',
  [Enums.Model.Constellation]: 'Constellation',
  [Enums.Model.Constellation8K]: 'Constellation 8K',
  [Enums.Model.Mini]: 'Mini',
  [Enums.Model.MiniPro]: 'Mini Pro',
  [Enums.Model.MiniProISO]: 'Mini Pro ISO',
  [Enums.Model.MiniExtreme]: 'Mini Extreme',
  [Enums.Model.MiniExtremeISO]: 'Mini Extreme ISO',
  [Enums.Model.MiniExtremeISOG2]: 'Mini Extreme ISO G2',
  [Enums.Model.SDI]: 'SDI',
  [Enums.Model.SDIProISO]: 'SDI Pro ISO',
  [Enums.Model.SDIExtremeISO]: 'SDI Extreme ISO',
  [Enums.Model.TelevisionStudioHD8]: 'Television Studio HD8',
  [Enums.Model.TelevisionStudioHD8ISO]: 'Television Studio HD8 ISO',
  [Enums.Model.TelevisionStudio4K8]: 'Television Studio 4K8'
}

/** The switcher's own name for itself, or the model's. */
export const modelName = (state: AtemState): string => {
  const own = state.info.productIdentifier?.trim()
  if (own) return own
  const known = MODEL_NAMES[state.info.model]
  return known ? `ATEM ${known}` : tr('ATEM switcher')
}

/** The firmware the protocol version belongs to: V8_1_1 → "8.1.1". */
export const firmwareName = (apiVersion: number): string => {
  const name = (Enums.ProtocolVersion as unknown as Record<number, string | undefined>)[apiVersion]
  if (name) return name.replace(/^V/, '').replace(/_/g, '.')
  return `protocol ${apiVersion >> 16}.${apiVersion & 0xffff}`
}

/* ---------------------------------------------------------------- units */

/** An ATEM's input as a source, and back. */
export const atemKey = (input: number): StreamSourceKey => `atem:${input}`
export const atemInput = (key: unknown): number | null => {
  const m = typeof key === 'string' ? /^atem:(\d{1,5})$/.exec(key) : null
  return m ? Number(m[1]) : null
}

const FRAME_RATES: Partial<Record<Enums.VideoMode, number>> = {
  [Enums.VideoMode.N525i5994NTSC]: 29.97,
  [Enums.VideoMode.P625i50PAL]: 25,
  [Enums.VideoMode.N525i5994169]: 29.97,
  [Enums.VideoMode.P625i50169]: 25,
  [Enums.VideoMode.P720p50]: 50,
  [Enums.VideoMode.N720p5994]: 59.94,
  [Enums.VideoMode.P1080i50]: 25,
  [Enums.VideoMode.N1080i5994]: 29.97,
  [Enums.VideoMode.N1080p2398]: 23.98,
  [Enums.VideoMode.N1080p24]: 24,
  [Enums.VideoMode.P1080p25]: 25,
  [Enums.VideoMode.N1080p2997]: 29.97,
  [Enums.VideoMode.P1080p50]: 50,
  [Enums.VideoMode.N1080p5994]: 59.94,
  [Enums.VideoMode.N4KHDp2398]: 23.98,
  [Enums.VideoMode.N4KHDp24]: 24,
  [Enums.VideoMode.P4KHDp25]: 25,
  [Enums.VideoMode.N4KHDp2997]: 29.97,
  [Enums.VideoMode.P4KHDp5000]: 50,
  [Enums.VideoMode.N4KHDp5994]: 59.94,
  [Enums.VideoMode.N1080p30]: 30,
  [Enums.VideoMode.N1080p60]: 60
}

export const frameRate = (state: Pick<AtemState, 'settings'>): number => FRAME_RATES[state.settings.videoMode] ?? 30
export const framesOf = (ms: number, rate: number, max = 250): number => Math.max(1, Math.min(max, Math.round((ms / 1000) * rate)))
export const msOf = (frames: number, rate: number): number => Math.round((frames / rate) * 1000)

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))
/** A part of something as the protocol counts it, and back. */
export const parts = (n: number, of: number): number => Math.round(clamp(n, 0, 1) * of)
const part = (n: number | undefined, of: number, fallback = 0): number => (n === undefined ? fallback : clamp(n / of, 0, 1))

/** A soft edge and a border go to 0.5 and 0.1 of the picture on the page; the switcher counts each from 0 to 100%. */
const SOFT = 0.5
const BAND = 0.1

const byte = (n: number): string =>
  Math.round(clamp(n, 0, 1) * 255)
    .toString(16)
    .padStart(2, '0')
const hex = (r: number, g: number, b: number): string => `#${byte(r)}${byte(g)}${byte(b)}`
const rgb = (color: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255) as [number, number, number]

export interface AtemColor {
  /** Tenths of a degree. */
  hue: number
  /** Thousandths. */
  saturation: number
  luma: number
}

export const atemColor = (color: string): AtemColor => {
  const [r, g, b] = rgb(color)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  const l = (max + min) / 2
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return {
    hue: Math.round(h * 600) % 3600,
    saturation: Math.round((d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))) * 1000),
    luma: Math.round(l * 1000)
  }
}

export const colorOf = (c: AtemColor): string => {
  const [h, s, l] = [((c.hue % 3600) + 3600) % 3600 / 600, clamp(c.saturation / 1000, 0, 1), clamp(c.luma / 1000, 0, 1)]
  const chroma = (1 - Math.abs(2 * l - 1)) * s
  const x = chroma * (1 - Math.abs((h % 2) - 1))
  const m = l - chroma / 2
  const [r, g, b] = h < 1 ? [chroma, x, 0] : h < 2 ? [x, chroma, 0] : h < 3 ? [0, chroma, x] : h < 4 ? [0, x, chroma] : h < 5 ? [x, 0, chroma] : [chroma, 0, x]
  return hex(r + m, g + m, b + m)
}

export interface ChromaSample {
  sampledY: number
  sampledCb: number
  sampledCr: number
}

/** The colour an advanced chroma key takes out, as it samples it: Rec. 709 luma and colour differences, in ten-thousandths. */
export const chromaSample = (color: string): ChromaSample => {
  const [r, g, b] = rgb(color)
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return { sampledY: Math.round(y * 10_000), sampledCb: Math.round(((b - y) / 1.8556) * 10_000), sampledCr: Math.round(((r - y) / 1.5748) * 10_000) }
}

const sampledColor = (s: ChromaSample): string => {
  const [y, cb, cr] = [s.sampledY / 10_000, s.sampledCb / 10_000, s.sampledCr / 10_000]
  return hex(y + 1.5748 * cr, y - 0.18733 * cb - 0.46813 * cr, y + 1.8556 * cb)
}

/** Its picture is a grid 32 across and 18 down, 0 in the middle, more being up. */
const ACROSS = 32
const DOWN = 18

const cropped = (crop: BoxPlace['crop']): boolean => crop.left > 0 || crop.top > 0 || crop.right > 0 || crop.bottom > 0

export interface AtemDveBox {
  positionX: number
  positionY: number
  sizeX: number
  sizeY: number
  maskEnabled: boolean
  maskTop: number
  maskBottom: number
  maskLeft: number
  maskRight: number
}

/** A box as a DVE key has it. */
export const dveBox = (p: BoxPlace): AtemDveBox => ({
  positionX: Math.round((p.x - 0.5) * ACROSS * 1000),
  positionY: Math.round((0.5 - p.y) * DOWN * 1000),
  sizeX: Math.round(p.size * 1000),
  sizeY: Math.round(p.size * 1000),
  maskEnabled: cropped(p.crop),
  maskTop: Math.round(p.crop.top * DOWN * 1000),
  maskBottom: Math.round(p.crop.bottom * DOWN * 1000),
  maskLeft: Math.round(p.crop.left * ACROSS * 1000),
  maskRight: Math.round(p.crop.right * ACROSS * 1000)
})

const dvePlace = (d: AtemDveBox): BoxPlace => ({
  x: 0.5 + d.positionX / (ACROSS * 1000),
  y: 0.5 - d.positionY / (DOWN * 1000),
  size: d.sizeX / 1000,
  crop: d.maskEnabled
    ? { left: d.maskLeft / (ACROSS * 1000), top: d.maskTop / (DOWN * 1000), right: d.maskRight / (ACROSS * 1000), bottom: d.maskBottom / (DOWN * 1000) }
    : { left: 0, top: 0, right: 0, bottom: 0 }
})

export interface AtemSuperBox {
  x: number
  y: number
  size: number
  cropped: boolean
  cropTop: number
  cropBottom: number
  cropLeft: number
  cropRight: number
}

/** And as a super source has it, whose places are in hundredths. */
export const superBox = (p: BoxPlace): AtemSuperBox => ({
  x: Math.round((p.x - 0.5) * ACROSS * 100),
  y: Math.round((0.5 - p.y) * DOWN * 100),
  size: Math.round(p.size * 1000),
  cropped: cropped(p.crop),
  cropTop: Math.round(p.crop.top * DOWN * 1000),
  cropBottom: Math.round(p.crop.bottom * DOWN * 1000),
  cropLeft: Math.round(p.crop.left * ACROSS * 1000),
  cropRight: Math.round(p.crop.right * ACROSS * 1000)
})

const superPlace = (b: AtemSuperBox): BoxPlace => ({
  x: 0.5 + b.x / (ACROSS * 100),
  y: 0.5 - b.y / (DOWN * 100),
  size: b.size / 1000,
  crop: b.cropped
    ? { left: b.cropLeft / (ACROSS * 1000), top: b.cropTop / (DOWN * 1000), right: b.cropRight / (ACROSS * 1000), bottom: b.cropBottom / (DOWN * 1000) }
    : { left: 0, top: 0, right: 0, bottom: 0 }
})

/** A border's width, in hundredths of the grid, up to 16 across. */
export const borderWidth = (width: number): number => clamp(Math.round(width * ACROSS * 100), 0, 1600)

/** A fader's bottom is silence, which the mixer counts as −100 dB. */
export const fairlightGain = (db: number): number => (db <= GAIN_DB.min ? -10_000 : Math.round(clamp(db, GAIN_DB.min, GAIN_DB.max) * 100))
const gainOf = (hundredths: number): number => clamp(hundredths / 100, GAIN_DB.min, GAIN_DB.max)
const classicGain = (db: number): number => (Number.isFinite(db) ? clamp(db, GAIN_DB.min, GAIN_DB.max) : GAIN_DB.min)

/* -------------------------------------------------------------- sources */

const KINDS: Partial<Record<Enums.InternalPortType, SwitcherSourceKind>> = {
  [Enums.InternalPortType.External]: 'input',
  [Enums.InternalPortType.Black]: 'black',
  [Enums.InternalPortType.ColorBars]: 'bars',
  [Enums.InternalPortType.ColorGenerator]: 'color',
  [Enums.InternalPortType.MediaPlayerFill]: 'media',
  [Enums.InternalPortType.SuperSource]: 'super'
}

type Input = NonNullable<AtemState['inputs'][number]>

const inputs = (state: AtemState): Input[] =>
  Object.values(state.inputs)
    .filter((i): i is Input => i !== undefined)
    .sort((a, b) => a.inputId - b.inputId)

const sourceOf = (i: Input): SwitcherSource => ({ key: atemKey(i.inputId), short: i.shortName, long: i.longName, kind: KINDS[i.internalPortType] ?? 'other' })

/** The sources the program and preview buses can take, in the switcher's order. */
export const busSources = (state: AtemState): SwitcherSource[] =>
  inputs(state)
    .filter((i) => KINDS[i.internalPortType] !== undefined)
    // An input the first M/E cannot take (a key fill on some models) is not a bus button.
    .filter((i) => (i.meAvailability & Enums.MeAvailability.Me1) !== 0 || i.internalPortType === Enums.InternalPortType.Black)
    .map(sourceOf)

const OUT_BITS = Enums.SourceAvailability.Auxiliary | Enums.SourceAvailability.Auxiliary1 | Enums.SourceAvailability.Auxiliary2 | Enums.SourceAvailability.WebcamOut
/** The pictures the switcher makes, as its Video out keys have them: clean feed, preview, multiview, program. */
const MADE = [7001, 10011, 9001, 10010]

/** What an output can carry: the inputs, the pictures the switcher makes, then the rest in the switcher's order. */
const outputSources = (state: AtemState): SwitcherSource[] => {
  const place = (i: Input): number => {
    if (i.internalPortType === Enums.InternalPortType.External) return -1
    const at = MADE.indexOf(i.inputId)
    return at < 0 ? MADE.length : at
  }
  return inputs(state)
    .filter((i) => (i.sourceAvailability & OUT_BITS) !== 0 && i.internalPortType !== Enums.InternalPortType.Auxiliary)
    .sort((a, b) => place(a) - place(b))
    .map(sourceOf)
}

/* ----------------------------------------------------------- transition */

const STYLES: Record<Enums.TransitionStyle, SwitcherStyle> = {
  [Enums.TransitionStyle.MIX]: 'mix',
  [Enums.TransitionStyle.DIP]: 'dip',
  [Enums.TransitionStyle.WIPE]: 'wipe',
  [Enums.TransitionStyle.DVE]: 'dve',
  [Enums.TransitionStyle.STING]: 'sting'
}
export const STYLE_ENUM: Record<SwitcherStyle, Enums.TransitionStyle> = {
  mix: Enums.TransitionStyle.MIX,
  dip: Enums.TransitionStyle.DIP,
  wipe: Enums.TransitionStyle.WIPE,
  dve: Enums.TransitionStyle.DVE,
  sting: Enums.TransitionStyle.STING
}

export const MOVE_ENUM: Record<DveMove, Enums.DVEEffect> = {
  pushUp: Enums.DVEEffect.PushTop,
  pushDown: Enums.DVEEffect.PushBottom,
  pushLeft: Enums.DVEEffect.PushLeft,
  pushRight: Enums.DVEEffect.PushRight,
  squeezeUp: Enums.DVEEffect.SqueezeTop,
  squeezeDown: Enums.DVEEffect.SqueezeBottom,
  squeezeLeft: Enums.DVEEffect.SqueezeLeft,
  squeezeRight: Enums.DVEEffect.SqueezeRight
}
const moveOf = (effect: Enums.DVEEffect): DveMove | null =>
  (Object.keys(MOVE_ENUM) as DveMove[]).find((m) => MOVE_ENUM[m] === effect) ?? null

/** A pattern's place in the list is its number on the switcher. */
export const patternNumber = (p: WipePattern): number => Math.max(0, WIPE_PATTERNS.findIndex((x) => x.id === p))
const patternOf = (n: number | undefined): WipePattern => WIPE_PATTERNS[n ?? 0]?.id ?? 'leftToRight'

type MixEffect = NonNullable<AtemState['video']['mixEffects'][number]>
type WipeState = NonNullable<MixEffect['transitionSettings']['wipe']>

/** What a wipe's settings are on the switcher, for the ones given. */
export const wipeProps = (set: Partial<WipeSettings>): Partial<WipeState> => {
  const border = set.borderSource ? atemInput(set.borderSource) : null
  return {
    ...(set.pattern !== undefined ? { pattern: patternNumber(set.pattern) } : {}),
    ...(set.softness !== undefined ? { borderSoftness: parts(set.softness / SOFT, 10_000) } : {}),
    ...(set.border !== undefined ? { borderWidth: parts(set.border / BAND, 10_000) } : {}),
    ...(border !== null ? { borderInput: border } : {}),
    ...(set.x !== undefined ? { xPosition: parts(set.x, 10_000) } : {}),
    ...(set.y !== undefined ? { yPosition: parts(set.y, 10_000) } : {}),
    ...(set.reverse !== undefined ? { reverseDirection: set.reverse } : {}),
    ...(set.flipFlop !== undefined ? { flipFlop: set.flipFlop } : {})
  }
}

const wipeView = (w: WipeState | undefined): WipeSettings =>
  w
    ? {
        pattern: patternOf(w.pattern),
        softness: part(w.borderSoftness, 10_000) * SOFT,
        border: part(w.borderWidth, 10_000) * BAND,
        borderSource: atemKey(w.borderInput),
        x: part(w.xPosition, 10_000, 0.5),
        y: part(w.yPosition, 10_000, 0.5),
        reverse: w.reverseDirection,
        flipFlop: w.flipFlop
      }
    : { ...defaultPanel().wipe, borderSource: null }

const transitionView = (state: AtemState, me: MixEffect, keyCount: number): TransitionView => {
  const fps = frameRate(state)
  const { nextStyle, nextSelection } = me.transitionProperties
  const style = STYLES[nextStyle] ?? 'mix'
  const s = me.transitionSettings
  const rate = { mix: s.mix?.rate, dip: s.dip?.rate, wipe: s.wipe?.rate, dve: s.DVE?.rate, sting: s.stinger?.clipDuration }[style]
  const has = state.info.capabilities
  return {
    style,
    rateMs: msOf(rate ?? Math.round(fps), fps),
    active: me.transitionPosition.inTransition,
    position: part(me.transitionPosition.handlePosition, 10_000),
    clock: null,
    preview: me.transitionPreview,
    next: {
      background: nextSelection.includes(Enums.TransitionSelection.Background),
      keys: Array.from({ length: keyCount }, (_, k) => nextSelection.includes((1 << (k + 1)) as Enums.TransitionSelection))
    },
    dip: s.dip ? atemKey(s.dip.input) : null,
    wipe: wipeView(s.wipe),
    // A model says what it has; one that does not is taken at its settings.
    dve: s.DVE && (has?.DVEs ?? 1) > 0 ? { move: moveOf(s.DVE.style), reverse: s.DVE.reverse, flipFlop: s.DVE.flipFlop } : null,
    sting:
      s.stinger && (has?.stingers ?? 1) > 0
        ? {
            player: Math.max(0, s.stinger.source - 1),
            durationMs: msOf(s.stinger.clipDuration, fps),
            triggerMs: msOf(s.stinger.triggerPoint, fps),
            mixMs: msOf(s.stinger.mixRate, fps)
          }
        : null
  }
}

/* ----------------------------------------------------------------- keys */

const KEY_TYPE: Record<Enums.MixEffectKeyType, KeyType> = {
  [Enums.MixEffectKeyType.Luma]: 'luma',
  [Enums.MixEffectKeyType.Chroma]: 'chroma',
  [Enums.MixEffectKeyType.Pattern]: 'pattern',
  [Enums.MixEffectKeyType.DVE]: 'dve'
}
export const KEY_TYPE_ENUM: Record<KeyType, Enums.MixEffectKeyType> = {
  luma: Enums.MixEffectKeyType.Luma,
  chroma: Enums.MixEffectKeyType.Chroma,
  pattern: Enums.MixEffectKeyType.Pattern,
  dve: Enums.MixEffectKeyType.DVE
}

type Keyer = NonNullable<MixEffect['upstreamKeyers'][number]>

const lumaView = (l: { clip: number; gain: number; invert: boolean } | undefined, preMultiplied: boolean): LumaLevels => ({
  preMultiplied,
  clip: part(l?.clip, 1000),
  gain: part(l?.gain, 1000),
  invert: l?.invert ?? false
})

/** The settings of the older chroma key, whose colour is a hue alone, take the places of the newer one's nearest to them. */
const chromaView = (k: Keyer): ChromaLevels => {
  const fallback = defaultKey().chroma
  const p = k.advancedChromaSettings?.properties
  const s = k.advancedChromaSettings?.sample
  if (p) {
    return {
      color: s ? sampledColor(s) : fallback.color,
      foreground: part(p.foregroundLevel, 1000),
      background: part(p.backgroundLevel, 1000),
      edge: part(p.keyEdge, 1000),
      spill: part(p.spillSuppression, 1000),
      flare: part(p.flareSuppression, 1000)
    }
  }
  const old = k.chromaSettings
  if (!old) return fallback
  return {
    color: colorOf({ hue: old.hue, saturation: 1000, luma: 500 }),
    foreground: part(old.gain, 1000),
    background: part(old.ySuppress, 1000),
    edge: part(old.lift, 1000),
    spill: old.narrow ? 1 : 0,
    flare: 0
  }
}

const patternView = (k: Keyer): PatternKey => {
  const p = k.patternSettings
  if (!p) return defaultKey().pattern
  return {
    pattern: patternOf(p.style),
    size: part(p.size, 10_000),
    softness: part(p.softness, 10_000) * SOFT,
    x: part(p.positionX, 10_000, 0.5),
    y: part(p.positionY, 10_000, 0.5),
    invert: p.invert
  }
}

export const patternProps = (set: Partial<PatternKey>): Partial<NonNullable<Keyer['patternSettings']>> => ({
  ...(set.pattern !== undefined ? { style: patternNumber(set.pattern) as Enums.Pattern } : {}),
  ...(set.size !== undefined ? { size: parts(set.size, 10_000) } : {}),
  ...(set.softness !== undefined ? { softness: parts(set.softness / SOFT, 10_000) } : {}),
  ...(set.x !== undefined ? { positionX: parts(set.x, 10_000) } : {}),
  ...(set.y !== undefined ? { positionY: parts(set.y, 10_000) } : {}),
  ...(set.invert !== undefined ? { invert: set.invert } : {})
})

const borderView = (b: { borderEnabled: boolean; borderHue: number; borderSaturation: number; borderLuma: number } | undefined, hundredths: number): BoxBorder => ({
  on: b?.borderEnabled ?? false,
  width: hundredths / (ACROSS * 100),
  color: b ? colorOf({ hue: b.borderHue, saturation: b.borderSaturation, luma: b.borderLuma }) : '#ffffff'
})

const keyView = (k: Keyer | undefined): SwitcherView['keys'][number] => {
  const d = defaultKey()
  if (!k) return { ...d, onAir: false }
  const dve = k.dveSettings
  const settings: KeySettings = {
    type: KEY_TYPE[k.mixEffectKeyType] ?? 'luma',
    fill: atemKey(k.fillSource),
    key: atemKey(k.cutSource),
    luma: lumaView(k.lumaSettings, k.lumaSettings?.preMultiplied ?? false),
    chroma: chromaView(k),
    pattern: patternView(k),
    dve: dve ? { ...dvePlace(dve), border: borderView(dve, dve.borderOuterWidth + dve.borderInnerWidth) } : d.dve
  }
  return { ...settings, onAir: k.onAir }
}

const dskView = (d: AtemState['video']['downstreamKeyers'][number], fps: number): DskView => ({
  fill: d?.sources ? atemKey(d.sources.fillSource) : null,
  key: d?.sources ? atemKey(d.sources.cutSource) : null,
  luma: lumaView(d?.properties, d?.properties?.preMultiply ?? false),
  rateMs: msOf(d?.properties?.rate ?? Math.round(fps), fps),
  onAir: d?.onAir ?? false,
  tie: d?.properties?.tie ?? false,
  active: d?.inTransition ?? false,
  clock: null
})

/* -------------------------------------------- players and super source */

const poolView = (state: AtemState): Array<{ id: string; name: string }> => [
  ...state.media.stillPool.flatMap((s, i) => (s?.isUsed ? [{ id: `still:${i}`, name: s.fileName || tr('Still {number}', { number: i + 1 }) }] : [])),
  ...state.media.clipPool.flatMap((c, i) => (c?.isUsed ? [{ id: `clip:${i}`, name: c.name || tr('Clip {number}', { number: i + 1 }) }] : []))
]

/** A place in the media pool, by the page's id for it. */
export const poolSlot = (id: string): { clip: boolean; index: number } | null => {
  const m = /^(still|clip):(\d{1,3})$/.exec(id)
  return m ? { clip: m[1] === 'clip', index: Number(m[2]) } : null
}

const playerViews = (state: AtemState, pool: Array<{ id: string; name: string }>): PlayerView[] =>
  inputs(state)
    .filter((i) => i.internalPortType === Enums.InternalPortType.MediaPlayerFill)
    .map((i, n) => {
      const p = state.media.players[n]
      const clip = p?.sourceType === Enums.MediaSourceType.Clip
      const id = p ? (clip ? `clip:${p.clipIndex}` : `still:${p.stillIndex}`) : ''
      return {
        source: atemKey(i.inputId),
        media: pool.find((x) => x.id === id) ?? null,
        clip,
        playing: clip && (p?.playing ?? false),
        loop: p?.loop ?? false,
        startedAt: null,
        pausedAt: null
      }
    })

const superView = (state: AtemState): SuperSettings | null => {
  const s = state.video.superSources[0]
  if (!s) return null
  const own = s.boxes[0]?.border
  return {
    boxes: s.boxes
      .slice(0, state.info.superSources[0]?.boxCount ?? s.boxes.length)
      .map((b) =>
        b
          ? { on: b.enabled, source: atemKey(b.source), ...superPlace(b) }
          : { on: false, source: null, x: 0.5, y: 0.5, size: 0.5, crop: { left: 0, top: 0, right: 0, bottom: 0 } }
      ),
    background: s.properties ? atemKey(s.properties.artFillSource) : null,
    border: s.border
      ? borderView(s.border, s.border.borderOuterWidth + s.border.borderInnerWidth)
      : borderView(own, own ? own.borderWidthOutHorizontal : 0)
  }
}

/* ---------------------------------------------------------------- audio */

const FAIRLIGHT_MIX: Partial<Record<Enums.FairlightAudioMixOption, AudioMix>> = {
  [Enums.FairlightAudioMixOption.On]: 'on',
  [Enums.FairlightAudioMixOption.Off]: 'off',
  [Enums.FairlightAudioMixOption.AudioFollowVideo]: 'afv'
}
const CLASSIC_MIX: Record<Enums.AudioMixOption, AudioMix> = {
  [Enums.AudioMixOption.On]: 'on',
  [Enums.AudioMixOption.Off]: 'off',
  [Enums.AudioMixOption.AudioFollowVideo]: 'afv'
}

/** The sockets of its own the mixer has beside the video inputs, by the mixer's numbers for them. */
const SOCKETS: Record<number, string> = { 1001: 'XLR', 1101: 'AES/EBU', 1201: 'RCA', 1401: 'TRS' }

/** A sound's name, and the picture it comes in with. From 1000 up the mixer's numbers are not the video inputs'. */
const sound = (state: AtemState, id: number): Pick<AudioChannel, 'name' | 'source'> => {
  if (id < 1000) {
    const input = state.inputs[id]
    return { name: input?.shortName || tr('Input {number}', { number: id }), source: input ? atemKey(id) : null }
  }
  if (id > 2000 && id < 2100) {
    const fill = 3000 + (id - 2000) * 10
    return { name: state.inputs[fill]?.shortName || `MP${id - 2000}`, source: state.inputs[fill] ? atemKey(fill) : null }
  }
  if (id > 1300 && id < 1400) return { name: tr('Mic {number}', { number: id - 1300 }), source: null }
  if (id > 1500 && id < 1600) return { name: `MADI ${id - 1500}`, source: null }
  return { name: SOCKETS[id] ?? tr('Audio {number}', { number: id }), source: null }
}

/** The first of an input's sources is the input as a whole, as the panel's fader is. */
export const fairlightSource = (state: AtemState, input: number): [string, NonNullable<NonNullable<NonNullable<AtemState['fairlight']>['inputs'][number]>['sources'][string]>] | null => {
  const sources = state.fairlight?.inputs[input]?.sources
  for (const [id, s] of Object.entries(sources ?? {})) if (s?.properties) return [id, s]
  return null
}

const audioView = (state: AtemState): AudioView | null => {
  const fps = frameRate(state)
  if (state.fairlight) {
    const channels: AudioChannel[] = []
    for (const id of Object.keys(state.fairlight.inputs).map(Number).sort((a, b) => a - b)) {
      const p = fairlightSource(state, id)?.[1].properties
      if (!p) continue
      channels.push({
        id: String(id),
        ...sound(state, id),
        mix: FAIRLIGHT_MIX[p.mixOption] ?? 'off',
        gainDb: gainOf(p.faderGain),
        delayMs: p.maxFramesDelay > 0 ? msOf(p.framesDelay, fps) : null
      })
    }
    const phones = state.fairlight.monitor
    return {
      channels,
      masterDb: gainOf(state.fairlight.master?.properties?.faderGain ?? 0),
      headphones: phones ? { on: !phones.inputMasterMuted, gainDb: gainOf(phones.gain) } : null
    }
  }
  if (state.audio) {
    const { channels, master, monitor, headphones } = state.audio
    return {
      channels: Object.keys(channels)
        .map(Number)
        .sort((a, b) => a - b)
        .flatMap((id): AudioChannel[] => {
          const c = channels[id]
          return c ? [{ id: String(id), ...sound(state, id), mix: CLASSIC_MIX[c.mixOption] ?? 'off', gainDb: classicGain(c.gain), delayMs: null }] : []
        }),
      masterDb: classicGain(master?.gain ?? 0),
      headphones: monitor
        ? { on: monitor.enabled && !monitor.mute, gainDb: classicGain(monitor.gain) }
        : headphones
          ? { on: classicGain(headphones.gain) > GAIN_DB.min, gainDb: classicGain(headphones.gain) }
          : null
    }
  }
  return null
}

/* -------------------------------------------- streaming and recording */

const seconds = (t: { hours: number; minutes: number; seconds: number } | undefined): number => (t ? t.hours * 3600 + t.minutes * 60 + t.seconds : 0)

const streamingView = (state: AtemState): SwitcherView['streaming'] => {
  const s = state.streaming
  if (!s) return null
  const st = s.status?.state ?? Enums.StreamingStatus.Idle
  return {
    state:
      st & Enums.StreamingStatus.Stopping
        ? 'stopping'
        : st & Enums.StreamingStatus.Streaming
          ? 'streaming'
          : st & Enums.StreamingStatus.Connecting
            ? 'connecting'
            : 'idle',
    service: s.service?.serviceName ?? '',
    seconds: seconds(s.duration),
    kbps: Math.round((s.stats?.encodingBitrate ?? 0) / 1000),
    cache: s.stats?.cacheUsed ?? 0
  }
}

const RECORDING_ERRORS: Partial<Record<Enums.RecordingError, string>> = {
  get [Enums.RecordingError.NoMedia]() { return tr('No drive') },
  get [Enums.RecordingError.MediaFull]() { return tr('The drive is full') },
  get [Enums.RecordingError.MediaError]() { return tr('The drive has an error') },
  get [Enums.RecordingError.MediaUnformatted]() { return tr('The drive is not formatted') },
  get [Enums.RecordingError.DroppingFrames]() { return tr('Dropping frames') },
  get [Enums.RecordingError.Unknown]() { return tr('Recording error') }
}

const recordingView = (state: AtemState): SwitcherView['recording'] => {
  const r = state.recording
  if (!r) return null
  const st = r.status?.state ?? Enums.RecordingStatus.Idle
  const err = r.status?.error
  const disks = Object.values(r.disks).filter((d) => d !== undefined).length
  return {
    state: st & Enums.RecordingStatus.Stopping ? 'stopping' : st & Enums.RecordingStatus.Recording ? 'recording' : 'idle',
    seconds: seconds(r.duration),
    error: err === undefined || err === Enums.RecordingError.None ? null : (RECORDING_ERRORS[err] ?? null),
    minutesLeft: disks > 0 && r.status ? Math.floor(r.status.recordingTimeAvailable / 60) : null,
    disks,
    iso: r.recordAllInputs ?? null,
    name: r.properties.filename
  }
}

/* ------------------------------------------------------------- the view */

/** The page's view of a connected switcher; `cameras` is what its cameras have said of themselves (atem-camera.ts). */
export const atemView = (state: AtemState, address: string, cameras: Record<StreamSourceKey, CameraControl[]> = {}): SwitcherView => {
  const off = offView(address, 'connected')
  const me = state.video.mixEffects[0]
  const fps = frameRate(state)
  const mv = state.settings.multiViewers[0]
  const mvInfo = state.info.multiviewer
  const keyCount = me ? (state.info.mixEffects[0]?.keyCount ?? me.upstreamKeyers.length) : 0
  const pool = poolView(state)
  const all = inputs(state)
  const auxNames = all.filter((i) => i.internalPortType === Enums.InternalPortType.Auxiliary)
  const macroName = (i: number): string => state.macro.macroProperties[i]?.name || tr('Macro {number}', { number: i + 1 })
  return {
    ...off,
    model: modelName(state),
    firmware: firmwareName(state.info.apiVersion),
    sources: busSources(state),
    keySources: all.filter((i) => i.internalPortType === Enums.InternalPortType.MediaPlayerKey).map(sourceOf),
    program: me ? atemKey(me.programInput) : null,
    preview: me ? atemKey(me.previewInput) : null,
    transition: me ? transitionView(state, me, keyCount) : off.transition,
    fade: {
      black: me?.fadeToBlack?.isFullyBlack ?? false,
      active: me?.fadeToBlack?.inTransition ?? false,
      clock: null,
      rateMs: msOf(me?.fadeToBlack?.rate ?? Math.round(fps), fps)
    },
    keys: Array.from({ length: keyCount }, (_, k) => keyView(me?.upstreamKeyers[k])),
    dsks: state.video.downstreamKeyers.map((d) => dskView(d, fps)),
    colors: all
      .filter((i) => i.internalPortType === Enums.InternalPortType.ColorGenerator)
      .map((i, n) => {
        const c = state.colorGenerators?.[n]
        return { source: atemKey(i.inputId), color: c ? colorOf(c) : '#000000' }
      }),
    players: playerViews(state, pool),
    pool,
    super: superView(state),
    audio: audioView(state),
    cameras,
    outs: state.video.auxilliaries.map((source, i) => ({
      id: String(i),
      name: auxNames[i]?.longName || tr('Output {number}', { number: i + 1 }),
      source: source === undefined ? null : atemKey(source)
    })),
    outSources: outputSources(state),
    macros: state.macro.macroProperties.flatMap((m, i) => (m?.isUsed ? [{ id: String(i), name: macroName(i) }] : [])),
    macroRunning: state.macro.macroPlayer.isRunning ? String(state.macro.macroPlayer.macroIndex) : null,
    macroRecording: state.macro.macroRecorder.isRecording ? String(state.macro.macroRecorder.macroIndex) : null,
    multiview:
      mv && mvInfo && mvInfo.count > 0
        ? {
            windowCount: mvInfo.windowCount,
            layout: mv.properties?.layout ?? 12,
            swapped: mv.properties?.programPreviewSwapped ?? false,
            windows: mv.windows.filter((w): w is NonNullable<typeof w> => w !== undefined).map((w) => ({ index: w.windowIndex, source: atemKey(w.source) }))
          }
        : null,
    streaming: streamingView(state),
    recording: recordingView(state)
  }
}
