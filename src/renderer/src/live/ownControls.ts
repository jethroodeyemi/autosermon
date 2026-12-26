/**
 * What a camera lets a computer set on it: focus, shutter and white balance,
 * by the browser's own names for them, as the Live page's camera controls.
 *
 * Each camera answers with the ranges it has, and most webcams and capture
 * cards have few or none. A shutter goes by doublings, as a camera's dial
 * does; the rest go straight across their range.
 */
import { fixed } from '@shared/units'
import type { CameraControl } from '@shared/switcher'
import type { VideoInputCamera } from '@shared/types'

interface Range {
  min: number
  max: number
  step?: number
}

/** A track's capabilities and settings: the browser's own types leave these out. */
type Track = Record<string, unknown>
type Own = keyof VideoInputCamera

const OWN: ReadonlyArray<{ id: Own; mode: string; value: string; doubles?: true; text: (v: number, share: number) => string }> = [
  { id: 'focus', mode: 'focusMode', value: 'focusDistance', text: (_v, share) => `${Math.round(share * 100)}%` },
  // In units of 100 microseconds.
  { id: 'shutter', mode: 'exposureMode', value: 'exposureTime', doubles: true, text: (v) => (v >= 10_000 ? `${fixed(v / 10_000, 1)}s` : `1/${Math.round(10_000 / v)}`) },
  { id: 'whiteBalance', mode: 'whiteBalanceMode', value: 'colorTemperature', text: (v) => `${Math.round(v)}K` }
]

const rangeOf = (v: unknown): Range | null => {
  const r = v as Partial<Range> | null | undefined
  return r && typeof r.min === 'number' && typeof r.max === 'number' && r.max > r.min ? { min: r.min, max: r.max, step: typeof r.step === 'number' && r.step > 0 ? r.step : undefined } : null
}
const modesOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((m): m is string => typeof m === 'string') : [])

const least = (r: Range): number => Math.max(r.min, r.max / 1e6, 1e-6)
const shareOf = (v: number, r: Range, doubles?: true): number => {
  const share = doubles ? Math.log(Math.max(least(r), v) / least(r)) / Math.log(r.max / least(r)) : (v - r.min) / (r.max - r.min)
  return Math.min(1, Math.max(0, share))
}
const valueAt = (share: number, r: Range, doubles?: true): number => {
  const v = doubles ? least(r) * (r.max / least(r)) ** share : r.min + share * (r.max - r.min)
  const stepped = r.step ? r.min + Math.round((v - r.min) / r.step) * r.step : v
  return Math.min(r.max, Math.max(r.min, stepped))
}

/** What the camera has, as it stands. */
export const ownControls = (capabilities: Track, settings: Track): CameraControl[] =>
  OWN.flatMap(({ id, mode, value, doubles, text }): CameraControl[] => {
    const range = rangeOf(capabilities[value])
    const modes = modesOf(capabilities[mode])
    // Read only, or a range with no way to say it is set by hand.
    if (!range || (modes.length > 0 && !modes.includes('manual'))) return []
    const now = typeof settings[value] === 'number' ? (settings[value] as number) : range.min
    const share = shareOf(now, range, doubles)
    return [{ id, value: Math.round(share * 1000) / 1000, text: text(now, share), auto: modes.includes('continuous') ? settings[mode] === 'continuous' : null }]
  })

/** What to ask of the camera for it to be as `set`, a control at a time: one it refuses does not lose the others. */
export const ownConstraints = (capabilities: Track, set: VideoInputCamera | undefined): Track[] =>
  OWN.flatMap(({ id, mode, value, doubles }): Track[] => {
    const want = set?.[id]
    const range = rangeOf(capabilities[value])
    const modes = modesOf(capabilities[mode])
    if (!want || !range) return []
    if (want.auto) return modes.includes('continuous') ? [{ [mode]: 'continuous' }] : []
    return [{ ...(modes.includes('manual') ? { [mode]: 'manual' } : {}), [value]: valueAt(want.value, range, doubles) }]
  })

/** A camera's own range arrives a moment after its picture: asking for its photo settings waits for it. */
const known = async (track: MediaStreamTrack): Promise<Track> => {
  const Capture = (window as unknown as { ImageCapture?: new (t: MediaStreamTrack) => { getPhotoCapabilities: () => Promise<unknown> } }).ImageCapture
  if (Capture) await new Capture(track).getPhotoCapabilities().catch(() => undefined)
  return track.getCapabilities() as Track
}

/** Sets the camera as its input says (VideoInput.camera). */
export const applyOwn = async (track: MediaStreamTrack, set: VideoInputCamera | undefined): Promise<void> => {
  if (!set) return
  for (const advanced of ownConstraints(await known(track), set)) {
    await track.applyConstraints({ ...track.getConstraints(), advanced: [advanced as MediaTrackConstraintSet] }).catch(() => undefined)
  }
}

/** What the camera has, as it is now. */
export const readOwn = async (track: MediaStreamTrack): Promise<CameraControl[]> => ownControls(await known(track), track.getSettings() as Track)
