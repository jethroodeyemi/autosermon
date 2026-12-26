/**
 * This computer's switcher: the buses, the transition, the keys and the rest
 * of the panel on the Live page, worked as an ATEM's are.
 *
 * It holds what is on and what is next and says so in a view; the pictures
 * are drawn from that view wherever they show (renderer/src/live). A
 * transition, a fade and a key's own fade run on the wall clock: the view
 * says when each began and how long it takes, every window draws it from
 * that, and a timer here ends it. How the switcher is set (SwitcherPanel) is
 * kept with the stream's settings, saved a moment after it is worked.
 *
 * What is on Program and Preview is not kept: a service begins on its lead
 * camera, not on whatever was up when the last one ended.
 */
import { tr } from '../../../shared/i18n'
import {
  APP_SOUND,
  KEY_COUNT,
  PIP_POSITIONS,
  RATE_MS,
  SWITCHER_STYLES,
  appChannels,
  appSources,
  channelDefault,
  channelWith,
  coercePanel,
  defaultPanel,
  dskWith,
  dveWith,
  GAIN_DB,
  hexColor,
  keyWith,
  OUT_SOURCES,
  runPosition,
  stingWith,
  superBoxWith,
  superWith,
  wipeWith,
  withoutSource,
  type CameraControl,
  type PlayerView,
  type RunClock,
  type SwitcherCommand,
  type SwitcherPanel,
  type SwitcherSource,
  type SwitcherStyle,
  type SwitcherView
} from '../../../shared/switcher'
import type { AudioInput, StreamSourceKey, VideoInput } from '../../../shared/types'
import { fadeAmount, onAirShares } from '../../../shared/switcher-picture'

/** A library file a media player can hold. */
export interface PlayerMedia {
  id: string
  name: string
  clip: boolean
  /** A clip's length; null when it is not known. */
  durationMs: number | null
}

export interface SoftHost {
  now(): number
  /** Runs `fn` after `ms`; the answer calls it off. */
  later(ms: number, fn: () => void): () => void
  /** Something in the view changed. */
  changed(): void
  /** The set-up changed: kept with the stream's settings. */
  save(panel: SwitcherPanel): void
  media(assetId: string): PlayerMedia | null
}

/** What the rest of the app knows that the view shows. */
export interface SoftContext {
  /** The audience's screens, which a key can take on a clear background. */
  screens: Array<{ id: string; name: string }>
  cameras: Record<StreamSourceKey, CameraControl[]>
  macros: Array<{ id: string; name: string }>
  outs: SwitcherView['outs']
}

interface PlayerRun {
  playing: boolean
  /** While it plays: when the clip was at its first frame. */
  startedAt: number
  /** While it does not: where it is stopped, in ms. */
  atMs: number
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Said of a part this switcher does not have, by its number when it was given one. */
const NO_SUCH = {
  'media player': (number: number | null) => (number === null ? tr('There is no media player.') : tr('There is no media player {number}.', { number })),
  key: (number: number | null) => (number === null ? tr('There is no key.') : tr('There is no key {number}.', { number })),
  'downstream key': (number: number | null) => (number === null ? tr('There is no downstream key.') : tr('There is no downstream key {number}.', { number })),
  color: (number: number | null) => (number === null ? tr('There is no color.') : tr('There is no color {number}.', { number })),
  box: (number: number | null) => (number === null ? tr('There is no box.') : tr('There is no box {number}.', { number }))
}

export class SoftSwitcher {
  private panel: SwitcherPanel = defaultPanel()
  private video: VideoInput[] = []
  private audio: AudioInput[] = []
  private sources: SwitcherSource[] = appSources([])
  private program: StreamSourceKey | null = null
  private preview: StreamSourceKey | null = null

  private next = { background: true, keys: Array.from({ length: KEY_COUNT }, () => false) }
  private keyOnAir: boolean[] = Array.from({ length: KEY_COUNT }, () => false)
  private previewing = false
  /** The transition under way: on its clock, or held by the fader bar at `position`. */
  private run: { clock: RunClock | null; position: number; preview: boolean } | null = null
  private fade: { black: boolean; clock: RunClock | null } = { black: false, clock: null }
  private ties: boolean[] = []
  private dskClocks: Array<RunClock | null> = []
  private players: PlayerRun[] = []
  private readonly timers = new Map<string, () => void>()

  constructor(private readonly host: SoftHost) {
    this.reset()
  }

  /* ----------------------------------------------------------- set-up */

  private reset(): void {
    this.ties = this.panel.dsks.map(() => false)
    this.dskClocks = this.panel.dsks.map(() => null)
    this.players = this.panel.players.map(() => ({ playing: false, startedAt: 0, atMs: 0 }))
  }

  /** The set-up as the settings have it: read at the start, and again when something else changed it. */
  load(panel: unknown): void {
    this.panel = coercePanel(panel)
    if (this.players.length !== this.panel.players.length) this.reset()
  }

  /** The set-up now, as it is kept. */
  get settings(): SwitcherPanel {
    return this.panel
  }

  /** The cameras and sound inputs there are (Settings → Inputs). What named one that has gone shows nothing. */
  setInputs(video: readonly VideoInput[], audio: readonly AudioInput[], lead: StreamSourceKey | null = null): void {
    this.video = [...video]
    this.audio = [...audio]
    this.sources = appSources(video)
    const known = new Set(this.sources.map((s) => s.key))
    const gone = (key: StreamSourceKey): boolean => key.startsWith('cam:') && !known.has(key)
    if (this.named().some(gone)) this.set(withoutSource(this.panel, gone))
    const cameras = this.sources.filter((s) => s.kind === 'input').map((s) => s.key)
    const start = [...cameras, 'slides']
    if (!this.program || !known.has(this.program)) this.program = lead && known.has(lead) ? lead : start[0]
    if (!this.preview || !known.has(this.preview) || this.preview === this.program) this.preview = start.find((k) => k !== this.program) ?? 'black'
  }

  /** Every source the set-up names. */
  private named(): StreamSourceKey[] {
    const p = this.panel
    return [
      p.dip,
      p.wipe.borderSource,
      ...p.keys.flatMap((k) => [k.fill, k.key]),
      ...p.dsks.flatMap((k) => [k.fill, k.key]),
      p.super.background,
      ...p.super.boxes.map((b) => b.source)
    ].filter((k): k is StreamSourceKey => k !== null)
  }

  private set(panel: SwitcherPanel): void {
    this.panel = panel
    this.host.save(panel)
  }

  /* --------------------------------------------------------- the view */

  has(key: unknown): key is StreamSourceKey {
    return typeof key === 'string' && this.sources.some((s) => s.key === key)
  }

  get onProgram(): StreamSourceKey | null {
    return this.program
  }

  get onPreview(): StreamSourceKey | null {
    return this.preview
  }

  private rate(style: SwitcherStyle = this.panel.style): number {
    return style === 'sting' ? this.panel.sting.durationMs : this.panel.rates[style]
  }

  private position(now = this.host.now()): number {
    return this.run ? (this.run.clock ? runPosition(this.run.clock, now) : this.run.position) : 0
  }

  private player(i: number): PlayerView {
    const set = this.panel.players[i]
    const run = this.players[i]
    const media = set.assetId ? this.host.media(set.assetId) : null
    return {
      source: `media:${i + 1}`,
      media: media ? { id: media.id, name: media.name } : null,
      clip: media?.clip ?? false,
      playing: Boolean(media?.clip) && run.playing,
      loop: set.loop,
      startedAt: media?.clip && run.playing ? run.startedAt : null,
      pausedAt: media?.clip && !run.playing ? run.atMs / 1000 : null
    }
  }

  view(context: SoftContext): SwitcherView {
    const p = this.panel
    const screens: SwitcherSource[] = context.screens.map((o) => ({ key: `screen:${o.id}`, short: o.name, long: o.name, kind: 'other' }))
    return {
      kind: 'app',
      status: 'connected',
      address: '',
      error: null,
      model: '',
      firmware: '',
      sources: this.sources,
      keySources: screens,
      program: this.program,
      preview: this.preview,
      transition: {
        style: p.style,
        rateMs: this.rate(),
        active: this.run !== null,
        position: this.position(),
        clock: this.run?.clock ?? null,
        preview: this.run ? this.run.preview : this.previewing,
        next: { background: this.next.background, keys: [...this.next.keys] },
        dip: p.dip,
        wipe: p.wipe,
        dve: p.dve,
        sting: p.sting
      },
      fade: { black: this.fade.black, active: this.fade.clock !== null, clock: this.fade.clock, rateMs: p.rates.fade },
      keys: p.keys.map((k, i) => ({ ...k, onAir: this.keyOnAir[i] })),
      dsks: p.dsks.map((k, i) => ({ ...k, tie: this.ties[i], active: this.dskClocks[i] !== null, clock: this.dskClocks[i] })),
      colors: p.colors.map((color, i) => ({ source: `color:${i + 1}`, color })),
      players: p.players.map((_, i) => this.player(i)),
      pool: null,
      super: p.super,
      audio: { channels: appChannels(this.video, this.audio, p.audio.channels), masterDb: p.audio.masterDb, headphones: { on: p.audio.headphones.on, gainDb: p.audio.headphones.gainDb } },
      cameras: context.cameras,
      outs: context.outs,
      outSources: [...OUT_SOURCES, ...this.sources],
      macros: context.macros,
      macroRunning: null,
      macroRecording: null,
      multiview: null,
      streaming: null,
      recording: null
    }
  }

  /* -------------------------------------------------------- switching */

  setPreview(key: StreamSourceKey): void {
    this.preview = key
    this.host.changed()
  }

  /** A source straight to air. A transition under way goes on, to what is on Preview. */
  setProgram(key: StreamSourceKey): void {
    if (this.preview === key) this.preview = this.program
    this.program = key
    this.roll()
    this.host.changed()
  }

  /** Preview to air: at once, or with the transition. */
  take(how: 'cut' | 'transition'): void {
    if (this.next.background && !this.preview) throw new Error(tr('Nothing is on Preview.'))
    if (how === 'cut') return this.previewing && !this.run ? this.host.changed() : this.finish()
    // Auto while it runs does nothing more; one the fader bar holds goes on from there.
    if (this.run?.clock) return
    const from = this.run?.position ?? 0
    const leftMs = Math.round(this.rate() * (1 - from))
    this.run = { clock: { at: this.host.now(), from, leftMs }, position: from, preview: this.previewing }
    if (!this.run.preview) this.roll()
    this.timer('transition', leftMs, () => this.finish())
    this.host.changed()
  }

  /** The transition is over, or cut short: what it was bringing is on. */
  private finish(): void {
    const rehearsed = this.run?.preview === true
    const ran = this.run !== null
    this.cancel('transition')
    this.run = null
    if (!rehearsed) {
      if (this.next.background && this.preview) {
        const was = this.program
        this.program = this.preview
        this.preview = was ?? this.preview
      }
      this.next.keys.forEach((on, i) => {
        if (on) this.keyOnAir[i] = !this.keyOnAir[i]
      })
      if (this.ties.some(Boolean)) {
        this.set({ ...this.panel, dsks: this.panel.dsks.map((k, i) => (this.ties[i] ? { ...k, onAir: !k.onAir } : k)) })
      }
      this.roll()
    }
    // Flip flop: the next one runs the other way.
    const { style, wipe, dve } = this.panel
    if (ran && style === 'wipe' && wipe.flipFlop) this.set({ ...this.panel, wipe: { ...wipe, reverse: !wipe.reverse } })
    if (ran && style === 'dve' && dve.flipFlop) this.set({ ...this.panel, dve: { ...dve, reverse: !dve.reverse } })
    this.host.changed()
  }

  /** The fader bar: 0 lets go of the transition, 1 ends it. */
  private fader(to: number): void {
    const position = clamp(to, 0, 1)
    this.cancel('transition')
    if (position >= 1) return this.finish()
    if (position <= 0) {
      this.run = null
      this.roll()
    } else {
      const rehearsing = this.run?.preview ?? this.previewing
      if (!this.run && !rehearsing) this.roll(true)
      this.run = { clock: null, position, preview: rehearsing }
    }
    this.host.changed()
  }

  /** Clips on a media player that is on air, or coming to it, play from the start. */
  private roll(coming = this.run !== null): void {
    const shares = onAirShares(
      {
        program: this.program,
        preview: coming ? this.preview : null,
        transition: { ...this.still(), active: coming, position: 0.5 },
        keys: this.panel.keys.map((k, i) => ({ ...k, onAir: this.keyOnAir[i] })),
        super: this.panel.super
      },
      this.host.now()
    )
    this.panel.dsks.forEach((k, i) => {
      if (k.fill && (k.onAir || this.dskClocks[i] || (coming && this.ties[i]))) shares[k.fill] = 1
    })
    this.players.forEach((run, i) => {
      const up = (shares[`media:${i + 1}`] ?? 0) > 0
      if (up && !run.playing && !this.rolled[i]) this.play(i, true, 0)
      this.rolled[i] = up
    })
  }
  /** Whether each player was on air at the last look: a clip stopped by hand while it is up stays stopped. */
  private readonly rolled: boolean[] = [false, false]

  private still(): SwitcherView['transition'] {
    const p = this.panel
    return { style: p.style, rateMs: this.rate(), active: false, position: 0, clock: null, preview: false, next: this.next, dip: p.dip, wipe: p.wipe, dve: p.dve, sting: p.sting }
  }

  private fadeToBlack(): void {
    const now = this.host.now()
    const rate = this.panel.rates.fade
    // Pressed again part way, it turns round where it is.
    const covered = fadeAmount({ black: this.fade.black, active: this.fade.clock !== null, clock: this.fade.clock, rateMs: rate }, now)
    const toBlack = this.fade.clock ? this.fade.black : !this.fade.black
    const from = toBlack ? covered : 1 - covered
    const leftMs = Math.round(rate * (1 - from))
    this.fade = { black: !toBlack, clock: { at: now, from, leftMs } }
    this.timer('fade', leftMs, () => {
      this.fade = { black: toBlack, clock: null }
      this.host.changed()
    })
  }

  private dskAuto(i: number): void {
    if (this.dskClocks[i]) return
    const leftMs = this.panel.dsks[i].rateMs
    this.dskClocks[i] = { at: this.host.now(), from: 0, leftMs }
    this.roll()
    this.timer(`dsk${i}`, leftMs, () => {
      this.dskClocks[i] = null
      this.setDsk(i, { onAir: !this.panel.dsks[i].onAir })
      this.host.changed()
    })
  }

  private setDsk(i: number, change: Partial<SwitcherPanel['dsks'][number]>): void {
    this.set({ ...this.panel, dsks: this.panel.dsks.map((k, n) => (n === i ? { ...k, ...change } : k)) })
    this.roll()
  }

  /* ---------------------------------------------------- media players */

  private play(i: number, on: boolean, fromMs?: number): void {
    const set = this.panel.players[i]
    const media = set.assetId ? this.host.media(set.assetId) : null
    const now = this.host.now()
    const at = this.playerAt(i, now)
    this.cancel(`player${i}`)
    if (!on || !media?.clip) {
      this.players[i] = { playing: false, startedAt: 0, atMs: fromMs ?? at }
      return
    }
    // One that had run to its end starts again.
    const over = media.durationMs !== null && !set.loop && at >= media.durationMs - 50
    const from = fromMs ?? (over ? 0 : at)
    this.players[i] = { playing: true, startedAt: now - from, atMs: from }
    if (!set.loop && media.durationMs !== null) {
      this.timer(`player${i}`, Math.max(0, media.durationMs - from), () => {
        this.players[i] = { playing: false, startedAt: 0, atMs: media.durationMs ?? 0 }
        this.host.changed()
      })
    }
  }

  private playerAt(i: number, now: number): number {
    const run = this.players[i]
    if (!run.playing) return run.atMs
    const set = this.panel.players[i]
    const length = set.assetId ? (this.host.media(set.assetId)?.durationMs ?? null) : null
    const at = Math.max(0, now - run.startedAt)
    return length ? (set.loop ? at % length : Math.min(at, length)) : at
  }

  private setPlayer(command: Extract<SwitcherCommand, { kind: 'player' }>): void {
    const i = this.index(command.player, this.panel.players.length, 'media player')
    if (command.media !== undefined || command.loop !== undefined) {
      const was = this.panel.players[i]
      const assetId = command.media === undefined ? was.assetId : command.media
      if (assetId !== null && (typeof assetId !== 'string' || !this.host.media(assetId))) throw new Error(tr('That file is not in the media library.'))
      const loop = typeof command.loop === 'boolean' ? command.loop : was.loop
      this.set({ ...this.panel, players: this.panel.players.map((p, n) => (n === i ? { assetId, loop } : p)) })
      if (assetId !== was.assetId) {
        this.cancel(`player${i}`)
        this.players[i] = { playing: false, startedAt: 0, atMs: 0 }
        // Put in a player that is on air, it plays there.
        this.rolled[i] = false
        this.roll()
      } else if (this.players[i].playing) this.play(i, true)
    }
    const begin = command.begin === true
    if (typeof command.playing === 'boolean' || begin) this.play(i, command.playing ?? this.players[i].playing, begin ? 0 : undefined)
  }

  /* --------------------------------------------------------- commands */

  private index(n: unknown, count: number, what: keyof typeof NO_SUCH): number {
    if (!Number.isInteger(n) || (n as number) < 0 || (n as number) >= count) throw new Error(NO_SUCH[what](isNumber(n) ? n + 1 : null))
    return n as number
  }

  private source(key: unknown): StreamSourceKey {
    if (!this.has(key)) throw new Error(tr('That is not a source on the switcher.'))
    return key
  }

  /** One press on the panel, apart from Program, Preview, Cut and Auto, which the stream's own calls make (index.ts). */
  command(c: SwitcherCommand): void {
    const p = this.panel
    switch (c.kind) {
      case 'program':
        return this.setProgram(this.source(c.source))
      case 'preview':
        return this.setPreview(this.source(c.source))
      case 'cut':
        return this.take('cut')
      case 'auto':
        return this.take('transition')
      case 'position':
        if (!isNumber(c.position)) return
        return this.fader(c.position)
      case 'fadeToBlack':
        this.fadeToBlack()
        break
      case 'fadeRate':
        this.set({ ...p, rates: { ...p.rates, fade: this.ms(c.ms) } })
        break
      case 'style': {
        if (!SWITCHER_STYLES.some((x) => x.id === c.style)) throw new Error(tr('That is not a transition the switcher has.'))
        this.set({
          ...p,
          style: c.style,
          ...(c.pattern ? { wipe: wipeWith(p.wipe, { pattern: c.pattern }) } : {}),
          ...(c.move ? { dve: dveWith(p.dve, { move: c.move }) } : {})
        })
        break
      }
      case 'rate':
        this.set(p.style === 'sting' ? { ...p, sting: stingWith(p.sting, { durationMs: this.ms(c.ms) }) } : { ...p, rates: { ...p.rates, [p.style]: this.ms(c.ms) } })
        break
      case 'previewTransition':
        this.previewing = c.on === true
        break
      case 'next': {
        const now = { background: this.next.background, keys: [...this.next.keys] }
        if (c.part === 'background') now.background = c.on === true
        else now.keys[this.index(c.part, KEY_COUNT, 'key')] = c.on === true
        // A transition takes something.
        if (now.background || now.keys.some(Boolean)) this.next = now
        break
      }
      case 'dip':
        this.set({ ...p, dip: this.source(c.source) })
        break
      case 'wipe':
        this.set({ ...p, wipe: wipeWith(p.wipe, c.set) })
        break
      case 'dve':
        this.set({ ...p, dve: dveWith(p.dve, c.set) })
        break
      case 'sting':
        this.set({ ...p, sting: stingWith(p.sting, c.set) })
        break
      case 'keyOnAir':
        this.keyOnAir[this.index(c.key, KEY_COUNT, 'key')] = c.on === true
        this.roll()
        break
      case 'key':
        this.setKey(this.index(c.key, KEY_COUNT, 'key'), c.set)
        break
      case 'pip':
        this.pip(c)
        break
      case 'dskOnAir': {
        const i = this.index(c.dsk, p.dsks.length, 'downstream key')
        this.cancel(`dsk${i}`)
        this.dskClocks[i] = null
        this.setDsk(i, { onAir: c.on === true })
        break
      }
      case 'dskTie':
        this.ties[this.index(c.dsk, p.dsks.length, 'downstream key')] = c.on === true
        break
      case 'dskAuto':
        this.dskAuto(this.index(c.dsk, p.dsks.length, 'downstream key'))
        break
      case 'dsk': {
        const i = this.index(c.dsk, p.dsks.length, 'downstream key')
        this.setDsk(i, dskWith(p.dsks[i], c.set))
        break
      }
      case 'color': {
        const i = this.index(c.color, p.colors.length, 'color')
        this.set({ ...p, colors: p.colors.map((was, n) => (n === i ? hexColor(c.value, was) : was)) })
        break
      }
      case 'player':
        this.setPlayer(c)
        break
      case 'superBox': {
        const i = this.index(c.box, p.super.boxes.length, 'box')
        this.set({ ...p, super: { ...p.super, boxes: p.super.boxes.map((b, n) => (n === i ? superBoxWith(b, c.set) : b)) } })
        this.roll()
        break
      }
      case 'super':
        this.set({ ...p, super: superWith(p.super, c.set) })
        this.roll()
        break
      case 'audio': {
        const id = typeof c.channel === 'string' ? c.channel : ''
        if (id !== APP_SOUND && !/^media:[12]$/.test(id) && !this.audio.some((a) => a.id === id)) throw new Error(tr('That is not a sound on the switcher.'))
        const was = p.audio.channels[id] ?? channelDefault(id, this.video)
        this.set({ ...p, audio: { ...p.audio, channels: { ...p.audio.channels, [id]: channelWith(was, c) } } })
        break
      }
      case 'master':
        if (isNumber(c.gainDb)) this.set({ ...p, audio: { ...p.audio, masterDb: clamp(c.gainDb, GAIN_DB.min, GAIN_DB.max) } })
        break
      case 'headphones': {
        const was = p.audio.headphones
        this.set({
          ...p,
          audio: {
            ...p.audio,
            headphones: {
              ...was,
              on: typeof c.on === 'boolean' ? c.on : was.on,
              gainDb: isNumber(c.gainDb) ? clamp(c.gainDb, GAIN_DB.min, GAIN_DB.max) : was.gainDb,
              device: typeof c.device === 'string' ? c.device.slice(0, 300) : was.device
            }
          }
        })
        break
      }
      default:
        throw new Error(tr('The switcher has no such control.'))
    }
    this.host.changed()
  }

  private ms(v: unknown): number {
    return Math.round(clamp(isNumber(v) ? v : RATE_MS.min, RATE_MS.min, RATE_MS.max))
  }

  private setKey(i: number, change: unknown): void {
    this.set({ ...this.panel, keys: this.panel.keys.map((k, n) => (n === i ? keyWith(k, change) : k)) })
    this.roll()
  }

  /** Picture in picture: Key 1 as a box in one of the six places, on or off. */
  private pip(c: Extract<SwitcherCommand, { kind: 'pip' }>): void {
    const key = this.panel.keys[0]
    const place = c.position ? PIP_POSITIONS.find((x) => x.id === c.position)?.place : undefined
    if (c.position && !place) throw new Error(tr('That is not a place for the picture.'))
    // The first camera not already filling the screen, until one is chosen.
    const fill = key.fill ?? this.sources.find((s) => s.kind === 'input' && s.key !== this.program)?.key ?? (this.program === 'slides' ? null : 'slides')
    this.setKey(0, { type: 'dve', fill, ...(place ? { dve: place } : {}) })
    if (typeof c.on === 'boolean') this.keyOnAir[0] = c.on
    this.roll()
  }

  /* ----------------------------------------------------------- timers */

  private timer(name: string, ms: number, fn: () => void): void {
    this.cancel(name)
    this.timers.set(
      name,
      this.host.later(ms, () => {
        this.timers.delete(name)
        fn()
      })
    )
  }

  private cancel(name: string): void {
    this.timers.get(name)?.()
    this.timers.delete(name)
  }

  dispose(): void {
    for (const off of this.timers.values()) off()
    this.timers.clear()
  }
}
