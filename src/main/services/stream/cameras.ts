/**
 * The camera controls of this computer's switcher: the picture's levels and
 * zoom, which the app makes itself for any camera, and what a camera lets a
 * computer set on it, which the stream window reports (renderer/src/live).
 *
 * They are the video input's own (Settings → Inputs), so the screens, the
 * previews and the stream show the same picture. Pure: the tests read it here.
 */
import { fixed } from '@shared/units'
import type { CameraControl, CameraControlId } from '../../../shared/switcher'
import type { VideoInput, VideoInputCamera, VideoInputPicture } from '../../../shared/types'
import { FRAMING_ZOOM_MAX, framingOf } from '../../../shared/framing'
import { PLAIN_PICTURE } from '../../../shared/inputs'

const LEVELS = ['gain', 'black', 'contrast', 'saturation'] as const
const OWN = ['focus', 'shutter', 'whiteBalance'] as const
type Level = keyof VideoInputPicture & (typeof LEVELS)[number]
type Own = keyof VideoInputCamera & (typeof OWN)[number]

const isLevel = (id: CameraControlId): id is Level => (LEVELS as readonly string[]).includes(id)
const isOwn = (id: CameraControlId): id is Own => (OWN as readonly string[]).includes(id)

/** One press on ▲ or ▼, as a part of the control's range. */
const STEP: Partial<Record<CameraControlId, number>> = { zoom: 0.05 }
const PRESS = 0.025

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))
const levelText = (value: number): string => {
  const n = Math.round((value - 0.5) * 200)
  return `${n > 0 ? '+' : ''}${n}`
}

/** What one camera can be set to, as the panel shows it. `reported` is what the camera itself has. */
export const inputControls = (input: VideoInput, reported: readonly CameraControl[] = []): CameraControl[] => {
  const picture = input.picture ?? PLAIN_PICTURE
  const { zoom } = framingOf(input)
  return [
    ...LEVELS.map((id): CameraControl => ({ id, value: picture[id], text: levelText(picture[id]), auto: null })),
    { id: 'zoom', value: (zoom - 1) / (FRAMING_ZOOM_MAX - 1), text: `${fixed(zoom, 1)}×`, auto: null },
    ...reported.filter((c) => isOwn(c.id))
  ]
}

/** The input with one press on a control; null when it has no such control. */
export const inputWith = (
  input: VideoInput,
  reported: readonly CameraControl[],
  press: { control: CameraControlId; value?: number; step?: number; auto?: boolean }
): VideoInput | null => {
  const now = inputControls(input, reported).find((c) => c.id === press.control)
  if (!now) return null
  const set = typeof press.value === 'number' && Number.isFinite(press.value) ? press.value : typeof press.step === 'number' ? now.value + press.step * (STEP[press.control] ?? PRESS) : null
  const value = clamp01(set ?? now.value)
  if (isLevel(now.id)) return { ...input, picture: { ...(input.picture ?? PLAIN_PICTURE), [now.id]: value } }
  if (now.id === 'zoom') return { ...input, framing: { ...framingOf(input), zoom: 1 + value * (FRAMING_ZOOM_MAX - 1) } }
  // Set by hand, it is no longer the camera's to set.
  if (isOwn(now.id)) return { ...input, camera: { ...input.camera, [now.id]: { value, auto: press.auto ?? (set === null && now.auto === true) } } }
  return null
}

/** The input as its camera gives it: plain levels, and the camera setting itself where it can. */
export const inputReset = (input: VideoInput, reported: readonly CameraControl[]): VideoInput => {
  const { picture: _picture, camera: _camera, ...rest } = input
  const own = reported.filter((c) => isOwn(c.id) && c.auto !== null)
  return own.length ? { ...rest, camera: Object.fromEntries(own.map((c) => [c.id, { value: c.value, auto: true }])) } : rest
}

/** What the stream window says its cameras let a computer set, read as anything might have sent it. */
export const coerceReported = (raw: unknown): Record<string, CameraControl[]> => {
  const out: Record<string, CameraControl[]> = {}
  if (typeof raw !== 'object' || raw === null) return out
  for (const [key, list] of Object.entries(raw)) {
    if (!/^cam:[\w-]{1,100}$/.test(key) || !Array.isArray(list)) continue
    const controls = list.flatMap((c: Partial<CameraControl> | null): CameraControl[] =>
      c && OWN.some((id) => id === c.id) && typeof c.value === 'number' && Number.isFinite(c.value)
        ? [{ id: c.id as Own, value: clamp01(c.value), text: String(c.text ?? '').slice(0, 20), auto: typeof c.auto === 'boolean' ? c.auto : null }]
        : []
    )
    if (controls.length) out[key] = controls
  }
  return out
}
