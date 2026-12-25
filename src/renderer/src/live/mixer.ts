/**
 * The audio mixer of this computer's switcher, in the stream window: every
 * microphone, the app's own sound and the media players' clips, each delayed,
 * levelled, and let through as much as is on air, then the master. What comes
 * out is what is recorded and streamed, and what the headphones hear.
 *
 * It always has a sound to give, silence when nothing is on: a stream with no
 * sound track is refused.
 */
import { DELAY_MS_MAX, GAIN_DB, dbToGain, type SwitcherLevels } from '@shared/switcher'
import { listDevices } from '@/stream/devices'

/** How soon a level reaches where it is set: fast to the ear, and too slow to click. */
const RAMP_S = 0.03
/** As long as the time between two looks at the meters, so no peak falls between them. */
const METER_SAMPLES = 4096
export const METER_MS = 66

export interface ChannelLevel {
  id: string
  gainDb: number
  delayMs: number
}

type Pair = [AnalyserNode, AnalyserNode]

interface Strip {
  input: GainNode
  delay: DelayNode
  gain: GainNode
  share: GainNode
  meter: Pair
}

const toDb = (peak: number): number => (peak <= 0.001 ? GAIN_DB.min : Math.round(200 * Math.log10(peak)) / 10)

export class Mixer {
  private readonly context = new AudioContext({ sampleRate: 48_000, latencyHint: 'interactive' })
  private readonly strips = new Map<string, Strip>()
  private readonly elements = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>()
  private readonly master: GainNode
  private readonly masterMeter: Pair
  private readonly out: MediaStreamAudioDestinationNode
  private readonly read = new Float32Array(METER_SAMPLES)
  private phones: { gain: GainNode; player: HTMLAudioElement; device: string } | null = null

  constructor() {
    const { context } = this
    this.master = this.stereo()
    this.out = context.createMediaStreamDestination()
    this.master.connect(this.out)
    this.masterMeter = this.meter(this.master)
    const quiet = context.createConstantSource()
    quiet.offset.value = 0
    quiet.connect(this.master)
    quiet.start()
    // Put to sleep by the system (a sound card reset): woken, or the recording would go quiet with it.
    context.onstatechange = () => {
      if (context.state === 'suspended') void context.resume().catch(() => undefined)
    }
    void context.resume().catch(() => undefined)
  }

  /** What is recorded and streamed. */
  get sound(): MediaStreamTrack[] {
    return this.out.stream.getAudioTracks()
  }

  /** The channels there are, at their levels; one no longer named is taken out. */
  set(channels: readonly ChannelLevel[], masterDb: number): void {
    for (const [id, strip] of this.strips) {
      if (channels.some((c) => c.id === id)) continue
      for (const node of [strip.input, strip.delay, strip.gain, strip.share, ...strip.meter]) node.disconnect()
      this.strips.delete(id)
    }
    for (const c of channels) {
      const strip = this.strip(c.id)
      this.ramp(strip.gain.gain, dbToGain(c.gainDb))
      this.ramp(strip.delay.delayTime, Math.min(DELAY_MS_MAX, c.delayMs) / 1000)
    }
    this.ramp(this.master.gain, dbToGain(masterDb))
  }

  /** How much of each channel is let through, 0 to 1. */
  mix(shares: Readonly<Record<string, number>>): void {
    for (const [id, strip] of this.strips) this.ramp(strip.share.gain, shares[id] ?? 0)
  }

  /** A microphone's sound into a channel, until the function returned is called. */
  addStream(id: string, stream: MediaStream): () => void {
    return this.add(id, this.context.createMediaStreamSource(stream))
  }

  /** What an element plays into a channel, and out of nowhere else from then on. */
  addElement(id: string, element: HTMLMediaElement): () => void {
    // An element gives its sound to one node for good.
    const node = this.elements.get(element) ?? this.context.createMediaElementSource(element)
    this.elements.set(element, node)
    return this.add(id, node)
  }

  /** Plays the master to a device by its name, '' for the system's own; off with `on` false. */
  headphones(on: boolean, gainDb: number, device: string): void {
    if (!on) {
      if (!this.phones) return
      this.phones.gain.disconnect()
      this.phones.player.srcObject = null
      this.phones = null
      return
    }
    if (!this.phones) {
      const gain = this.context.createGain()
      const to = this.context.createMediaStreamDestination()
      this.master.connect(gain)
      gain.connect(to)
      const player = new Audio()
      player.srcObject = to.stream
      this.phones = { gain, player, device: '' }
      void player.play().catch(() => undefined)
    }
    this.ramp(this.phones.gain.gain, dbToGain(gainDb))
    if (this.phones.device === device) return
    this.phones.device = device
    const { player } = this.phones
    void listDevices('audiooutput')
      // One unplugged since: the system's own, rather than silence.
      .then((list) => player.setSinkId(list.find((d) => d.label === device)?.id ?? ''))
      .catch(() => undefined)
  }

  /** The peaks since the last look, in dB, left and right. */
  levels(): SwitcherLevels {
    const pair = ([l, r]: Pair): [number, number] => [toDb(this.peak(l)), toDb(this.peak(r))]
    return { channels: Object.fromEntries([...this.strips].map(([id, s]) => [id, pair(s.meter)])), master: pair(this.masterMeter) }
  }

  close(): void {
    this.headphones(false, 0, '')
    void this.context.close().catch(() => undefined)
  }

  private add(id: string, source: AudioNode): () => void {
    source.connect(this.strip(id).input)
    return () => source.disconnect()
  }

  private strip(id: string): Strip {
    const was = this.strips.get(id)
    if (was) return was
    const { context } = this
    const gain = context.createGain()
    const strip: Strip = {
      input: this.stereo(),
      delay: context.createDelay(DELAY_MS_MAX / 1000),
      gain,
      share: context.createGain(),
      // After its level and before its share: a microphone is seen to work before it is on air.
      meter: this.meter(gain)
    }
    strip.share.gain.value = 0
    strip.input.connect(strip.delay).connect(strip.gain).connect(strip.share).connect(this.master)
    this.strips.set(id, strip)
    return strip
  }

  /** Takes one channel or two and gives two: a mono microphone is heard on both sides. */
  private stereo(): GainNode {
    return new GainNode(this.context, { channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' })
  }

  private meter(node: AudioNode): Pair {
    const split = this.context.createChannelSplitter(2)
    node.connect(split)
    return [0, 1].map((side) => {
      const a = this.context.createAnalyser()
      a.fftSize = METER_SAMPLES
      split.connect(a, side)
      return a
    }) as Pair
  }

  private peak(a: AnalyserNode): number {
    a.getFloatTimeDomainData(this.read)
    let top = 0
    for (const v of this.read) top = Math.max(top, Math.abs(v))
    return top
  }

  private ramp(param: AudioParam, to: number): void {
    param.setTargetAtTime(to, this.context.currentTime, RAMP_S / 3)
  }
}
