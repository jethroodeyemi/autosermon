/**
 * Control of an ATEM switcher over the network.
 *
 * Every ATEM since firmware 7.2 speaks the same protocol on UDP port 9910,
 * and reports what it is: its model, its inputs, how many keyers and
 * downstream keyers it has, whether it streams or records. The controller
 * keeps no list of models; the panel is built from what the switcher says.
 *
 * It answers with the same view and takes the same presses as this
 * computer's own switcher (shared/switcher.ts); the switcher's units are
 * atem-view.ts's business.
 *
 * The library is reached through `AtemLike`, the part of it this uses, so the
 * tests can stand a pretend switcher in its place (atem-fake.ts) — there is
 * no ATEM emulator worth the name.
 */
import { tr, trn } from '../../../shared/i18n'
import type { Atem, AtemState } from 'atem-connection'
import * as Enums from 'atem-connection/dist/enums'
import { CameraControlCommand } from 'atem-connection/dist/commands/CameraControlCommand'
import {
  PIP_POSITIONS,
  RATE_MS,
  SWITCHER_STYLES,
  channelWith,
  dskWith,
  dveWith,
  hexColor,
  keyWith,
  stingWith,
  superBoxWith,
  superWith,
  wipeWith,
  type AudioMix,
  type BoxBorder,
  type KeyPatch,
  type SwitcherCommand,
  type SwitcherLevels,
  type SwitcherView
} from '../../../shared/switcher'
import type { StreamSourceKey } from '../../../shared/types'
import { AtemCameras, cameraMessage, cameraReset, type CameraMessage } from './atem-camera'
import {
  KEY_TYPE_ENUM,
  MOVE_ENUM,
  STYLE_ENUM,
  atemColor,
  atemInput,
  atemView,
  borderWidth,
  chromaSample,
  dveBox,
  fairlightGain,
  fairlightSource,
  frameRate,
  framesOf,
  offView,
  parts,
  patternProps,
  poolSlot,
  superBox,
  wipeProps
} from './atem-view'

/** The library's calls the controller makes. */
export type AtemCalls = Pick<
  Atem,
  | 'changeProgramInput'
  | 'changePreviewInput'
  | 'cut'
  | 'autoTransition'
  | 'fadeToBlack'
  | 'setFadeToBlackRate'
  | 'setTransitionStyle'
  | 'setMixTransitionSettings'
  | 'setDipTransitionSettings'
  | 'setWipeTransitionSettings'
  | 'setDVETransitionSettings'
  | 'setStingerTransitionSettings'
  | 'setTransitionPosition'
  | 'previewTransition'
  | 'setUpstreamKeyerOnAir'
  | 'setUpstreamKeyerType'
  | 'setUpstreamKeyerFillSource'
  | 'setUpstreamKeyerCutSource'
  | 'setUpstreamKeyerLumaSettings'
  | 'setUpstreamKeyerChromaSettings'
  | 'setUpstreamKeyerAdvancedChromaProperties'
  | 'setUpstreamKeyerAdvancedChromaSample'
  | 'setUpstreamKeyerPatternSettings'
  | 'setUpstreamKeyerDVESettings'
  | 'setDownstreamKeyOnAir'
  | 'setDownstreamKeyTie'
  | 'autoDownstreamKey'
  | 'setDownstreamKeyFillSource'
  | 'setDownstreamKeyCutSource'
  | 'setDownstreamKeyGeneralProperties'
  | 'setDownstreamKeyRate'
  | 'setColorGeneratorColour'
  | 'setMediaPlayerSettings'
  | 'setMediaPlayerSource'
  | 'setSuperSourceBoxSettings'
  | 'setSuperSourceProperties'
  | 'setSuperSourceBorder'
  | 'setSuperSourceBoxBorder'
  | 'setAuxSource'
  | 'macroRun'
  | 'macroStop'
  | 'macroStartRecord'
  | 'macroStopRecord'
  | 'startStreaming'
  | 'stopStreaming'
  | 'setStreamingService'
  | 'startRecording'
  | 'stopRecording'
  | 'setRecordingSettings'
  | 'setEnableISORecording'
  | 'switchRecordingDisk'
  | 'setFairlightAudioMixerSourceProps'
  | 'setFairlightAudioMixerMasterProps'
  | 'setFairlightAudioMixerMonitorProps'
  | 'startFairlightMixerSendLevels'
  | 'stopFairlightMixerSendLevels'
  | 'setClassicAudioMixerInputProps'
  | 'setClassicAudioMixerMasterProps'
  | 'setClassicAudioMixerMonitorProps'
  | 'setClassicAudioMixerHeadphonesProps'
  | 'setMultiViewerWindowSource'
  | 'uploadStill'
  | 'sendCommand'
>

/** What a level event says, for the parts of it read here. */
export interface AtemLevels {
  type: 'master' | 'source'
  index?: number
  levels: { leftPeak: number; rightPeak: number }
}

/** The part of atem-connection's Atem the controller uses. */
export interface AtemLike extends AtemCalls {
  readonly state: AtemState | undefined
  on(event: 'connected' | 'disconnected', listener: () => void): unknown
  on(event: 'stateChanged', listener: (state: AtemState, paths: string[]) => void): unknown
  on(event: 'receivedCommands', listener: (commands: unknown[]) => void): unknown
  on(event: 'levelChanged', listener: (levels: AtemLevels) => void): unknown
  on(event: 'error' | 'info' | 'debug', listener: (message: string) => void): unknown
  removeAllListeners(): unknown
  connect(address: string, port?: number): Promise<void>
  disconnect(): Promise<void>
  destroy(): Promise<void>
}

/** How long a switcher has to answer before the operator is told nothing did. */
export const ANSWER_MS = 5000
/** The page is sent the switcher's state this often at most: a transition changes it every frame. */
const VIEW_MS = 66

const FAIRLIGHT_MIX: Record<AudioMix, Enums.FairlightAudioMixOption> = {
  on: Enums.FairlightAudioMixOption.On,
  off: Enums.FairlightAudioMixOption.Off,
  afv: Enums.FairlightAudioMixOption.AudioFollowVideo
}
const CLASSIC_MIX: Record<AudioMix, Enums.AudioMixOption> = {
  on: Enums.AudioMixOption.On,
  off: Enums.AudioMixOption.Off,
  afv: Enums.AudioMixOption.AudioFollowVideo
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))
/** What the switcher has of each part, for a number past the last of them. */
const HAS = {
  'upstream key': (n: number) => (n > 0 ? trn(n, 'The switcher has {n} upstream key.', 'The switcher has {n} upstream keys.') : tr('The switcher has no upstream keys.')),
  'downstream key': (n: number) => (n > 0 ? trn(n, 'The switcher has {n} downstream key.', 'The switcher has {n} downstream keys.') : tr('The switcher has no downstream keys.')),
  color: (n: number) => (n > 0 ? trn(n, 'The switcher has {n} color.', 'The switcher has {n} colors.') : tr('The switcher has no colors.')),
  box: (n: number) => (n > 0 ? trn(n, 'The switcher has {n} box.', 'The switcher has {n} boxes.') : tr('The switcher has no boxes.')),
  output: (n: number) => (n > 0 ? trn(n, 'The switcher has {n} output.', 'The switcher has {n} outputs.') : tr('The switcher has no outputs.')),
  macro: (n: number) => (n > 0 ? trn(n, 'The switcher has {n} macro.', 'The switcher has {n} macros.') : tr('The switcher has no macros.')),
  'multiview window': (n: number) => (n > 0 ? trn(n, 'The switcher has {n} multiview window.', 'The switcher has {n} multiview windows.') : tr('The switcher has no multiview windows.')),
  'media player': (n: number) => (n > 0 ? trn(n, 'The switcher has {n} media player.', 'The switcher has {n} media players.') : tr('The switcher has no media players.'))
}

/** The fields of `all` that `set` names: a press sends what it changes, not the rest of the key. */
const only = <T extends object>(all: T, set: object | undefined): Partial<T> =>
  Object.fromEntries(Object.entries(all).filter(([k]) => (set as Record<string, unknown> | undefined)?.[k] !== undefined)) as Partial<T>

export interface AtemHooks {
  view(view: SwitcherView): void
  levels?(levels: SwitcherLevels): void
  log?(message: string): void
}

export class AtemController {
  private atem: AtemLike | null = null
  private address = ''
  private status: SwitcherView['status'] = 'off'
  private error: string | null = null
  private viewTimer: ReturnType<typeof setTimeout> | null = null
  private answerTimer: ReturnType<typeof setTimeout> | null = null
  private last: SwitcherView = offView()
  private readonly cameras = new AtemCameras()
  private metering = false
  private levels: SwitcherLevels = { channels: {}, master: [-100, -100] }
  private levelTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly create: () => AtemLike | Promise<AtemLike>,
    private readonly hooks: AtemHooks
  ) {}

  /** The page's view of the switcher now. */
  view(): SwitcherView {
    return this.last
  }

  get connected(): boolean {
    return this.status === 'connected' && this.atem?.state !== undefined
  }

  /** The switcher's picture, for the health of the stream it makes itself. */
  get frameRate(): number {
    return this.atem?.state ? frameRate(this.atem.state) : 30
  }

  private refresh(now = false): void {
    const build = (): void => {
      this.viewTimer = null
      const state = this.atem?.state
      this.last = this.status === 'connected' && state ? atemView(state, this.address, this.cameras.view(state)) : offView(this.address, this.status, this.error)
      this.hooks.view(this.last)
    }
    if (now) {
      if (this.viewTimer) clearTimeout(this.viewTimer)
      build()
    } else this.viewTimer ??= setTimeout(build, VIEW_MS)
  }

  /** Connects to the switcher at this address, leaving any other. The library keeps trying while it does not answer. */
  async connect(address: string): Promise<SwitcherView> {
    const host = address.trim()
    if (!host) throw new Error(tr('Enter the switcher’s IP address.'))
    if (!/^[\w.:-]{1,253}$/.test(host)) throw new Error(tr('That is not an IP address or host name.'))
    await this.disconnect()
    this.address = host
    this.status = 'connecting'
    this.error = null
    const atem = await this.create()
    this.atem = atem
    atem.on('connected', () => {
      if (this.atem !== atem) return
      this.status = 'connected'
      this.error = null
      if (this.answerTimer) clearTimeout(this.answerTimer)
      this.hooks.log?.(`atem: connected to ${host}`)
      if (this.metering) this.askLevels()
      this.refresh(true)
    })
    atem.on('disconnected', () => {
      if (this.atem !== atem || this.status === 'off') return
      // The library goes on trying: the switcher back on the network picks up where it was.
      this.status = 'lost'
      this.error = tr('Lost the connection to the switcher. Reconnecting…')
      this.cameras.clear()
      this.hooks.log?.(`atem: lost ${host}`)
      this.refresh(true)
    })
    atem.on('stateChanged', () => {
      if (this.atem === atem && this.status === 'connected') this.refresh()
    })
    atem.on('receivedCommands', (commands) => {
      if (this.atem === atem && this.cameras.take(commands) && this.status === 'connected') this.refresh()
    })
    atem.on('levelChanged', (l) => {
      if (this.atem === atem && this.metering) this.takeLevels(l)
    })
    atem.on('error', (message) => this.hooks.log?.(`atem: ${message}`))
    this.refresh(true)
    this.answerTimer = setTimeout(() => {
      if (this.atem !== atem || this.status === 'connected') return
      this.error = tr('No switcher answered at {address}. Check the address and the network connection.', { address: host })
      this.refresh(true)
    }, ANSWER_MS)
    await atem.connect(host)
    return this.last
  }

  async disconnect(): Promise<SwitcherView> {
    const atem = this.atem
    this.atem = null
    if (this.answerTimer) clearTimeout(this.answerTimer)
    if (atem) {
      atem.removeAllListeners()
      await atem.disconnect().catch(() => undefined)
      await atem.destroy().catch(() => undefined)
    }
    this.cameras.clear()
    this.status = 'off'
    this.error = null
    this.refresh(true)
    return this.last
  }

  /* --------------------------------------------------------- levels */

  /** The mixer's meters: sent while the page is open, and not otherwise. */
  meter(on: boolean): void {
    if (this.metering === on) return
    this.metering = on
    this.askLevels()
  }

  private askLevels(): void {
    const atem = this.atem
    if (!atem?.state?.fairlight || this.status !== 'connected') return
    void (this.metering ? atem.startFairlightMixerSendLevels() : atem.stopFairlightMixerSendLevels()).catch(() => undefined)
  }

  private takeLevels(l: AtemLevels): void {
    const pair: [number, number] = [l.levels.leftPeak / 100, l.levels.rightPeak / 100]
    if (l.type === 'master') this.levels.master = pair
    else if (l.index !== undefined) this.levels.channels[String(l.index)] = pair
    this.levelTimer ??= setTimeout(() => {
      this.levelTimer = null
      this.hooks.levels?.({ channels: { ...this.levels.channels }, master: this.levels.master })
    }, VIEW_MS)
  }

  /* ------------------------------------------------------- commands */

  private need(): { atem: AtemLike; state: AtemState } {
    const atem = this.atem
    const state = atem?.state
    if (!atem || !state || this.status !== 'connected') throw new Error(tr('No switcher is connected.'))
    return { atem, state }
  }

  private input(state: AtemState, key: StreamSourceKey | null | undefined): number {
    const id = atemInput(key)
    if (id === null || !state.inputs[id]) throw new Error(tr('That is not a source on the switcher.'))
    return id
  }

  private index(n: unknown, count: number, what: keyof typeof HAS): number {
    if (Number.isInteger(n) && (n as number) >= 0 && (n as number) < count) return n as number
    throw new Error(HAS[what](count))
  }

  /** One press on the panel. */
  async command(c: SwitcherCommand): Promise<void> {
    const { atem, state } = this.need()
    const now = atemView(state, this.address)
    const fps = frameRate(state)
    const frames = (ms: unknown, min = RATE_MS.min): number => framesOf(clamp(isNumber(ms) ? ms : min, min, RATE_MS.max), fps)
    const keyOf = (n: unknown): number => this.index(n, now.keys.length, 'upstream key')
    const dskOf = (n: unknown): number => this.index(n, now.dsks.length, 'downstream key')
    switch (c.kind) {
      case 'program':
        return atem.changeProgramInput(this.input(state, c.source), 0)
      case 'preview':
        return atem.changePreviewInput(this.input(state, c.source), 0)
      case 'cut':
        return atem.cut(0)
      case 'auto':
        return atem.autoTransition(0)
      case 'position':
        return atem.setTransitionPosition(parts(isNumber(c.position) ? c.position : 0, 10_000), 0)
      case 'fadeToBlack':
        return atem.fadeToBlack(0)
      case 'fadeRate':
        return atem.setFadeToBlackRate(frames(c.ms), 0)
      case 'style': {
        if (!SWITCHER_STYLES.some((s) => s.id === c.style)) throw new Error(tr('That is not a transition the switcher has.'))
        if (c.pattern) await atem.setWipeTransitionSettings(wipeProps({ pattern: wipeWith(now.transition.wipe, { pattern: c.pattern }).pattern }), 0)
        if (c.move) await this.dve({ move: c.move }, now, atem)
        return atem.setTransitionStyle({ nextStyle: STYLE_ENUM[c.style] }, 0)
      }
      case 'rate': {
        const rate = frames(c.ms)
        switch (now.transition.style) {
          case 'dip':
            return atem.setDipTransitionSettings({ rate }, 0)
          case 'wipe':
            return atem.setWipeTransitionSettings({ rate }, 0)
          case 'dve':
            return atem.setDVETransitionSettings({ rate }, 0)
          case 'sting':
            return atem.setStingerTransitionSettings({ clipDuration: rate }, 0)
          default:
            return atem.setMixTransitionSettings({ rate }, 0)
        }
      }
      case 'previewTransition':
        return atem.previewTransition(c.on === true, 0)
      case 'next': {
        const bit = c.part === 'background' ? Enums.TransitionSelection.Background : ((1 << (keyOf(c.part) + 1)) as Enums.TransitionSelection)
        const next = new Set(state.video.mixEffects[0]?.transitionProperties.nextSelection ?? [Enums.TransitionSelection.Background])
        if (c.on) next.add(bit)
        else next.delete(bit)
        // A transition takes something: the background stays when nothing else would.
        if (next.size === 0) next.add(Enums.TransitionSelection.Background)
        return atem.setTransitionStyle({ nextSelection: [...next] }, 0)
      }
      case 'dip':
        return atem.setDipTransitionSettings({ input: this.input(state, c.source) }, 0)
      case 'wipe': {
        const border = c.set.borderSource
        const whole = wipeWith(now.transition.wipe, { ...c.set, borderSource: undefined })
        return atem.setWipeTransitionSettings(wipeProps({ ...only(whole, c.set), ...(border ? { borderSource: `atem:${this.input(state, border)}` } : {}) }), 0)
      }
      case 'dve':
        return this.dve(c.set, now, atem)
      case 'sting': {
        const was = now.transition.sting
        if (!was) throw new Error(tr('This switcher has no stinger transition.'))
        const set = stingWith(was, c.set)
        return atem.setStingerTransitionSettings(
          {
            ...(c.set.player !== undefined ? { source: set.player + 1 } : {}),
            ...(c.set.durationMs !== undefined ? { clipDuration: framesOf(set.durationMs, fps, 900) } : {}),
            ...(c.set.triggerMs !== undefined || set.triggerMs !== was.triggerMs ? { triggerPoint: framesOf(set.triggerMs, fps, 900) } : {}),
            ...(c.set.mixMs !== undefined ? { mixRate: framesOf(set.mixMs, fps, 900) } : {})
          },
          0
        )
      }
      case 'keyOnAir':
        return atem.setUpstreamKeyerOnAir(c.on === true, 0, keyOf(c.key))
      case 'key':
        return this.key(keyOf(c.key), c.set, now)
      case 'pip': {
        keyOf(0)
        const place = c.position ? PIP_POSITIONS.find((p) => p.id === c.position)?.place : undefined
        if (c.position && !place) throw new Error(tr('That is not a place for the picture.'))
        await this.key(0, { ...(now.keys[0].type === 'dve' ? {} : { type: 'dve' as const }), ...(place ? { dve: place } : {}) }, now)
        if (typeof c.on === 'boolean') await atem.setUpstreamKeyerOnAir(c.on, 0, 0)
        return
      }
      case 'dskOnAir':
        return atem.setDownstreamKeyOnAir(c.on === true, dskOf(c.dsk))
      case 'dskTie':
        return atem.setDownstreamKeyTie(c.on === true, dskOf(c.dsk))
      case 'dskAuto':
        return atem.autoDownstreamKey(dskOf(c.dsk))
      case 'dsk': {
        const i = dskOf(c.dsk)
        const set = dskWith(now.dsks[i], { luma: c.set.luma, rateMs: c.set.rateMs })
        if (c.set.fill) await this.fill(state, c.set.fill, c.set.key, (n) => atem.setDownstreamKeyFillSource(n, i), (n) => atem.setDownstreamKeyCutSource(n, i))
        else if (c.set.key) await atem.setDownstreamKeyCutSource(this.input(state, c.set.key), i)
        if (c.set.luma) {
          await atem.setDownstreamKeyGeneralProperties(
            { preMultiply: set.luma.preMultiplied, clip: parts(set.luma.clip, 1000), gain: parts(set.luma.gain, 1000), invert: set.luma.invert },
            i
          )
        }
        if (c.set.rateMs !== undefined) await atem.setDownstreamKeyRate(frames(set.rateMs), i)
        return
      }
      case 'color': {
        const i = this.index(c.color, now.colors.length, 'color')
        return atem.setColorGeneratorColour(atemColor(hexColor(c.value, now.colors[i].color)), i)
      }
      case 'player':
        return this.player(c, now, atem)
      case 'superBox': {
        const sup = this.superSource(now)
        const i = this.index(c.box, sup.boxes.length, 'box')
        const set = superBoxWith(sup.boxes[i], { ...c.set, source: undefined })
        const moved = c.set.x !== undefined || c.set.y !== undefined || c.set.size !== undefined || c.set.crop !== undefined
        return atem.setSuperSourceBoxSettings(
          {
            ...(c.set.on !== undefined ? { enabled: set.on } : {}),
            ...(c.set.source ? { source: this.input(state, c.set.source) } : {}),
            ...(moved ? superBox(set) : {})
          },
          i,
          0
        )
      }
      case 'super': {
        const sup = this.superSource(now)
        const set = superWith(sup, { ...c.set, background: undefined })
        if (c.set.background) {
          await atem.setSuperSourceProperties({ artFillSource: this.input(state, c.set.background), artOption: Enums.SuperSourceArtOption.Background }, 0)
        }
        if (c.set.border) await this.superBorder(set.border, state, atem)
        if (c.set.layout) for (const [i, b] of set.boxes.entries()) await atem.setSuperSourceBoxSettings({ enabled: b.on, ...(b.on ? superBox(b) : {}) }, i, 0)
        return
      }
      case 'audio':
        return this.audio(c, now, state, atem)
      case 'master':
        if (!isNumber(c.gainDb)) return
        if (state.fairlight) return atem.setFairlightAudioMixerMasterProps({ faderGain: fairlightGain(c.gainDb) })
        if (state.audio) return atem.setClassicAudioMixerMasterProps({ gain: Math.min(6, c.gainDb) })
        throw new Error(tr('This switcher has no audio mixer.'))
      case 'headphones':
        return this.headphones(c, now, state, atem)
      case 'camera': {
        const input = this.input(state, c.source)
        const m = cameraMessage(this.cameras.of(input), c)
        if (!m) throw new Error(tr('This camera has no such control.'))
        return this.camera(input, m, atem)
      }
      case 'cameraReset':
        return this.camera(this.input(state, c.source), cameraReset(), atem)
      case 'out':
        return atem.setAuxSource(this.input(state, c.source), this.index(Number(c.out), now.outs.length, 'output'))
      case 'macro': {
        if (!now.macros.some((m) => m.id === c.id)) throw new Error(tr('The switcher has no such macro.'))
        return atem.macroRun(Number(c.id))
      }
      case 'macroStop':
        return atem.macroStop()
      case 'macroRecord': {
        const i = this.index(Number(c.id), state.info.macroPool?.macroCount ?? 0, 'macro')
        return atem.macroStartRecord(i, (typeof c.name === 'string' && c.name.trim()) || `Macro ${i + 1}`, '')
      }
      case 'macroRecordStop':
        return atem.macroStopRecord()
      case 'streaming':
        if (!state.streaming) throw new Error(tr('This switcher does not stream.'))
        return c.on ? atem.startStreaming() : atem.stopStreaming()
      case 'recording':
        if (!state.recording) throw new Error(tr('This switcher does not record.'))
        return c.on ? atem.startRecording() : atem.stopRecording()
      case 'recordingSettings':
        if (!state.recording) throw new Error(tr('This switcher does not record.'))
        if (typeof c.name === 'string' && c.name.trim()) await atem.setRecordingSettings({ filename: c.name.trim().slice(0, 100) })
        if (typeof c.iso === 'boolean') await atem.setEnableISORecording(c.iso)
        if (c.switchDisk) await atem.switchRecordingDisk()
        return
      case 'multiviewWindow':
        return atem.setMultiViewerWindowSource(this.input(state, c.source), 0, this.index(c.window, now.multiview?.windowCount ?? 0, 'multiview window'))
      default:
        throw new Error(tr('The switcher has no such control.'))
    }
  }

  private async dve(set: Extract<SwitcherCommand, { kind: 'dve' }>['set'], now: SwitcherView, atem: AtemLike): Promise<void> {
    const was = now.transition.dve
    if (!was) throw new Error(tr('This switcher has no DVE transition.'))
    const next = dveWith(was, set)
    return atem.setDVETransitionSettings(
      {
        ...(set.move ? { style: MOVE_ENUM[next.move ?? 'pushLeft'] } : {}),
        ...(set.reverse !== undefined ? { reverse: next.reverse } : {}),
        ...(set.flipFlop !== undefined ? { flipFlop: next.flipFlop } : {})
      },
      0
    )
  }

  /**
   * A key's fill, and the picture that cuts its hole with it: a media
   * player's own key, or the fill itself, until another is chosen.
   */
  private async fill(state: AtemState, fill: StreamSourceKey, key: StreamSourceKey | null | undefined, setFill: (n: number) => Promise<void>, setKey: (n: number) => Promise<void>): Promise<void> {
    const n = this.input(state, fill)
    await setFill(n)
    const media = state.inputs[n]?.internalPortType === Enums.InternalPortType.MediaPlayerFill && state.inputs[n + 1]?.internalPortType === Enums.InternalPortType.MediaPlayerKey
    await setKey(key ? this.input(state, key) : media ? n + 1 : n)
  }

  private async key(i: number, set: KeyPatch, now: SwitcherView): Promise<void> {
    const { atem, state } = this.need()
    const next = keyWith(now.keys[i], { ...set, fill: undefined, key: undefined })
    if (set.type) {
      if (set.type === 'dve' && now.transition.dve === null) throw new Error(tr('This switcher has no DVE.'))
      await atem.setUpstreamKeyerType({ mixEffectKeyType: KEY_TYPE_ENUM[next.type] }, 0, i)
    }
    if (set.fill) await this.fill(state, set.fill, set.key, (n) => atem.setUpstreamKeyerFillSource(n, 0, i), (n) => atem.setUpstreamKeyerCutSource(n, 0, i))
    else if (set.key) await atem.setUpstreamKeyerCutSource(this.input(state, set.key), 0, i)
    if (set.luma) {
      await atem.setUpstreamKeyerLumaSettings(
        { preMultiplied: next.luma.preMultiplied, clip: parts(next.luma.clip, 1000), gain: parts(next.luma.gain, 1000), invert: next.luma.invert },
        0,
        i
      )
    }
    if (set.chroma) {
      const { chroma } = next
      if (state.video.mixEffects[0]?.upstreamKeyers[i]?.advancedChromaSettings || state.info.capabilities?.advancedChromaKeyers) {
        if (set.chroma.color) await atem.setUpstreamKeyerAdvancedChromaSample(chromaSample(chroma.color), 0, i)
        await atem.setUpstreamKeyerAdvancedChromaProperties(
          {
            foregroundLevel: parts(chroma.foreground, 1000),
            backgroundLevel: parts(chroma.background, 1000),
            keyEdge: parts(chroma.edge, 1000),
            spillSuppression: parts(chroma.spill, 1000),
            flareSuppression: parts(chroma.flare, 1000)
          },
          0,
          i
        )
      } else {
        await atem.setUpstreamKeyerChromaSettings(
          { hue: atemColor(chroma.color).hue, gain: parts(chroma.foreground, 1000), ySuppress: parts(chroma.background, 1000), lift: parts(chroma.edge, 1000), narrow: chroma.spill >= 0.5 },
          0,
          i
        )
      }
    }
    if (set.pattern) await atem.setUpstreamKeyerPatternSettings(patternProps(only(next.pattern, set.pattern)), 0, i)
    if (set.dve) {
      const { border, ...place } = next.dve
      const moved = Object.keys(set.dve).some((k) => k !== 'border')
      const color = atemColor(border.color)
      await atem.setUpstreamKeyerDVESettings(
        {
          ...(moved ? dveBox(place) : {}),
          ...(set.dve.border
            ? { borderEnabled: border.on, borderOuterWidth: borderWidth(border.width), borderInnerWidth: 0, borderOpacity: 100, borderHue: color.hue, borderSaturation: color.saturation, borderLuma: color.luma }
            : {})
        },
        0,
        i
      )
    }
  }

  private superSource(now: SwitcherView): NonNullable<SwitcherView['super']> {
    if (!now.super) throw new Error(tr('This switcher has no super source.'))
    return now.super
  }

  private superBorder(border: BoxBorder, state: AtemState, atem: AtemLike): Promise<void> {
    const color = atemColor(border.color)
    const line = { borderEnabled: border.on, borderHue: color.hue, borderSaturation: color.saturation, borderLuma: color.luma }
    const width = borderWidth(border.width)
    // The newer models give each box its own; the page sets them alike.
    return state.video.superSources[0]?.border
      ? atem.setSuperSourceBorder({ ...line, borderOuterWidth: width, borderInnerWidth: 0 }, 0)
      : atem.setSuperSourceBoxBorder({ ...line, borderWidthOutHorizontal: width, borderWidthOutVertical: width }, null, 0)
  }

  private async player(c: Extract<SwitcherCommand, { kind: 'player' }>, now: SwitcherView, atem: AtemLike): Promise<void> {
    const i = this.index(c.player, now.players.length, 'media player')
    if (typeof c.media === 'string') {
      const slot = now.pool?.some((p) => p.id === c.media) ? poolSlot(c.media) : null
      if (!slot) throw new Error(tr('That is not in the switcher’s media pool.'))
      await atem.setMediaPlayerSource(
        slot.clip ? { sourceType: Enums.MediaSourceType.Clip, clipIndex: slot.index } : { sourceType: Enums.MediaSourceType.Still, stillIndex: slot.index },
        i
      )
    }
    if (typeof c.loop === 'boolean') await atem.setMediaPlayerSettings({ loop: c.loop }, i)
    if (c.begin === true) await atem.setMediaPlayerSettings({ atBeginning: true }, i)
    if (typeof c.playing === 'boolean') await atem.setMediaPlayerSettings({ playing: c.playing }, i)
  }

  private async audio(c: Extract<SwitcherCommand, { kind: 'audio' }>, now: SwitcherView, state: AtemState, atem: AtemLike): Promise<void> {
    const channel = now.audio?.channels.find((x) => x.id === c.channel)
    if (!now.audio) throw new Error(tr('This switcher has no audio mixer.'))
    if (!channel) throw new Error(tr('That is not a sound on the switcher.'))
    const set = channelWith({ mix: channel.mix, gainDb: channel.gainDb, delayMs: channel.delayMs ?? 0 }, c)
    const input = Number(channel.id)
    if (state.fairlight) {
      const [source, s] = fairlightSource(state, input) ?? []
      if (source === undefined) throw new Error(tr('That is not a sound on the switcher.'))
      const most = s?.properties?.maxFramesDelay ?? 0
      return atem.setFairlightAudioMixerSourceProps(input, source, {
        ...(c.mix !== undefined ? { mixOption: FAIRLIGHT_MIX[set.mix] } : {}),
        ...(c.gainDb !== undefined ? { faderGain: fairlightGain(set.gainDb) } : {}),
        ...(c.delayMs !== undefined && most > 0 ? { framesDelay: clamp(Math.round((set.delayMs / 1000) * frameRate(state)), 0, most) } : {})
      })
    }
    return atem.setClassicAudioMixerInputProps(input, {
      ...(c.mix !== undefined ? { mixOption: CLASSIC_MIX[set.mix] } : {}),
      ...(c.gainDb !== undefined ? { gain: Math.min(6, set.gainDb) } : {})
    })
  }

  private async headphones(c: Extract<SwitcherCommand, { kind: 'headphones' }>, now: SwitcherView, state: AtemState, atem: AtemLike): Promise<void> {
    if (!now.audio?.headphones) throw new Error(tr('This switcher has no headphones to set.'))
    const gain = isNumber(c.gainDb) ? c.gainDb : undefined
    const on = typeof c.on === 'boolean' ? c.on : undefined
    if (state.fairlight) {
      return atem.setFairlightAudioMixerMonitorProps({ ...(on !== undefined ? { inputMasterMuted: !on } : {}), ...(gain !== undefined ? { gain: fairlightGain(gain) } : {}) })
    }
    if (state.audio?.monitor) {
      return atem.setClassicAudioMixerMonitorProps({ ...(on !== undefined ? { enabled: on, mute: !on } : {}), ...(gain !== undefined ? { gain: Math.min(6, gain) } : {}) })
    }
    const level = gain ?? (on === undefined ? undefined : on ? 0 : -60)
    if (level !== undefined) return atem.setClassicAudioMixerHeadphonesProps({ gain: Math.min(6, level) })
  }

  private async camera(input: number, m: CameraMessage, atem: AtemLike): Promise<void> {
    await atem.sendCommand(
      new CameraControlCommand(input, m.category, m.parameter, { type: m.type, boolData: [], numberData: m.numbers, bigintData: [], stringData: '', relative: false })
    )
    this.cameras.put(input, m)
    this.refresh()
  }

  /**
   * Puts a picture in the media pool, in the first empty place or over one of
   * the same name, and in a player when one is named. `rgba` is the whole
   * picture at the switcher's own size.
   */
  async upload(name: string, rgba: Buffer, player?: number): Promise<void> {
    const { atem, state } = this.need()
    const pool = state.media.stillPool
    const count = state.info.mediaPool?.stillCount ?? pool.length
    const same = pool.findIndex((s) => s?.isUsed && s.fileName === name)
    const slot = same >= 0 ? same : Array.from({ length: count }, (_, i) => i).find((i) => !pool[i]?.isUsed)
    if (slot === undefined) throw new Error(tr('The switcher’s media pool is full.'))
    await atem.uploadStill(slot, rgba, name, '')
    if (player !== undefined) await atem.setMediaPlayerSource({ sourceType: Enums.MediaSourceType.Still, stillIndex: slot }, player)
  }

  /** The size of the switcher's picture. */
  get picture(): { width: number; height: number } {
    const { state } = this.need()
    const mode = Enums.VideoMode[state.settings.videoMode] ?? ''
    return /4KHD/.test(mode) ? { width: 3840, height: 2160 } : /720/.test(mode) ? { width: 1280, height: 720 } : /525/.test(mode) ? { width: 720, height: 480 } : /625/.test(mode) ? { width: 720, height: 576 } : { width: 1920, height: 1080 }
  }

  /** Points the switcher's own streaming at a service and key (Mini Pro and up). */
  async setStreamingService(url: string, key: string, name: string): Promise<void> {
    const { atem, state } = this.need()
    if (!state.streaming) throw new Error(tr('This switcher does not stream. Send the stream from this computer instead.'))
    await atem.setStreamingService({ serviceName: name, url, key })
  }

  async dispose(): Promise<void> {
    if (this.viewTimer) clearTimeout(this.viewTimer)
    if (this.levelTimer) clearTimeout(this.levelTimer)
    await this.disconnect()
  }
}
