/**
 * The camera controls of this computer's switcher
 * (main/services/stream/cameras.ts): the picture's own levels, the zoom, and
 * what a camera says a computer can set on it.
 */
import { describe, expect, it } from 'vitest'
import { coerceReported, inputControls, inputReset, inputWith } from '../../src/main/services/stream/cameras'
import type { CameraControl } from '../../src/shared/switcher'
import type { VideoInput } from '../../src/shared/types'

const input = (over: Partial<VideoInput> = {}): VideoInput => ({ id: 'a', name: 'Pulpit', device: 'USB', resolution: 'auto', frameRate: 30, audioInputId: null, mirror: false, ...over })
const reported: CameraControl[] = [
  { id: 'focus', value: 0.4, text: '40', auto: true },
  { id: 'shutter', value: 0.5, text: '1/50', auto: null }
]

describe('what a camera can be set to', () => {
  it('the levels and zoom of any camera, and what this one reports', () => {
    expect(inputControls(input(), reported).map((c) => [c.id, c.value, c.text, c.auto])).toEqual([
      ['gain', 0.5, '0', null],
      ['black', 0.5, '0', null],
      ['contrast', 0.5, '0', null],
      ['saturation', 0.5, '0', null],
      ['zoom', 0, '1.0×', null],
      ['focus', 0.4, '40', true],
      ['shutter', 0.5, '1/50', null]
    ])
    expect(inputControls(input({ picture: { gain: 0.75, black: 0.45, contrast: 0.5, saturation: 0.5 } })).map((c) => c.text)).toEqual(['+50', '-10', '0', '0', '1.0×'])
  })
})

describe('a press', () => {
  it('moves a level by a step, or to a value, and never past its ends', () => {
    expect(inputWith(input(), [], { control: 'gain', step: 2 })?.picture).toMatchObject({ gain: 0.55, black: 0.5 })
    expect(inputWith(input(), [], { control: 'black', value: 0.2 })?.picture?.black).toBe(0.2)
    expect(inputWith(input(), [], { control: 'gain', step: 100 })?.picture?.gain).toBe(1)
    expect(inputWith(input(), [], { control: 'saturation', value: -3 })?.picture?.saturation).toBe(0)
  })

  it('zoom is the input’s framing', () => {
    const next = inputWith(input(), [], { control: 'zoom', step: 1 })
    expect(next?.framing?.zoom).toBeGreaterThan(1)
    expect(inputControls(next!)[4].value).toBeCloseTo(0.05)
  })

  it('a camera’s own is no longer automatic once set by hand, and is again when asked', () => {
    expect(inputWith(input(), reported, { control: 'focus', step: 1 })?.camera).toEqual({ focus: { value: expect.closeTo(0.425), auto: false } })
    expect(inputWith(input(), reported, { control: 'focus', auto: true })?.camera).toEqual({ focus: { value: 0.4, auto: true } })
  })

  it('there is none for what the camera has not got', () => {
    expect(inputWith(input(), reported, { control: 'whiteBalance', step: 1 })).toBeNull()
    expect(inputWith(input(), reported, { control: 'iris', value: 1 })).toBeNull()
  })
})

describe('reset', () => {
  it('leaves the levels plain and the camera to itself where it can be, the framing alone', () => {
    const set = input({ picture: { gain: 1, black: 0, contrast: 0.5, saturation: 0.5 }, camera: { focus: { value: 0.9, auto: false } }, framing: { zoom: 2, pan: 10, tilt: 0, autoFraming: false } })
    expect(inputReset(set, reported)).toEqual(input({ camera: { focus: { value: 0.4, auto: true } }, framing: set.framing }))
    expect(inputReset(set, [])).toEqual(input({ framing: set.framing }))
  })
})

describe('what the stream window reports', () => {
  it('is kept only where it is whole', () => {
    expect(
      coerceReported({
        'cam:a': [{ id: 'focus', value: 7, text: 40, auto: 'yes' }, { id: 'gain', value: 0.5 }, null, { id: 'shutter', value: 'x' }],
        'cam:b': [],
        slides: [{ id: 'focus', value: 0.5 }],
        'cam:c': 'nothing'
      })
    ).toEqual({ 'cam:a': [{ id: 'focus', value: 1, text: '40', auto: null }] })
    expect(coerceReported(null)).toEqual({})
  })
})
