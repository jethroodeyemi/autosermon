/**
 * Video and audio inputs (Settings → Inputs): the cameras and capture cards
 * the screens can show live, and the sound inputs that go with them.
 *
 * Kept by the name the system gives a device: its id differs in every window
 * that asks for it (stream/devices.ts), so each window finds the device by
 * name when it opens it. Two identical cameras share a name, so an input also
 * keeps which of them it is.
 */
import type { AudioInput, VideoInput, VideoInputResolution } from './types'
import { coerceFraming } from './framing'

export const VIDEO_INPUT_RESOLUTIONS: VideoInputResolution[] = ['auto', '720', '1080', '2160']

/** The size asked of the device; 'auto' asks for 1080p and takes what it gives. */
export const resolutionSize = (resolution: VideoInputResolution): { width: number; height: number } => {
  switch (resolution) {
    case '720':
      return { width: 1280, height: 720 }
    case '2160':
      return { width: 3840, height: 2160 }
    default:
      return { width: 1920, height: 1080 }
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v.trim() : fallback)

/** Which of the devices with its name: kept only past the first, so inputs saved before it read the same. */
const deviceIndex = (v: unknown): { deviceIndex?: number } =>
  typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 100 ? { deviceIndex: v } : {}

/** Kept only when it changes the picture, so inputs saved before framing read the same. */
const framed = (v: unknown): { framing?: VideoInput['framing'] } => {
  const framing = coerceFraming(v)
  return framing ? { framing } : {}
}

const coerceVideoInput = (v: unknown, i: number): VideoInput | null => {
  if (!isRecord(v)) return null
  const id = text(v.id)
  if (!id) return null
  const resolution = VIDEO_INPUT_RESOLUTIONS.includes(v.resolution as VideoInputResolution) ? (v.resolution as VideoInputResolution) : 'auto'
  return {
    id,
    name: text(v.name) || `Video input ${i + 1}`,
    device: text(v.device),
    ...deviceIndex(v.deviceIndex),
    resolution,
    frameRate: v.frameRate === 60 ? 60 : 30,
    audioInputId: typeof v.audioInputId === 'string' && v.audioInputId ? v.audioInputId : null,
    mirror: v.mirror === true,
    ...framed(v.framing)
  }
}

const coerceAudioInput = (v: unknown, i: number): AudioInput | null => {
  if (!isRecord(v)) return null
  const id = text(v.id)
  if (!id) return null
  return { id, name: text(v.name) || `Audio input ${i + 1}`, device: text(v.device), ...deviceIndex(v.deviceIndex) }
}

/** The inputs as settings keep them: every entry whole, each id once, a sound input that has gone let go of. */
export const coerceInputs = (v: unknown): { video: VideoInput[]; audio: AudioInput[] } => {
  const raw = isRecord(v) ? v : {}
  const seen = new Set<string>()
  const once = <T extends { id: string }>(x: T | null): x is T => !!x && !seen.has(x.id) && !!seen.add(x.id)
  const audio = (Array.isArray(raw.audio) ? raw.audio : []).map(coerceAudioInput).filter(once)
  const sounds = new Set(audio.map((a) => a.id))
  const video = (Array.isArray(raw.video) ? raw.video : [])
    .map(coerceVideoInput)
    .filter(once)
    .map((input) => (input.audioInputId && !sounds.has(input.audioInputId) ? { ...input, audioInputId: null } : input))
  return { video, audio }
}
