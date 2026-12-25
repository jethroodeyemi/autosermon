/**
 * The cameras an ATEM controls: what each has said of itself, and one press
 * on its controls.
 *
 * Blackmagic cameras take their settings from the switcher over the same
 * cable as their picture. The switcher passes each on as a category and a
 * parameter with a few numbers (Blackmagic Camera Control protocol), and the
 * library hands them over without keeping them, so they are kept here as
 * they arrive. A control shows once its value has come.
 */
import type { AtemState } from 'atem-connection'
import type { CameraControl, CameraControlId } from '../../../shared/switcher'
import type { StreamSourceKey } from '../../../shared/types'
import { atemKey } from './atem-view'

/** The protocol's number types this uses: a press with nothing in it, and three sizes of number. */
const VOID = 0
const INT8 = 1
const INT16 = 2
const INT32 = 3
/** Fixed point, 11 bits after the point. */
const FIXED = 128

export interface CameraMessage {
  category: number
  parameter: number
  type: number
  numbers: number[]
}

/** What one camera has said: the numbers of each parameter, by "category.parameter". */
export type CameraValues = ReadonlyMap<string, readonly number[]>

const SHUTTERS = [24, 25, 30, 50, 60, 75, 90, 100, 120, 125, 150, 180, 200, 250, 300, 360, 400, 500, 725, 1000, 1450, 2000]

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))
const percent = (n: number): string => `${Math.round(n * 100)}%`
const signed = (n: number): string => `${n > 0 ? '+' : ''}${n}`

interface Control {
  id: CameraControlId
  at: string
  type: number
  /** Where it is, 0 to 1. */
  read(numbers: readonly number[]): number
  /** The parameter's numbers with it somewhere else. */
  write(value: number, numbers: readonly number[]): number[]
  text(numbers: readonly number[]): string
  /** One press on ▲, as a part of its range. */
  step: number
  /** The parameter that has the camera set it itself, once. */
  auto?: string
}

const single = (id: CameraControlId, at: string, auto?: string): Control => ({
  id,
  at,
  type: FIXED,
  read: (n) => clamp01(n[0]),
  write: (v) => [v],
  text: (n) => percent(clamp01(n[0])),
  step: 0.05,
  auto
})

/** One of a parameter's numbers, the others kept as they are. */
const among = (index: number, of: (v: number) => number) => (value: number, numbers: readonly number[]): number[] => numbers.map((n, i) => (i === index ? of(value) : n))

const nearestShutter = (speed: number): number => SHUTTERS.reduce((best, s, i) => (Math.abs(s - speed) < Math.abs(SHUTTERS[best] - speed) ? i : best), 0)

const CONTROLS: readonly Control[] = [
  { id: 'gain', at: '1.13', type: INT8, read: (n) => clamp01((n[0] + 12) / 48), write: (v) => [Math.round((v * 48) / 2) * 2 - 12], text: (n) => `${signed(n[0])} dB`, step: 2 / 48 },
  { id: 'black', at: '8.0', type: FIXED, read: (n) => clamp01(((n[3] ?? 0) + 1) / 2), write: among(3, (v) => v * 2 - 1), text: (n) => signed(Math.round((n[3] ?? 0) * 100)), step: 0.01 },
  single('iris', '0.3', '0.5'),
  {
    id: 'shutter',
    at: '1.12',
    type: INT32,
    read: (n) => nearestShutter(n[0]) / (SHUTTERS.length - 1),
    write: (v) => [SHUTTERS[Math.round(clamp01(v) * (SHUTTERS.length - 1))]],
    text: (n) => `1/${n[0]}`,
    step: 1 / (SHUTTERS.length - 1)
  },
  single('focus', '0.0', '0.1'),
  single('zoom', '0.8'),
  { id: 'whiteBalance', at: '1.2', type: INT16, read: (n) => clamp01((n[0] - 2500) / 7500), write: among(0, (v) => Math.round((2500 + v * 7500) / 50) * 50), text: (n) => `${n[0]} K`, step: 100 / 7500, auto: '1.3' },
  { id: 'tint', at: '1.2', type: INT16, read: (n) => clamp01(((n[1] ?? 0) + 50) / 100), write: among(1, (v) => Math.round(v * 100 - 50)), text: (n) => signed(n[1] ?? 0), step: 0.05 },
  { id: 'contrast', at: '8.4', type: FIXED, read: (n) => clamp01((n[1] ?? 1) / 2), write: among(1, (v) => v * 2), text: (n) => percent(n[1] ?? 1), step: 0.05 },
  { id: 'saturation', at: '8.6', type: FIXED, read: (n) => clamp01((n[1] ?? 1) / 2), write: among(1, (v) => v * 2), text: (n) => percent(n[1] ?? 1), step: 0.05 }
]

/** The controls one camera has, as the panel shows them. */
export const cameraControls = (values: CameraValues): CameraControl[] =>
  CONTROLS.flatMap((c) => {
    const n = values.get(c.at)
    return n && n.length > 0 ? [{ id: c.id, value: c.read(n), text: c.text(n), auto: c.auto ? false : null }] : []
  })

const message = (at: string, type: number, numbers: number[]): CameraMessage => {
  const [category, parameter] = at.split('.').map(Number)
  return { category, parameter, type, numbers }
}

/** What to send a camera for one press; null when it has no such control. */
export const cameraMessage = (values: CameraValues, press: { control: CameraControlId; value?: number; step?: number; auto?: boolean }): CameraMessage | null => {
  const c = CONTROLS.find((x) => x.id === press.control)
  const now = c && values.get(c.at)
  if (!c || !now || now.length === 0) return null
  if (press.auto) return c.auto ? message(c.auto, VOID, []) : null
  const value = press.value ?? (press.step === undefined ? undefined : c.read(now) + press.step * c.step)
  if (value === undefined || !Number.isFinite(value)) return null
  return message(c.at, c.type, c.write(clamp01(value), now))
}

/** The colour corrector back to where it starts. */
export const cameraReset = (): CameraMessage => message('8.7', VOID, [])

/** The cameras of a switcher as they report themselves, by input number. */
export class AtemCameras {
  private readonly values = new Map<number, Map<string, number[]>>()

  /** Takes what the switcher sent; true when any of it was a camera's. */
  take(commands: readonly unknown[]): boolean {
    let any = false
    for (const c of commands) {
      const m = c as { source?: unknown; category?: unknown; parameter?: unknown; properties?: { numberData?: unknown } } | null
      if (!m || typeof m.source !== 'number' || typeof m.category !== 'number' || typeof m.parameter !== 'number') continue
      const numbers = m.properties?.numberData
      if (!Array.isArray(numbers) || numbers.length === 0) continue
      const camera = this.values.get(m.source) ?? new Map<string, number[]>()
      camera.set(`${m.category}.${m.parameter}`, numbers.map(Number))
      this.values.set(m.source, camera)
      any = true
    }
    return any
  }

  of(input: number): CameraValues {
    return this.values.get(input) ?? new Map()
  }

  /** What a press sent is so until the switcher says otherwise: some models do not answer it. */
  put(input: number, m: CameraMessage): void {
    if (m.numbers.length > 0) this.values.get(input)?.set(`${m.category}.${m.parameter}`, m.numbers)
  }

  clear(): void {
    this.values.clear()
  }

  view(state: Pick<AtemState, 'inputs'>): Record<StreamSourceKey, CameraControl[]> {
    const out: Record<StreamSourceKey, CameraControl[]> = {}
    for (const [input, values] of this.values) {
      const controls = state.inputs[input] ? cameraControls(values) : []
      if (controls.length > 0) out[atemKey(input)] = controls
    }
    return out
  }
}
