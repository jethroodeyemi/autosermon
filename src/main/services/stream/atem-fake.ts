/**
 * A pretend ATEM Mini Extreme, for the tests.
 *
 * Blackmagic publishes no emulator, and the one hobby emulator there is
 * speaks only to Windows and knows only the plain Mini. This stands in at the
 * library's own boundary (AtemLike): the controller and the page cannot tell
 * it from a switcher. It keeps the state the real one reports — eight HDMI
 * inputs, four upstream and two downstream keyers, a super source, a media
 * pool, a sixteen-window multiview, a Fairlight mixer, streaming, recording,
 * macros — and plays a transition out frame by frame, as the real one does.
 * Its first two inputs are cameras it controls.
 *
 * Used only when AUTOSERMON_FAKE_ATEM=1. An address of "nobody" never
 * answers, for the tests of a switcher that is not there.
 */
import { EventEmitter } from 'node:events'
import type { AtemState } from 'atem-connection'
import * as Enums from 'atem-connection/dist/enums'
import type { AtemLevels, AtemLike } from './atem'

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
  inputs[7001] = input(7001, 'Cln1', 'Clean Feed 1', Enums.InternalPortType.MEOutput, false)
  inputs[8001] = input(8001, 'Out1', 'Output 1', Enums.InternalPortType.Auxiliary, false)
  inputs[8002] = input(8002, 'Out2', 'Output 2', Enums.InternalPortType.Auxiliary, false)
  inputs[9001] = input(9001, 'MV1', 'MultiView 1', Enums.InternalPortType.MultiViewer, false)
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
    lumaSettings: { preMultiplied: false, clip: 100, gain: 700, invert: false },
    advancedChromaSettings: {
      properties: { foregroundLevel: 500, backgroundLevel: 500, keyEdge: 500, spillSuppression: 500, flareSuppression: 0, brightness: 0, contrast: 0, saturation: 1000, red: 0, green: 0, blue: 0 },
      sample: { enableCursor: false, preview: false, cursorX: 0, cursorY: 0, cursorSize: 500, sampledY: 5000, sampledCb: -1000, sampledCr: -3000 }
    },
    patternSettings: { style: Enums.Pattern.CircleIris, size: 5000, symmetry: 5000, softness: 0, positionX: 5000, positionY: 5000, invert: false },
    dveSettings: {
      sizeX: 500,
      sizeY: 500,
      positionX: 0,
      positionY: 0,
      rotation: 0,
      borderEnabled: false,
      shadowEnabled: false,
      borderBevel: Enums.BorderBevel.None,
      borderOuterWidth: 10,
      borderInnerWidth: 0,
      borderOuterSoftness: 0,
      borderInnerSoftness: 0,
      borderBevelSoftness: 0,
      borderBevelPosition: 0,
      borderOpacity: 100,
      borderHue: 0,
      borderSaturation: 0,
      borderLuma: 1000,
      lightSourceDirection: 0,
      lightSourceAltitude: 0,
      maskEnabled: false,
      maskTop: 0,
      maskBottom: 0,
      maskLeft: 0,
      maskRight: 0,
      rate: 25
    },
    onAir: false
  })
  const box = (source: number, x: number, enabled: boolean): unknown => ({
    enabled,
    source,
    x,
    y: 0,
    size: 500,
    cropped: false,
    cropTop: 0,
    cropBottom: 0,
    cropLeft: 0,
    cropRight: 0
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
      capabilities: {
        mixEffects: 1,
        sources: 20,
        auxilliaries: 2,
        mixMinusOutputs: 0,
        mediaPlayers: 2,
        serialPorts: 0,
        maxHyperdecks: 4,
        DVEs: 1,
        stingers: 1,
        superSources: 1,
        talkbackChannels: 0,
        downstreamKeyers: 2,
        cameraControl: true,
        advancedChromaKeyers: true,
        onlyConfigurableOutputs: false
      },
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
      auxilliaries: [10010, 9001],
      superSources: [
        {
          index: 0,
          boxes: [box(1, -800, true), box(2, 800, true), box(3, 0, false), box(4, 0, false)],
          properties: { artFillSource: 0, artCutSource: 0, artOption: Enums.SuperSourceArtOption.Background, artPreMultiplied: false, artClip: 0, artGain: 0, artInvertKey: false },
          border: {
            borderEnabled: false,
            borderBevel: Enums.BorderBevel.None,
            borderOuterWidth: 10,
            borderInnerWidth: 0,
            borderOuterSoftness: 0,
            borderInnerSoftness: 0,
            borderBevelSoftness: 0,
            borderBevelPosition: 0,
            borderHue: 0,
            borderSaturation: 0,
            borderLuma: 1000,
            borderLightSourceDirection: 0,
            borderLightSourceAltitude: 0
          }
        }
      ]
    },
    colorGenerators: { 0: { hue: 0, saturation: 0, luma: 0 }, 1: { hue: 0, saturation: 0, luma: 1000 } },
    fairlight: {
      inputs: { 1: fairlightInput(), 2: fairlightInput(), 3: fairlightInput(), 4: fairlightInput(), 5: fairlightInput(), 6: fairlightInput(), 7: fairlightInput(), 8: fairlightInput(), 1301: fairlightInput(-1000), 1302: fairlightInput(-1000) },
      master: { properties: { faderGain: 0, followFadeToBlack: false } },
      monitor: { gain: 0, inputMasterGain: 0, inputMasterMuted: false, inputTalkbackGain: 0, inputTalkbackMuted: false, inputSidetoneGain: 0 }
    },
    media: {
      stillPool: Array.from({ length: 20 }, (_, i) => ({ isUsed: i < 2, hash: '', fileName: i === 0 ? 'Logo' : i === 1 ? 'Welcome' : '' })),
      clipPool: [],
      players: [0, 1].map((stillIndex) => ({ sourceType: Enums.MediaSourceType.Still, stillIndex, clipIndex: 0, playing: false, loop: false, atBeginning: true, clipFrame: 0 }))
    },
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
      this.cameras()
      this.emit('connected')
      this.changed('info')
    }, 40)
  }

  async disconnect(): Promise<void> {
    for (const t of this.timers) clearInterval(t)
    this.timers.clear()
    this.meters = null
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
    this.cameras()
    this.emit('connected')
    this.changed('info')
  }

  /** What its two cameras say of themselves, as the switcher passes it on. */
  private cameras(): void {
    const values: Array<[number, number, number[]]> = [
      [0, 0, [0.5]],
      [0, 3, [0.6]],
      [0, 8, [0]],
      [1, 2, [5600, 0]],
      [1, 12, [50]],
      [1, 13, [0]],
      [8, 0, [0, 0, 0, 0]],
      [8, 4, [0.5, 1]],
      [8, 6, [0, 1]]
    ]
    this.emit(
      'receivedCommands',
      [1, 2].flatMap((source) => values.map(([category, parameter, numberData]) => ({ source, category, parameter, properties: { numberData } })))
    )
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
        return ts.stinger?.clipDuration ?? 25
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
  /** One part of the transition's settings, with what was sent put over it. */
  private set(kind: 'mix' | 'dip' | 'wipe' | 'DVE' | 'stinger', props: object): Promise<void> {
    const ts = this.me.transitionSettings as Record<string, object | undefined>
    if (ts[kind]) Object.assign(ts[kind], props)
    this.changed('video.mixEffects.0.transitionSettings')
    return this.note(`${kind} ${JSON.stringify(props)}`)
  }
  setMixTransitionSettings(props: object): Promise<void> {
    return this.set('mix', props)
  }
  setDipTransitionSettings(props: object): Promise<void> {
    return this.set('dip', props)
  }
  setWipeTransitionSettings(props: object): Promise<void> {
    return this.set('wipe', props)
  }
  setDVETransitionSettings(props: object): Promise<void> {
    return this.set('DVE', props)
  }
  setStingerTransitionSettings(props: object): Promise<void> {
    return this.set('stinger', props)
  }
  async setFadeToBlackRate(rate: number): Promise<void> {
    if (this.me.fadeToBlack) this.me.fadeToBlack.rate = rate
    this.changed('video.mixEffects.0.fadeToBlack')
    return this.note(`ftb rate ${rate}`)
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
  /** One part of an upstream key. */
  private keyed(keyer: number, part: string | null, props: object): Promise<void> {
    const k = this.me.upstreamKeyers[keyer] as unknown as Record<string, unknown> | undefined
    if (k) Object.assign(part ? part.split('.').reduce<object>((at, p) => (at as Record<string, object>)[p], k) : k, props)
    this.changed(`video.mixEffects.0.upstreamKeyers.${keyer}`)
    return this.note(`key ${keyer} ${part ?? 'type'} ${JSON.stringify(props)}`)
  }
  setUpstreamKeyerType(props: object, _me = 0, keyer = 0): Promise<void> {
    return this.keyed(keyer, null, props)
  }
  setUpstreamKeyerFillSource(fillSource: number, _me = 0, keyer = 0): Promise<void> {
    return this.keyed(keyer, null, { fillSource })
  }
  setUpstreamKeyerCutSource(cutSource: number, _me = 0, keyer = 0): Promise<void> {
    return this.keyed(keyer, null, { cutSource })
  }
  setUpstreamKeyerLumaSettings(props: object, _me = 0, keyer = 0): Promise<void> {
    return this.keyed(keyer, 'lumaSettings', props)
  }
  setUpstreamKeyerChromaSettings(props: object, _me = 0, keyer = 0): Promise<void> {
    return this.note(`key ${keyer} chroma ${JSON.stringify(props)}`)
  }
  setUpstreamKeyerAdvancedChromaProperties(props: object, _me = 0, keyer = 0): Promise<void> {
    return this.keyed(keyer, 'advancedChromaSettings.properties', props)
  }
  setUpstreamKeyerAdvancedChromaSample(props: object, _me = 0, keyer = 0): Promise<void> {
    return this.keyed(keyer, 'advancedChromaSettings.sample', props)
  }
  setUpstreamKeyerPatternSettings(props: object, _me = 0, keyer = 0): Promise<void> {
    return this.keyed(keyer, 'patternSettings', props)
  }
  setUpstreamKeyerDVESettings(props: object, _me = 0, keyer = 0): Promise<void> {
    return this.keyed(keyer, 'dveSettings', props)
  }
  /** One part of a downstream key. */
  private dskSet(key: number, part: 'sources' | 'properties', props: object): Promise<void> {
    const d = this.s.video.downstreamKeyers[key]
    if (d?.[part]) Object.assign(d[part] as object, props)
    this.changed(`video.downstreamKeyers.${key}`)
    return this.note(`dsk ${key} ${JSON.stringify(props)}`)
  }
  setDownstreamKeyFillSource(fillSource: number, key = 0): Promise<void> {
    return this.dskSet(key, 'sources', { fillSource })
  }
  setDownstreamKeyCutSource(cutSource: number, key = 0): Promise<void> {
    return this.dskSet(key, 'sources', { cutSource })
  }
  setDownstreamKeyGeneralProperties(props: object, key = 0): Promise<void> {
    return this.dskSet(key, 'properties', props)
  }
  setDownstreamKeyRate(rate: number, key = 0): Promise<void> {
    return this.dskSet(key, 'properties', { rate })
  }
  async setColorGeneratorColour(props: object, index = 0): Promise<void> {
    Object.assign(this.s.colorGenerators?.[index] ?? {}, props)
    this.changed(`colorGenerators.${index}`)
    return this.note(`color ${index} ${JSON.stringify(props)}`)
  }
  private playerSet(player: number, props: object): Promise<void> {
    Object.assign(this.s.media.players[player] ?? {}, props)
    this.changed(`media.players.${player}`)
    return this.note(`player ${player} ${JSON.stringify(props)}`)
  }
  setMediaPlayerSettings(props: object, player = 0): Promise<void> {
    return this.playerSet(player, props)
  }
  setMediaPlayerSource(props: object, player = 0): Promise<void> {
    return this.playerSet(player, props)
  }
  async uploadStill(index: number, data: unknown, name: string): Promise<void> {
    this.s.media.stillPool[index] = { isUsed: true, hash: '', fileName: name }
    this.changed(`media.stillPool.${index}`)
    return this.note(`still ${index} ${name} ${Buffer.isBuffer(data) ? data.length : 0}`)
  }
  async setSuperSourceBoxSettings(props: object, box = 0): Promise<void> {
    Object.assign(this.s.video.superSources[0]?.boxes[box] ?? {}, props)
    this.changed('video.superSources.0')
    return this.note(`box ${box} ${JSON.stringify(props)}`)
  }
  async setSuperSourceProperties(props: object): Promise<void> {
    Object.assign(this.s.video.superSources[0]?.properties ?? {}, props)
    this.changed('video.superSources.0')
    return this.note(`super ${JSON.stringify(props)}`)
  }
  async setSuperSourceBorder(props: object): Promise<void> {
    Object.assign(this.s.video.superSources[0]?.border ?? {}, props)
    this.changed('video.superSources.0')
    return this.note(`super border ${JSON.stringify(props)}`)
  }
  async setSuperSourceBoxBorder(props: object): Promise<void> {
    return this.note(`box border ${JSON.stringify(props)}`)
  }
  async setAuxSource(source: number, bus = 0): Promise<void> {
    this.s.video.auxilliaries[bus] = source
    this.changed(`video.auxilliaries.${bus}`)
    return this.note(`aux ${bus} ${source}`)
  }
  /** One press on a camera: it answers with what it now is. */
  async sendCommand(command: unknown): Promise<void> {
    const c = command as { source: number; category: number; parameter: number; properties: { numberData: number[] } }
    if (c.properties.numberData.length > 0) this.emit('receivedCommands', [c])
    return this.note(`camera ${c.source} ${c.category}.${c.parameter} ${JSON.stringify(c.properties.numberData)}`)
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
  async macroStartRecord(index: number, name: string): Promise<void> {
    this.s.macro.macroRecorder = { isRecording: true, macroIndex: index }
    this.s.macro.macroProperties[index] = { isUsed: true, hasUnsupportedOps: false, name, description: '' }
    this.changed('macro')
    return this.note(`macro record ${index} ${name}`)
  }
  async macroStopRecord(): Promise<void> {
    this.s.macro.macroRecorder.isRecording = false
    this.changed('macro.macroRecorder')
    return this.note('macro record stop')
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
  async setRecordingSettings(props: object): Promise<void> {
    if (this.s.recording) Object.assign(this.s.recording.properties, props)
    this.changed('recording.properties')
    return this.note(`recording ${JSON.stringify(props)}`)
  }
  async setEnableISORecording(on: boolean): Promise<void> {
    if (this.s.recording) this.s.recording.recordAllInputs = on
    this.changed('recording.recordAllInputs')
    return this.note(`iso ${on}`)
  }
  async switchRecordingDisk(): Promise<void> {
    return this.note('switch disk')
  }
  async setFairlightAudioMixerSourceProps(index: number, source: string, props: object): Promise<void> {
    Object.assign(this.s.fairlight?.inputs[index]?.sources[source]?.properties ?? {}, props)
    this.changed(`fairlight.inputs.${index}`)
    return this.note(`audio ${index} ${JSON.stringify(props)}`)
  }
  async setFairlightAudioMixerMasterProps(props: object): Promise<void> {
    Object.assign(this.s.fairlight?.master?.properties ?? {}, props)
    this.changed('fairlight.master')
    return this.note(`master ${JSON.stringify(props)}`)
  }
  async setFairlightAudioMixerMonitorProps(props: object): Promise<void> {
    Object.assign(this.s.fairlight?.monitor ?? {}, props)
    this.changed('fairlight.monitor')
    return this.note(`monitor ${JSON.stringify(props)}`)
  }
  private meters: ReturnType<typeof setInterval> | null = null
  /** A steady level on every input, and the mix. */
  async startFairlightMixerSendLevels(): Promise<void> {
    this.meters ??= setInterval(() => {
      const level = (leftPeak: number): AtemLevels['levels'] => ({ leftPeak, rightPeak: leftPeak - 200 })
      for (const id of Object.keys(this.state?.fairlight?.inputs ?? {})) this.emit('levelChanged', { type: 'source', index: Number(id), levels: level(-1800) })
      this.emit('levelChanged', { type: 'master', levels: level(-1200) })
    }, 100)
    this.timers.add(this.meters)
    return this.note('levels on')
  }
  async stopFairlightMixerSendLevels(): Promise<void> {
    if (this.meters) clearInterval(this.meters)
    this.meters = null
    return this.note('levels off')
  }
  async setClassicAudioMixerInputProps(index: number, props: object): Promise<void> {
    return this.note(`classic audio ${index} ${JSON.stringify(props)}`)
  }
  async setClassicAudioMixerMasterProps(props: object): Promise<void> {
    return this.note(`classic master ${JSON.stringify(props)}`)
  }
  async setClassicAudioMixerMonitorProps(props: object): Promise<void> {
    return this.note(`classic monitor ${JSON.stringify(props)}`)
  }
  async setClassicAudioMixerHeadphonesProps(props: object): Promise<void> {
    return this.note(`classic headphones ${JSON.stringify(props)}`)
  }
  async setMultiViewerWindowSource(source: number, mv = 0, window = 0): Promise<void> {
    const w = this.s.settings.multiViewers[mv]?.windows[window]
    if (w) w.source = source
    this.changed(`settings.multiViewers.${mv}.windows.${window}`)
    return this.note(`multiview ${window} ${source}`)
  }
}
