/**
 * What the Stream page is sent of an ATEM switcher's state.
 *
 * The library's state is the whole switcher — every keyer's mask, every EQ
 * band — and changes many times a frame during a transition. The page needs
 * the buses, the transition, the keyers, streaming, recording, macros, the
 * audio mix and the multiview, as plain data it can draw. Everything here
 * comes from what the switcher reports about itself, so the panel builds
 * itself for whichever model and firmware it is.
 */
import type { AtemState } from 'atem-connection'
// The enums alone: the package root loads a native font library the app does not need to start.
import * as Enums from 'atem-connection/dist/enums'
import type { AtemInputView, AtemView } from '../../../shared/types'

/** The panel before any switcher has answered. */
export const offView = (address = '', status: AtemView['status'] = 'off', error: string | null = null): AtemView => ({
  status,
  address,
  error,
  model: '',
  firmware: '',
  frameRate: 30,
  inputs: [],
  me: null,
  dsks: [],
  multiview: null,
  streaming: null,
  recording: null,
  macros: [],
  macroRunning: null,
  audio: null
})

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
  return known ? `ATEM ${known}` : 'ATEM switcher'
}

/** The firmware the protocol version belongs to: V8_1_1 → "8.1.1". */
export const firmwareName = (apiVersion: number): string => {
  const name = (Enums.ProtocolVersion as unknown as Record<number, string | undefined>)[apiVersion]
  if (name) return name.replace(/^V/, '').replace(/_/g, '.')
  return `protocol ${apiVersion >> 16}.${apiVersion & 0xffff}`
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

const KINDS: Partial<Record<Enums.InternalPortType, AtemInputView['kind']>> = {
  [Enums.InternalPortType.External]: 'external',
  [Enums.InternalPortType.Black]: 'black',
  [Enums.InternalPortType.ColorBars]: 'bars',
  [Enums.InternalPortType.ColorGenerator]: 'color',
  [Enums.InternalPortType.MediaPlayerFill]: 'media',
  [Enums.InternalPortType.SuperSource]: 'supersource'
}

/** The sources the program and preview buses can take, in the switcher's order. */
export const busInputs = (state: AtemState): AtemInputView[] =>
  Object.values(state.inputs)
    .filter((i): i is NonNullable<typeof i> => i !== undefined)
    .filter((i) => KINDS[i.internalPortType] !== undefined)
    // An input the first M/E cannot take (a key fill on some models) is not a bus button.
    .filter((i) => (i.meAvailability & Enums.MeAvailability.Me1) !== 0 || i.internalPortType === Enums.InternalPortType.Black)
    .sort((a, b) => a.inputId - b.inputId)
    .map((i) => ({ id: i.inputId, short: i.shortName, long: i.longName, kind: KINDS[i.internalPortType] as AtemInputView['kind'] }))

const STYLES: Record<Enums.TransitionStyle, NonNullable<AtemView['me']>['style']> = {
  [Enums.TransitionStyle.MIX]: 'mix',
  [Enums.TransitionStyle.DIP]: 'dip',
  [Enums.TransitionStyle.WIPE]: 'wipe',
  [Enums.TransitionStyle.DVE]: 'dve',
  [Enums.TransitionStyle.STING]: 'sting'
}

const seconds = (t: { hours: number; minutes: number; seconds: number } | undefined): number =>
  t ? t.hours * 3600 + t.minutes * 60 + t.seconds : 0

const meView = (state: AtemState): AtemView['me'] => {
  const me = state.video.mixEffects[0]
  if (!me) return null
  const style = STYLES[me.transitionProperties.nextStyle] ?? 'mix'
  const settings = me.transitionSettings
  const rate =
    style === 'mix'
      ? settings.mix?.rate
      : style === 'dip'
        ? settings.dip?.rate
        : style === 'wipe'
          ? settings.wipe?.rate
          : style === 'dve'
            ? settings.DVE?.rate
            : settings.stinger?.mixRate
  const selection = me.transitionProperties.nextSelection
  const keyCount = state.info.mixEffects[0]?.keyCount ?? me.upstreamKeyers.length
  return {
    program: me.programInput,
    preview: me.previewInput,
    inTransition: me.transitionPosition.inTransition,
    position: Math.min(1, Math.max(0, me.transitionPosition.handlePosition / 10000)),
    previewTransition: me.transitionPreview,
    style,
    rate: rate ?? 25,
    next: {
      background: selection.includes(Enums.TransitionSelection.Background),
      keys: Array.from({ length: keyCount }, (_, k) => selection.includes((1 << (k + 1)) as Enums.TransitionSelection))
    },
    fadeToBlack: {
      black: me.fadeToBlack?.isFullyBlack ?? false,
      inTransition: me.fadeToBlack?.inTransition ?? false,
      rate: me.fadeToBlack?.rate ?? 25
    },
    keys: Array.from({ length: keyCount }, (_, k) => ({ onAir: me.upstreamKeyers[k]?.onAir ?? false, fill: me.upstreamKeyers[k]?.fillSource ?? 0 }))
  }
}

const streamingView = (state: AtemState): AtemView['streaming'] => {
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
  [Enums.RecordingError.NoMedia]: 'No drive',
  [Enums.RecordingError.MediaFull]: 'The drive is full',
  [Enums.RecordingError.MediaError]: 'The drive has an error',
  [Enums.RecordingError.MediaUnformatted]: 'The drive is not formatted',
  [Enums.RecordingError.DroppingFrames]: 'Dropping frames',
  [Enums.RecordingError.Unknown]: 'Recording error'
}

const recordingView = (state: AtemState): AtemView['recording'] => {
  const r = state.recording
  if (!r) return null
  const st = r.status?.state ?? Enums.RecordingStatus.Idle
  const err = r.status?.error
  return {
    state: st & Enums.RecordingStatus.Stopping ? 'stopping' : st & Enums.RecordingStatus.Recording ? 'recording' : 'idle',
    seconds: seconds(r.duration),
    error: err === undefined || err === Enums.RecordingError.None ? null : (RECORDING_ERRORS[err] ?? null)
  }
}

const FAIRLIGHT_MIX: Partial<Record<Enums.FairlightAudioMixOption, 'on' | 'off' | 'afv'>> = {
  [Enums.FairlightAudioMixOption.On]: 'on',
  [Enums.FairlightAudioMixOption.Off]: 'off',
  [Enums.FairlightAudioMixOption.AudioFollowVideo]: 'afv'
}
const CLASSIC_MIX: Record<Enums.AudioMixOption, 'on' | 'off' | 'afv'> = {
  [Enums.AudioMixOption.On]: 'on',
  [Enums.AudioMixOption.Off]: 'off',
  [Enums.AudioMixOption.AudioFollowVideo]: 'afv'
}

const audioView = (state: AtemState): AtemView['audio'] => {
  const name = (input: number): string => state.inputs[input]?.shortName ?? (input >= 1000 ? `Aux ${input}` : `Input ${input}`)
  if (state.fairlight) {
    const channels: NonNullable<AtemView['audio']>['channels'] = []
    for (const [id, input] of Object.entries(state.fairlight.inputs)) {
      // The first source of each input: the input as a whole, as the panel's fader is.
      const source = input && Object.values(input.sources).find((s) => s?.properties)
      if (!source?.properties) continue
      channels.push({
        input: Number(id),
        name: name(Number(id)),
        mix: FAIRLIGHT_MIX[source.properties.mixOption] ?? 'off',
        gainDb: source.properties.faderGain / 100
      })
    }
    return { kind: 'fairlight', channels: channels.sort((a, b) => a.input - b.input) }
  }
  if (state.audio) {
    const channels = Object.entries(state.audio.channels)
      .filter(([, c]) => c !== undefined)
      .map(([id, c]) => ({ input: Number(id), name: name(Number(id)), mix: CLASSIC_MIX[c!.mixOption] ?? 'off', gainDb: c!.gain }))
      .sort((a, b) => a.input - b.input)
    return { kind: 'classic', channels }
  }
  return null
}

/** The page's view of a connected switcher. */
export const atemView = (state: AtemState, address: string): AtemView => {
  const mv = state.settings.multiViewers[0]
  const mvInfo = state.info.multiviewer
  return {
    status: 'connected',
    address,
    error: null,
    model: modelName(state),
    firmware: firmwareName(state.info.apiVersion),
    frameRate: FRAME_RATES[state.settings.videoMode] ?? 30,
    inputs: busInputs(state),
    me: meView(state),
    dsks: state.video.downstreamKeyers.map((d) => ({
      onAir: d?.onAir ?? false,
      fill: d?.sources?.fillSource ?? 0,
      tie: d?.properties?.tie ?? false,
      inTransition: d?.inTransition ?? false,
      rate: d?.properties?.rate ?? 25
    })),
    multiview:
      mv && mvInfo && mvInfo.count > 0
        ? {
            windowCount: mvInfo.windowCount,
            layout: mv.properties?.layout ?? 12,
            swapped: mv.properties?.programPreviewSwapped ?? false,
            windows: mv.windows.filter((w): w is NonNullable<typeof w> => w !== undefined).map((w) => ({ index: w.windowIndex, source: w.source }))
          }
        : null,
    streaming: streamingView(state),
    recording: recordingView(state),
    macros: state.macro.macroProperties
      .map((m, index) => (m?.isUsed ? { index, name: m.name || `Macro ${index + 1}` } : null))
      .filter((m): m is { index: number; name: string } => m !== null),
    macroRunning: state.macro.macroPlayer.isRunning ? state.macro.macroPlayer.macroIndex : null,
    audio: audioView(state)
  }
}
