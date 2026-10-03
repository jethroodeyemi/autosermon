/**
 * Control of an ATEM switcher over the network.
 *
 * Every ATEM since firmware 7.2 speaks the same protocol on UDP port 9910,
 * and reports what it is: its model, its inputs, how many keyers and
 * downstream keyers it has, whether it streams or records. The controller
 * keeps no list of models; the panel is built from what the switcher says.
 *
 * The library is reached through `AtemLike`, the part of it this uses, so the
 * tests can stand a pretend switcher in its place (atem-fake.ts) — there is
 * no ATEM emulator worth the name.
 */
import type { AtemState } from 'atem-connection'
import * as Enums from 'atem-connection/dist/enums'
import type { AtemCommand, AtemView } from '../../../shared/types'
import { atemView, offView } from './atem-view'

/** The part of atem-connection's Atem the controller uses. */
export interface AtemLike {
  readonly state: AtemState | undefined
  on(event: 'connected' | 'disconnected', listener: () => void): unknown
  on(event: 'stateChanged', listener: (state: AtemState, paths: string[]) => void): unknown
  on(event: 'error' | 'info' | 'debug', listener: (message: string) => void): unknown
  removeAllListeners(): unknown
  connect(address: string, port?: number): Promise<void>
  disconnect(): Promise<void>
  destroy(): Promise<void>
  changeProgramInput(input: number, me?: number): Promise<void>
  changePreviewInput(input: number, me?: number): Promise<void>
  cut(me?: number): Promise<void>
  autoTransition(me?: number): Promise<void>
  fadeToBlack(me?: number): Promise<void>
  setTransitionStyle(props: { nextStyle?: Enums.TransitionStyle; nextSelection?: Enums.TransitionSelection[] }, me?: number): Promise<void>
  setMixTransitionSettings(props: { rate: number }, me?: number): Promise<void>
  setDipTransitionSettings(props: { rate?: number }, me?: number): Promise<void>
  setWipeTransitionSettings(props: { rate?: number }, me?: number): Promise<void>
  setDVETransitionSettings(props: { rate?: number }, me?: number): Promise<void>
  setStingerTransitionSettings(props: { mixRate?: number }, me?: number): Promise<void>
  setTransitionPosition(position: number, me?: number): Promise<void>
  previewTransition(on: boolean, me?: number): Promise<void>
  setUpstreamKeyerOnAir(onAir: boolean, me?: number, keyer?: number): Promise<void>
  setDownstreamKeyOnAir(onAir: boolean, key?: number): Promise<void>
  setDownstreamKeyTie(tie: boolean, key?: number): Promise<void>
  autoDownstreamKey(key?: number, isTowardsOnAir?: boolean): Promise<void>
  macroRun(index?: number): Promise<void>
  macroStop(): Promise<void>
  startStreaming(): Promise<void>
  stopStreaming(): Promise<void>
  setStreamingService(props: { serviceName?: string; url?: string; key?: string }): Promise<void>
  startRecording(): Promise<void>
  stopRecording(): Promise<void>
  setFairlightAudioMixerSourceProps(index: number, source: string, props: { mixOption?: Enums.FairlightAudioMixOption; faderGain?: number }): Promise<void>
  setClassicAudioMixerInputProps(index: number, props: { mixOption?: Enums.AudioMixOption; gain?: number }): Promise<void>
  setMultiViewerWindowSource(source: number, mv?: number, window?: number): Promise<void>
}

/** How long a switcher has to answer before the operator is told nothing did. */
export const ANSWER_MS = 5000
/** The page is sent the switcher's state this often at most: a transition changes it every frame. */
const VIEW_MS = 66

const STYLE_ENUM: Record<NonNullable<AtemView['me']>['style'], Enums.TransitionStyle> = {
  mix: Enums.TransitionStyle.MIX,
  dip: Enums.TransitionStyle.DIP,
  wipe: Enums.TransitionStyle.WIPE,
  dve: Enums.TransitionStyle.DVE,
  sting: Enums.TransitionStyle.STING
}

const FAIRLIGHT_MIX = {
  on: Enums.FairlightAudioMixOption.On,
  off: Enums.FairlightAudioMixOption.Off,
  afv: Enums.FairlightAudioMixOption.AudioFollowVideo
} as const
const CLASSIC_MIX = { on: Enums.AudioMixOption.On, off: Enums.AudioMixOption.Off, afv: Enums.AudioMixOption.AudioFollowVideo } as const

const int = (v: unknown, what: string): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new Error(`${what} must be a whole number.`)
  return v
}

export class AtemController {
  private atem: AtemLike | null = null
  private address = ''
  private status: AtemView['status'] = 'off'
  private error: string | null = null
  private viewTimer: ReturnType<typeof setTimeout> | null = null
  private answerTimer: ReturnType<typeof setTimeout> | null = null
  private last: AtemView = offView()

  constructor(
    private readonly create: () => AtemLike | Promise<AtemLike>,
    private readonly onView: (view: AtemView) => void,
    private readonly log: (message: string) => void = () => undefined
  ) {}

  /** The page's view of the switcher now. */
  view(): AtemView {
    return this.last
  }

  get connected(): boolean {
    return this.status === 'connected' && this.atem?.state !== undefined
  }

  private refresh(now = false): void {
    const build = (): void => {
      this.viewTimer = null
      const state = this.atem?.state
      this.last =
        this.status === 'connected' && state
          ? atemView(state, this.address)
          : { ...offView(this.address, this.status, this.error) }
      this.onView(this.last)
    }
    if (now) {
      if (this.viewTimer) clearTimeout(this.viewTimer)
      build()
    } else this.viewTimer ??= setTimeout(build, VIEW_MS)
  }

  /** Connects to the switcher at this address, leaving any other. The library keeps trying while it does not answer. */
  async connect(address: string): Promise<AtemView> {
    const host = address.trim()
    if (!host) throw new Error('Enter the switcher’s IP address.')
    if (!/^[\w.:-]{1,253}$/.test(host)) throw new Error('That is not an IP address or host name.')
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
      this.log(`atem: connected to ${host}`)
      this.refresh(true)
    })
    atem.on('disconnected', () => {
      if (this.atem !== atem || this.status === 'off') return
      // The library goes on trying: the switcher back on the network picks up where it was.
      this.status = 'lost'
      this.error = 'The switcher stopped answering. Trying again…'
      this.log(`atem: lost ${host}`)
      this.refresh(true)
    })
    atem.on('stateChanged', () => {
      if (this.atem === atem && this.status === 'connected') this.refresh()
    })
    atem.on('error', (message) => this.log(`atem: ${message}`))
    this.refresh(true)
    this.answerTimer = setTimeout(() => {
      if (this.atem !== atem || this.status === 'connected') return
      this.error = `No switcher answered at ${host}. Check the address, and that this computer is on the switcher’s network.`
      this.refresh(true)
    }, ANSWER_MS)
    await atem.connect(host)
    return this.last
  }

  async disconnect(): Promise<AtemView> {
    const atem = this.atem
    this.atem = null
    if (this.answerTimer) clearTimeout(this.answerTimer)
    if (atem) {
      atem.removeAllListeners()
      await atem.disconnect().catch(() => undefined)
      await atem.destroy().catch(() => undefined)
    }
    this.status = 'off'
    this.error = null
    this.refresh(true)
    return this.last
  }

  private need(): { atem: AtemLike; state: AtemState } {
    const atem = this.atem
    const state = atem?.state
    if (!atem || !state || this.status !== 'connected') throw new Error('No switcher is connected.')
    return { atem, state }
  }

  private input(state: AtemState, input: number): number {
    const id = int(input, 'The input')
    if (!state.inputs[id]) throw new Error(`The switcher has no input ${id}.`)
    return id
  }

  /** One press on the panel. */
  async command(cmd: AtemCommand): Promise<void> {
    const { atem, state } = this.need()
    const me = state.video.mixEffects[0]
    switch (cmd.kind) {
      case 'program':
        return atem.changeProgramInput(this.input(state, cmd.input), 0)
      case 'preview':
        return atem.changePreviewInput(this.input(state, cmd.input), 0)
      case 'cut':
        return atem.cut(0)
      case 'auto':
        return atem.autoTransition(0)
      case 'fadeToBlack':
        return atem.fadeToBlack(0)
      case 'style': {
        const style = STYLE_ENUM[cmd.style]
        if (style === undefined) throw new Error('That is not a transition the switcher has.')
        return atem.setTransitionStyle({ nextStyle: style }, 0)
      }
      case 'rate': {
        const frames = Math.max(1, Math.min(250, int(cmd.frames, 'The rate')))
        const style = me?.transitionProperties.nextStyle ?? Enums.TransitionStyle.MIX
        if (style === Enums.TransitionStyle.DIP) return atem.setDipTransitionSettings({ rate: frames }, 0)
        if (style === Enums.TransitionStyle.WIPE) return atem.setWipeTransitionSettings({ rate: frames }, 0)
        if (style === Enums.TransitionStyle.DVE) return atem.setDVETransitionSettings({ rate: frames }, 0)
        if (style === Enums.TransitionStyle.STING) return atem.setStingerTransitionSettings({ mixRate: frames }, 0)
        return atem.setMixTransitionSettings({ rate: frames }, 0)
      }
      case 'position': {
        const p = typeof cmd.position === 'number' && Number.isFinite(cmd.position) ? Math.min(1, Math.max(0, cmd.position)) : 0
        return atem.setTransitionPosition(Math.round(p * 10000), 0)
      }
      case 'previewTransition':
        return atem.previewTransition(cmd.on === true, 0)
      case 'next': {
        const keyCount = state.info.mixEffects[0]?.keyCount ?? 0
        const bit =
          cmd.part === 'background'
            ? Enums.TransitionSelection.Background
            : (() => {
                const k = int(cmd.part, 'The key')
                if (k >= keyCount) throw new Error(`The switcher has ${keyCount} upstream key${keyCount === 1 ? '' : 's'}.`)
                return (1 << (k + 1)) as Enums.TransitionSelection
              })()
        const now = new Set(me?.transitionProperties.nextSelection ?? [Enums.TransitionSelection.Background])
        if (cmd.on) now.add(bit)
        else now.delete(bit)
        // A transition must take something: the background stays when nothing else would.
        if (now.size === 0) now.add(Enums.TransitionSelection.Background)
        return atem.setTransitionStyle({ nextSelection: [...now] }, 0)
      }
      case 'keyOnAir': {
        const keyCount = state.info.mixEffects[0]?.keyCount ?? 0
        const k = int(cmd.key, 'The key')
        if (k >= keyCount) throw new Error(`The switcher has ${keyCount} upstream key${keyCount === 1 ? '' : 's'}.`)
        return atem.setUpstreamKeyerOnAir(cmd.on === true, 0, k)
      }
      case 'dskOnAir':
      case 'dskTie':
      case 'dskAuto': {
        const k = int(cmd.dsk, 'The downstream key')
        const count = state.video.downstreamKeyers.length
        if (k >= count) throw new Error(count ? `The switcher has ${count} downstream keys.` : 'The switcher has no downstream keys.')
        if (cmd.kind === 'dskOnAir') return atem.setDownstreamKeyOnAir(cmd.on === true, k)
        if (cmd.kind === 'dskTie') return atem.setDownstreamKeyTie(cmd.on === true, k)
        return atem.autoDownstreamKey(k)
      }
      case 'macro': {
        const i = int(cmd.index, 'The macro')
        if (!state.macro.macroProperties[i]?.isUsed) throw new Error(`The switcher has no macro ${i + 1}.`)
        return atem.macroRun(i)
      }
      case 'macroStop':
        return atem.macroStop()
      case 'streaming':
        if (!state.streaming) throw new Error('This switcher does not stream.')
        return cmd.on ? atem.startStreaming() : atem.stopStreaming()
      case 'recording':
        if (!state.recording) throw new Error('This switcher does not record.')
        return cmd.on ? atem.startRecording() : atem.stopRecording()
      case 'audio': {
        const input = int(cmd.input, 'The audio input')
        const gain = typeof cmd.gainDb === 'number' && Number.isFinite(cmd.gainDb) ? Math.max(-60, Math.min(10, cmd.gainDb)) : undefined
        if (state.fairlight) {
          const sources = state.fairlight.inputs[input]?.sources
          const source = sources && Object.entries(sources).find(([, s]) => s?.properties)?.[0]
          if (source === undefined) throw new Error(`The switcher has no audio input ${input}.`)
          return atem.setFairlightAudioMixerSourceProps(input, source, {
            ...(cmd.mix ? { mixOption: FAIRLIGHT_MIX[cmd.mix] } : {}),
            ...(gain !== undefined ? { faderGain: Math.round(gain * 100) } : {})
          })
        }
        if (state.audio) {
          if (!state.audio.channels[input]) throw new Error(`The switcher has no audio input ${input}.`)
          return atem.setClassicAudioMixerInputProps(input, {
            ...(cmd.mix ? { mixOption: CLASSIC_MIX[cmd.mix] } : {}),
            ...(gain !== undefined ? { gain } : {})
          })
        }
        throw new Error('This switcher has no audio mixer.')
      }
      case 'multiviewWindow': {
        const count = state.info.multiviewer?.windowCount ?? 0
        const w = int(cmd.window, 'The window')
        if (w >= count) throw new Error('The multiview has no such window.')
        return atem.setMultiViewerWindowSource(this.input(state, cmd.source), 0, w)
      }
      default:
        throw new Error('The switcher has no such control.')
    }
  }

  /** Points the switcher's own streaming at a service and key (Mini Pro and up). */
  async setStreamingService(url: string, key: string, name: string): Promise<void> {
    const { atem, state } = this.need()
    if (!state.streaming) throw new Error('This switcher does not stream. Send the stream from this computer instead.')
    await atem.setStreamingService({ serviceName: name, url, key })
  }

  async dispose(): Promise<void> {
    if (this.viewTimer) clearTimeout(this.viewTimer)
    await this.disconnect()
  }
}
