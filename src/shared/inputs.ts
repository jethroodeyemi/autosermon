/**
 * Video and audio inputs (Settings → Inputs): the cameras and capture cards
 * the screens can show live, and the sound inputs that go with them.
 *
 * Kept by the name the system gives a device: its id differs in every window
 * that asks for it (stream/devices.ts), so each window finds the device by
 * name when it opens it. Two identical cameras share a name, so an input also
 * keeps which of them it is.
 */
import { tr } from './i18n'
import type { AudioInput, VideoInput, VideoInputCamera, VideoInputPicture, VideoInputResolution } from './types'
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

/** A picture as it comes from the camera. */
export const PLAIN_PICTURE: VideoInputPicture = { gain: 0.5, black: 0.5, contrast: 0.5, saturation: 0.5 }

const share = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000 : fallback

/** Its levels, kept only where one of them changes the picture. */
export const coercePicture = (v: unknown): VideoInputPicture | null => {
  if (!isRecord(v)) return null
  const levels = {
    gain: share(v.gain, PLAIN_PICTURE.gain),
    black: share(v.black, PLAIN_PICTURE.black),
    contrast: share(v.contrast, PLAIN_PICTURE.contrast),
    saturation: share(v.saturation, PLAIN_PICTURE.saturation)
  }
  return Object.values(levels).every((level) => level === 0.5) ? null : levels
}

/**
 * A camera's levels as a CSS filter, for every place its picture shows; ''
 * for a picture as it comes. Gain doubles or halves the light half as much
 * again each way, black lifts or sinks all of it, contrast turns about the
 * middle grey. The two orders are the same sum: each clips nothing on the way
 * that the sum itself does not.
 */
export const pictureFilter = (picture: VideoInputPicture | null | undefined): string => {
  if (!picture) return ''
  const turn = 2 ** ((picture.contrast - 0.5) * 2)
  const slope = 2 ** ((picture.gain - 0.5) * 3) * turn
  const lift = turn * ((picture.black - 0.5) / 2 - 0.5) + 0.5
  const n = (v: number): number => Math.round(Math.max(0, v) * 10000) / 10000
  const levels =
    lift >= 0
      ? `contrast(${n(slope / (slope + 2 * lift))}) brightness(${n(slope + 2 * lift)})`
      : `brightness(${n(slope / (1 - 2 * lift))}) contrast(${n(1 - 2 * lift)})`
  return [slope !== 1 || lift !== 0 ? levels : '', picture.saturation !== 0.5 ? `saturate(${n(picture.saturation * 2)})` : ''].filter(Boolean).join(' ')
}

/** What is set on the camera itself, each control whole or not there. */
export const coerceCamera = (v: unknown): VideoInputCamera | null => {
  if (!isRecord(v)) return null
  const out: VideoInputCamera = {}
  for (const id of ['focus', 'shutter', 'whiteBalance'] as const) {
    const set = v[id]
    if (isRecord(set)) out[id] = { value: share(set.value, 0.5), auto: set.auto === true }
  }
  return Object.keys(out).length ? out : null
}

const corrected = (v: Record<string, unknown>): Pick<VideoInput, 'picture' | 'camera'> => {
  const picture = coercePicture(v.picture)
  const camera = coerceCamera(v.camera)
  return { ...(picture ? { picture } : {}), ...(camera ? { camera } : {}) }
}

const coerceVideoInput = (v: unknown, i: number): VideoInput | null => {
  if (!isRecord(v)) return null
  const id = text(v.id)
  if (!id) return null
  const resolution = VIDEO_INPUT_RESOLUTIONS.includes(v.resolution as VideoInputResolution) ? (v.resolution as VideoInputResolution) : 'auto'
  return {
    id,
    name: text(v.name) || tr('Video input {n}', { n: i + 1 }),
    device: text(v.device),
    ...deviceIndex(v.deviceIndex),
    resolution,
    frameRate: v.frameRate === 60 ? 60 : 30,
    audioInputId: typeof v.audioInputId === 'string' && v.audioInputId ? v.audioInputId : null,
    mirror: v.mirror === true,
    ...framed(v.framing),
    ...corrected(v)
  }
}

const coerceAudioInput = (v: unknown, i: number): AudioInput | null => {
  if (!isRecord(v)) return null
  const id = text(v.id)
  if (!id) return null
  return { id, name: text(v.name) || tr('Audio input {n}', { n: i + 1 }), device: text(v.device), ...deviceIndex(v.deviceIndex) }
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
