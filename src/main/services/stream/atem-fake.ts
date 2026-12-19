/**
 * A pretend ATEM Mini Extreme, for the tests.
 *
 * Blackmagic publishes no emulator, and the one hobby emulator there is
 * speaks only to Windows and knows only the plain Mini. This stands in at the
 * library's own boundary (AtemLike): the controller and the page cannot tell
 * it from a switcher. It keeps the state the real one reports — eight HDMI
 * inputs, four upstream and two downstream keyers, a sixteen-window
 * multiview, a Fairlight mixer, streaming, recording, macros — and plays a
 * transition out frame by frame, as the real one does.
 *
 * Used only when AUTOSERMON_FAKE_ATEM=1. An address of "nobody" never
 * answers, for the tests of a switcher that is not there.
 */
import { EventEmitter } from 'node:events'
import type { AtemState } from 'atem-connection'
import * as Enums from 'atem-connection/dist/enums'
import type { AtemLike } from './atem'

const FRAME_MS = 1000 / 30

type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> }

const input = (inputId: number, shortName: string, longName: string, internal: Enums.InternalPortType, meAvailable = true): unknown => ({
  inputId,
  shortName,
  longName,
  areNamesDefault: true,
  externalPorts: internal === Enums.InternalPortType.External ? [Enums.ExternalPortType.HDMI] : null,
  externalPortType: internal === Enums.InternalPortType.External ? Enums.ExternalPortType.HDMI : Enums.ExternalPortType.Internal,
  internalPortType: internal,
  sourceAvailability: Enums.SourceAvailability.All,
  meAvailability: meAvailable ? Enums.MeAvailability.Me1 : Enums.MeAvailability.None
})

const fairlightInput = (gain = 0): unknown => ({
  properties: {
    inputType: Enums.FairlightInputType.EmbeddedWithVideo,
    externalPortType: Enums.ExternalPortType.HDMI,
    supportedConfigurations: [],
    activeConfiguration: 0,
    supportedInputLevels: [],
    activeInputLevel: 0
  },
  sources: {
    '-65280': {
      properties: {
        sourceType: Enums.FairlightAudioSourceType.Stereo,
        maxFramesDelay: 8,
        framesDelay: 0,
        hasStereoSimulation: false,
        stereoSimulation: 0,
        gain: 0,
        balance: 0,
        faderGain: gain,
        supportedMixOptions: [Enums.FairlightAudioMixOption.Off, Enums.FairlightAudioMixOption.On, Enums.FairlightAudioMixOption.AudioFollowVideo],
        mixOption: Enums.FairlightAudioMixOption.AudioFollowVideo
      }
    }
  }
})

/** The state an ATEM Mini Extreme reports on connecting, as it ships. */
export const miniExtremeState = (): AtemState => {
  const inputs: Record<number, unknown> = { 0: input(0, 'BLK', 'Black', Enums.InternalPortType.Black) }
  for (let i = 1; i <= 8; i++) inputs[i] = input(i, `Cam${i}`, `Camera ${i}`, Enums.InternalPortType.External)
  inputs[1000] = input(1000, 'Bars', 'Color Bars', Enums.InternalPortType.ColorBars)
  inputs[2001] = input(2001, 'Col1', 'Color 1', Enums.InternalPortType.ColorGenerator)
  inputs[2002] = input(2002, 'Col2', 'Color 2', Enums.InternalPortType.ColorGenerator)
  inputs[3010] = input(3010, 'MP1', 'Media Player 1', Enums.InternalPortType.MediaPlayerFill)
  inputs[3011] = input(3011, 'MP1K', 'Media Player 1 Key', Enums.InternalPortType.MediaPlayerKey, false)
  inputs[3020] = input(3020, 'MP2', 'Media Player 2', Enums.InternalPortType.MediaPlayerFill)
  inputs[3021] = input(3021, 'MP2K', 'Media Player 2 Key', Enums.InternalPortType.MediaPlayerKey, false)
  inputs[6000] = input(6000, 'SSrc', 'Super Source', Enums.InternalPortType.SuperSource)
  inputs[10010] = input(10010, 'Pgm', 'Program', Enums.InternalPortType.MEOutput, false)
  inputs[10011] = input(10011, 'Pvw', 'Preview', Enums.InternalPortType.MEOutput, false)

  const keyer = (index: number): unknown => ({
    upstreamKeyerId: index,
    mixEffectKeyType: Enums.MixEffectKeyType.Luma,
    canFlyKey: true,
    flyEnabled: false,
    fillSource: 3010,
    cutSource: 3011,
    flyKeyframes: [undefined, undefined],
    maskSettings: { maskEnabled: false, maskTop: 0, maskBottom: 0, maskLeft: 0, maskRight: 0 },
    onAir: false
  })

  /*
   * Quadrant by quadrant, four windows each (atem-multiview.ts): the top left
   * split for preview and the media players, program big at the top right,
   * the eight cameras across the bottom. Thirteen windows showing.
   */
  const sources = [10011, 3010, 3020, 6000, 10010, 1000, 2001, 0, 1, 2, 3, 4, 5, 6, 7, 8]
  const state = {
    info: {
      apiVersion: Enums.ProtocolVersion.V8_1_1,
      model: Enums.Model.MiniExtreme,
      productIdentifier: 'ATEM Mini Extreme',
      superSources: [{ boxCount: 4 }],
      mixEffects: [{ keyCount: 4 }],
      power: [true],
      fairlightMixer: { inputs: 10, monitors: 1 },
      macroPool: { macroCount: 100 },
      mediaPool: { stillCount: 20, clipCount: 0 },
      multiviewer: { count: 1, windowCount: 16 }
    },
    video: {
      mixEffects: [
        {
          index: 0,
          programInput: 1,
          previewInput: 2,
          transitionPreview: false,
          fadeToBlack: { isFullyBlack: false, inTransition: false, remainingFrames: 0, rate: 25 },
          transitionPosition: { inTransition: false, remainingFrames: 0, handlePosition: 0 },
          transitionProperties: {
            style: Enums.TransitionStyle.MIX,
            selection: [Enums.TransitionSelection.Background],
            nextStyle: Enums.TransitionStyle.MIX,
            nextSelection: [Enums.TransitionSelection.Background]
          },
          transitionSettings: {
            mix: { rate: 25 },
            dip: { rate: 25, input: 2001 },
            wipe: { rate: 25, pattern: 0, borderWidth: 0, borderInput: 2001, symmetry: 5000, borderSoftness: 0, xPosition: 5000, yPosition: 5000, reverseDirection: false, flipFlop: false },
            DVE: { rate: 25, logoRate: 25, style: 0, fillSource: 3010, keySource: 3011, enableKey: false, preMultiplied: false, clip: 0, gain: 0, invertKey: false, reverse: false, flipFlop: false },
            stinger: { source: 1, preMultipliedKey: false, clip: 0, gain: 0, invert: false, preroll: 0, clipDuration: 50, triggerPoint: 25, mixRate: 25 }
          },
          upstreamKeyers: [keyer(0), keyer(1), keyer(2), keyer(3)]
        }
      ],
      downstreamKeyers: [0, 1].map(() => ({
        inTransition: false,
        remainingFrames: 0,
        isAuto: false,
        onAir: false,
        isTowardsOnAir: false,
        sources: { fillSource: 3010, cutSource: 3011 },
        properties: { tie: false, rate: 25, preMultiply: false, clip: 0, gain: 0, invert: false, mask: { enabled: false, top: 0, bottom: 0, left: 0, right: 0 } }
      })),
      auxilliaries: [10010],
      superSources: []
    },
    fairlight: {
      inputs: { 1: fairlightInput(), 2: fairlightInput(), 3: fairlightInput(), 4: fairlightInput(), 5: fairlightInput(), 6: fairlightInput(), 7: fairlightInput(), 8: fairlightInput(), 1301: fairlightInput(-1000), 1302: fairlightInput(-1000) },
      master: { properties: { faderGain: 0, followFadeToBlack: false } }
    },
    media: { stillPool: [], clipPool: [], players: [] },
    inputs,
    macro: {
      macroPlayer: { isRunning: false, isWaiting: false, loop: false, macroIndex: 0 },
      macroRecorder: { isRecording: false, macroIndex: 0 },
      macroProperties: [
        { isUsed: true, hasUnsupportedOps: false, name: 'Wide shot', description: '' },
        { isUsed: true, hasUnsupportedOps: false, name: 'Picture in picture', description: '' }
      ]
    },
    settings: {
      multiViewers: [
        {
          index: 0,
          properties: {
            layout: Enums.MultiViewerLayout.TopLeftSmall | Enums.MultiViewerLayout.BottomLeftSmall | Enums.MultiViewerLayout.BottomRightSmall,
            programPreviewSwapped: false
          },
          windows: sources.map((source, windowIndex) => ({ source, windowIndex, supportsVuMeter: true, supportsSafeArea: windowIndex < 2 }))
        }
      ],
      videoMode: Enums.VideoMode.N1080p30
    },
    streaming: {
      status: { state: Enums.StreamingStatus.Idle, error: Enums.StreamingError.None },
      stats: { cacheUsed: 0, encodingBitrate: 0 },
      service: { serviceName: 'YouTube', url: 'rtmp://a.rtmp.youtube.com/live2', key: '', bitrates: [4_500_000, 7_000_000] },
      duration: { hours: 0, minutes: 0, seconds: 0, frames: 0, isDropFrame: false }
    },
    recording: {
      status: { state: Enums.RecordingStatus.Idle, error: Enums.RecordingError.None, recordingTimeAvailable: 36_000 },
      properties: { filename: 'AutoSermon', workingSet1DiskId: 1, workingSet2DiskId: 0, recordInAllCameras: false },
      duration: { hours: 0, minutes: 0, seconds: 0, frames: 0, isDropFrame: false },
      disks: { 1: { diskId: 1, volumeName: 'SSD', recordingTimeAvailable: 36_000, status: 0 } }
    }
  }
  return state as unknown as AtemState
}

const seconds = (t: { hours: number; minutes: number; seconds: number }): number => t.hours * 3600 + t.minutes * 60 + t.seconds
const timecode = (s: number): { hours: number; minutes: number; seconds: number; frames: number; isDropFrame: boolean } => ({
  hours: Math.floor(s / 3600),
  minutes: Math.floor((s % 3600) / 60),
  seconds: s % 60,
  frames: 0,
  isDropFrame: false
})

export class FakeAtem extends EventEmitter implements AtemLike {
  state: AtemState | undefined
  /** Every command it was sent, in order, for the tests. */
  readonly sent: string[] = []
  private timers = new Set<ReturnType<typeof setInterval>>()

  private get s(): Mutable<AtemState> {
    if (!this.state) throw new Error('not connected')
    return this.state as Mutable<AtemState>
  }

  private get me(): Mutable<AtemState>['video']['mixEffects'][number] & object {
    const me = this.s.video.mixEffects[0]
    if (!me) throw new Error('no M/E')
    return me
  }

  private changed(...paths: string[]): void {
    if (this.state) this.emit('stateChanged', this.state, paths)
  }

  private note(what: string): Promise<void> {
    this.sent.push(what)
    return Promise.resolve()
  }

  /** Runs `step` once a frame for `frames` frames, then `done`. */
  private play(frames: number, step: (left: number) => void, done: () => void): void {
    let left = Math.max(1, frames)
    const t = setInterval(() => {
      left -= 1
      if (left > 0) step(left)
      else {
        clearInterval(t)
        this.timers.delete(t)
        done()
      }
    }, FRAME_MS)
    this.timers.add(t)
  }

  async connect(address: string): Promise<void> {
    this.sent.push(`connect ${address}`)
    if (address === 'nobody') return
    setTimeout(() => {
      this.state = miniExtremeState()
      // A chroma key of this input on air, as a church keying AutoSermon's graphics has it.
      const keyed = Number(process.env.AUTOSERMON_FAKE_ATEM_KEY)
      const k = this.me.upstreamKeyers[0] as { fillSource: number; mixEffectKeyType: number; onAir: boolean } | undefined
      if (k && Number.isInteger(keyed) && keyed > 0) {
        k.fillSource = keyed
        k.mixEffectKeyType = Enums.MixEffectKeyType.Chroma
        k.onAir = true
      }
      this.emit('connected')
      this.changed('info')
    }, 40)
  }

  async disconnect(): Promise<void> {
    for (const t of this.timers) clearInterval(t)
    this.timers.clear()
    if (this.state) this.emit('disconnected')
    this.state = undefined
  }

  async destroy(): Promise<void> {
    await this.disconnect()
  }

  /** For the tests: the switcher drops off the network, and comes back. */
  drop(): void {
    this.emit('disconnected')
  }
  rejoin(): void {
    this.emit('connected')
    this.changed('info')
  }

  private rateOf(): number {
    const me = this.me
    const ts = me.transitionSettings
    switch (me.transitionProperties.nextStyle) {
      case Enums.TransitionStyle.DIP:
        return ts.dip?.rate ?? 25
      case Enums.TransitionStyle.WIPE:
        return ts.wipe?.rate ?? 25
      case Enums.TransitionStyle.DVE:
        return ts.DVE?.rate ?? 25
      case Enums.TransitionStyle.STING:
        return ts.stinger?.mixRate ?? 25
      default:
        return ts.mix?.rate ?? 25
    }
  }

  /** The transition's end: what it takes changes over, and the bar is home. */
  private finishTransition(): void {
    const me = this.me
    const sel = me.transitionProperties.nextSelection
    if (sel.includes(Enums.TransitionSelection.Background)) [me.programInput, me.previewInput] = [me.previewInput, me.programInput]
    me.upstreamKeyers.forEach((k, i) => {
      if (k && sel.includes((1 << (i + 1)) as Enums.TransitionSelection)) k.onAir = !k.onAir
    })
    me.transitionPosition = { inTransition: false, remainingFrames: 0, handlePosition: 0 }
    me.transitionProperties.style = me.transitionProperties.nextStyle
    me.transitionProperties.selection = [...sel]
    // Tied keys go with the transition.
    for (const dsk of this.s.video.downstreamKeyers) {
      if (dsk?.properties?.tie) {
        dsk.onAir = !dsk.onAir
        dsk.properties.tie = false
      }
    }
    this.changed('video.mixEffects.0', 'video.downstreamKeyers')
  }

  async changeProgramInput(input: number): Promise<void> {
    this.me.programInput = input
    this.changed('video.mixEffects.0.programInput')
    return this.note(`program ${input}`)
  }
  async changePreviewInput(input: number): Promise<void> {
    this.me.previewInput = input
    this.changed('video.mixEffects.0.previewInput')
    return this.note(`preview ${input}`)
  }
  async cut(): Promise<void> {
    const me = this.me
    ;[me.programInput, me.previewInput] = [me.previewInput, me.programInput]
    this.changed('video.mixEffects.0.programInput', 'video.mixEffects.0.previewInput')
    return this.note('cut')
  }
  async autoTransition(): Promise<void> {
    const me = this.me
    if (me.transitionPosition.inTransition) return this.note('auto (already running)')
    const frames = this.rateOf()
    me.transitionPosition = { inTransition: true, remainingFrames: frames, handlePosition: 0 }
    this.changed('video.mixEffects.0.transitionPosition')
    this.play(
      frames,
      (left) => {
        me.transitionPosition = { inTransition: true, remainingFrames: left, handlePosition: Math.round(((frames - left) / frames) * 10000) }
        this.changed('video.mixEffects.0.transitionPosition')
      },
      () => this.finishTransition()
    )
    return this.note('auto')
  }
  async fadeToBlack(): Promise<void> {
    const ftb = this.me.fadeToBlack
    if (!ftb || ftb.inTransition) return this.note('ftb (already running)')
    ftb.inTransition = true
    this.changed('video.mixEffects.0.fadeToBlack')
    this.play(
      ftb.rate,
      (left) => {
        ftb.remainingFrames = left
        this.changed('video.mixEffects.0.fadeToBlack')
      },
      () => {
        ftb.inTransition = false
        ftb.remainingFrames = 0
        ftb.isFullyBlack = !ftb.isFullyBlack
        this.changed('video.mixEffects.0.fadeToBlack')
      }
    )
    return this.note('ftb')
  }
  async setTransitionStyle(props: { nextStyle?: Enums.TransitionStyle; nextSelection?: Enums.TransitionSelection[] }): Promise<void> {
    const tp = this.me.transitionProperties
    if (props.nextStyle !== undefined) tp.nextStyle = props.nextStyle
    if (props.nextSelection) tp.nextSelection = [...props.nextSelection]
    this.changed('video.mixEffects.0.transitionProperties')
    return this.note(`style ${JSON.stringify(props)}`)
  }
  private setRate(kind: 'mix' | 'dip' | 'wipe' | 'DVE', rate: number | undefined): Promise<void> {
    const ts = this.me.transitionSettings as Record<string, { rate: number } | undefined>
    if (rate !== undefined && ts[kind]) ts[kind]!.rate = rate
    this.changed('video.mixEffects.0.transitionSettings')
    return this.note(`${kind} rate ${rate}`)
  }
  setMixTransitionSettings(props: { rate: number }): Promise<void> {
    return this.setRate('mix', props.rate)
  }
  setDipTransitionSettings(props: { rate?: number }): Promise<void> {
    return this.setRate('dip', props.rate)
  }
  setWipeTransitionSettings(props: { rate?: number }): Promise<void> {
    return this.setRate('wipe', props.rate)
  }
  setDVETransitionSettings(props: { rate?: number }): Promise<void> {
    return this.setRate('DVE', props.rate)
  }
  async setStingerTransitionSettings(props: { mixRate?: number }): Promise<void> {
    const st = this.me.transitionSettings.stinger
    if (st && props.mixRate !== undefined) st.mixRate = props.mixRate
    this.changed('video.mixEffects.0.transitionSettings.stinger')
    return this.note(`sting rate ${props.mixRate}`)
  }
  async setTransitionPosition(position: number): Promise<void> {
    const me = this.me
    if (position >= 10000) this.finishTransition()
    else {
      me.transitionPosition = { inTransition: position > 0, remainingFrames: 0, handlePosition: position }
      this.changed('video.mixEffects.0.transitionPosition')
    }
    return this.note(`position ${position}`)
  }
  async previewTransition(on: boolean): Promise<void> {
    this.me.transitionPreview = on
    this.changed('video.mixEffects.0.transitionPreview')
    return this.note(`preview transition ${on}`)
  }
  async setUpstreamKeyerOnAir(onAir: boolean, _me = 0, keyer = 0): Promise<void> {
    const k = this.me.upstreamKeyers[keyer]
    if (k) k.onAir = onAir
    this.changed(`video.mixEffects.0.upstreamKeyers.${keyer}.onAir`)
    return this.note(`key ${keyer} ${onAir}`)
  }
  async setDownstreamKeyOnAir(onAir: boolean, key = 0): Promise<void> {
    const d = this.s.video.downstreamKeyers[key]
    if (d) d.onAir = onAir
    this.changed(`video.downstreamKeyers.${key}`)
    return this.note(`dsk ${key} ${onAir}`)
  }
  async setDownstreamKeyTie(tie: boolean, key = 0): Promise<void> {
    const d = this.s.video.downstreamKeyers[key]
    if (d?.properties) d.properties.tie = tie
    this.changed(`video.downstreamKeyers.${key}`)
    return this.note(`dsk ${key} tie ${tie}`)
  }
  async autoDownstreamKey(key = 0): Promise<void> {
    const d = this.s.video.downstreamKeyers[key]
    if (!d || d.inTransition) return this.note(`dsk ${key} auto (already running)`)
    d.inTransition = true
    d.isAuto = true
    d.isTowardsOnAir = !d.onAir
    this.changed(`video.downstreamKeyers.${key}`)
    this.play(
      d.properties?.rate ?? 25,
      (left) => {
        d.remainingFrames = left
        this.changed(`video.downstreamKeyers.${key}`)
      },
      () => {
        d.inTransition = false
        d.isAuto = false
        d.remainingFrames = 0
        d.onAir = !d.onAir
        this.changed(`video.downstreamKeyers.${key}`)
      }
    )
    return this.note(`dsk ${key} auto`)
  }
  async macroRun(index = 0): Promise<void> {
    const player = this.s.macro.macroPlayer
    player.isRunning = true
    player.macroIndex = index
    this.changed('macro.macroPlayer')
    const t = setTimeout(() => {
      player.isRunning = false
      this.changed('macro.macroPlayer')
    }, Number(process.env.AUTOSERMON_FAKE_ATEM_MACRO_MS) || 400)
    this.timers.add(t as unknown as ReturnType<typeof setInterval>)
    return this.note(`macro ${index}`)
  }
  async macroStop(): Promise<void> {
    this.s.macro.macroPlayer.isRunning = false
    this.changed('macro.macroPlayer')
    return this.note('macro stop')
  }
  async startStreaming(): Promise<void> {
    const st = this.s.streaming
    if (!st?.status) return this.note('stream (not supported)')
    st.status.state = Enums.StreamingStatus.Connecting
    this.changed('streaming.status')
    const t = setTimeout(() => {
      if (!st.status || st.status.state !== Enums.StreamingStatus.Connecting) return
      st.status.state = Enums.StreamingStatus.Streaming
      st.duration = timecode(0)
      if (st.stats) st.stats.encodingBitrate = 6_000_000
      this.changed('streaming.status')
      const tick = setInterval(() => {
        if (!st.status || st.status.state !== Enums.StreamingStatus.Streaming) return
        st.duration = timecode(seconds(st.duration ?? timecode(0)) + 1)
        this.changed('streaming.duration')
      }, 1000)
      this.timers.add(tick)
    }, 300)
    this.timers.add(t as unknown as ReturnType<typeof setInterval>)
    return this.note('stream on')
  }
  async stopStreaming(): Promise<void> {
    const st = this.s.streaming
    if (st?.status) {
      st.status.state = Enums.StreamingStatus.Idle
      if (st.stats) st.stats.encodingBitrate = 0
    }
    this.changed('streaming.status')
    return this.note('stream off')
  }
  async setStreamingService(props: { serviceName?: string; url?: string; key?: string }): Promise<void> {
    const st = this.s.streaming
    if (st) st.service = { ...st.service, ...props }
    this.changed('streaming.service')
    // The key is the church's secret: the record of what was sent says only that one came.
    return this.note(`service ${props.serviceName ?? ''} ${props.url ?? ''} key ${props.key ? 'set' : 'none'}`)
  }
  async startRecording(): Promise<void> {
    const r = this.s.recording
    if (!r?.status) return this.note('record (not supported)')
    r.status.state = Enums.RecordingStatus.Recording
    r.duration = timecode(0)
    this.changed('recording.status')
    const tick = setInterval(() => {
      if (!r.status || r.status.state !== Enums.RecordingStatus.Recording) return
      r.duration = timecode(seconds(r.duration ?? timecode(0)) + 1)
      this.changed('recording.duration')
    }, 1000)
    this.timers.add(tick)
    return this.note('record on')
  }
  async stopRecording(): Promise<void> {
    const r = this.s.recording
    if (r?.status) r.status.state = Enums.RecordingStatus.Idle
    this.changed('recording.status')
    return this.note('record off')
  }
  async setFairlightAudioMixerSourceProps(
    index: number,
    source: string,
    props: { mixOption?: Enums.FairlightAudioMixOption; faderGain?: number }
  ): Promise<void> {
    const p = this.s.fairlight?.inputs[index]?.sources[source]?.properties
    if (p) {
      if (props.mixOption !== undefined) p.mixOption = props.mixOption
      if (props.faderGain !== undefined) p.faderGain = props.faderGain
    }
    this.changed(`fairlight.inputs.${index}`)
    return this.note(`audio ${index} ${JSON.stringify(props)}`)
  }
  async setClassicAudioMixerInputProps(index: number, props: { mixOption?: Enums.AudioMixOption; gain?: number }): Promise<void> {
    return this.note(`classic audio ${index} ${JSON.stringify(props)}`)
  }
  async setMultiViewerWindowSource(source: number, mv = 0, window = 0): Promise<void> {
    const w = this.s.settings.multiViewers[mv]?.windows[window]
    if (w) w.source = source
    this.changed(`settings.multiViewers.${mv}.windows.${window}`)
    return this.note(`multiview ${window} ${source}`)
  }
}
