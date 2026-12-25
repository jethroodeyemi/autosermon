/** A camera's own controls (live/ownControls.ts), from the ranges it says it has. */
import { describe, expect, it } from 'vitest'
import { ownConstraints, ownControls } from '@/live/ownControls'

const caps = {
  focusMode: ['manual', 'continuous'],
  focusDistance: { min: 0, max: 250, step: 5 },
  exposureMode: ['continuous', 'manual'],
  exposureTime: { min: 3, max: 2047, step: 1 },
  whiteBalanceMode: ['continuous', 'manual'],
  colorTemperature: { min: 2000, max: 6500, step: 10 }
}

describe('what a camera has', () => {
  it('is its focus, shutter and white balance, each as it stands', () => {
    const list = ownControls(caps, { focusMode: 'continuous', focusDistance: 125, exposureMode: 'manual', exposureTime: 200, whiteBalanceMode: 'manual', colorTemperature: 5600 })
    expect(list).toEqual([
      { id: 'focus', value: 0.5, text: '50%', auto: true },
      { id: 'shutter', value: expect.closeTo(0.644, 2), text: '1/50', auto: false },
      { id: 'whiteBalance', value: 0.8, text: '5600K', auto: false }
    ])
  })

  it('is nothing for a capture card, and leaves out what cannot be set by hand', () => {
    expect(ownControls({ width: { min: 1, max: 1920 } }, {})).toEqual([])
    expect(ownControls({ ...caps, focusMode: ['continuous'] }, {}).map((c) => c.id)).toEqual(['shutter', 'whiteBalance'])
    // No automatic of its own: nothing to turn on.
    expect(ownControls({ focusDistance: { min: 0, max: 10 } }, { focusDistance: 5 })).toEqual([{ id: 'focus', value: 0.5, text: '50%', auto: null }])
  })
})

describe('what it is asked for', () => {
  it('is each control by hand at a step the camera has, or left to the camera', () => {
    expect(ownConstraints(caps, { focus: { value: 0.51, auto: false }, whiteBalance: { value: 0, auto: true } })).toEqual([
      { focusMode: 'manual', focusDistance: 130 },
      { whiteBalanceMode: 'continuous' }
    ])
    expect(ownConstraints(caps, undefined)).toEqual([])
    expect(ownConstraints({}, { focus: { value: 1, auto: false } })).toEqual([])
  })

  it('goes across a shutter’s range by doublings, and back to where it was', () => {
    for (const value of [0, 0.25, 0.5, 0.9, 1]) {
      const [set] = ownConstraints(caps, { shutter: { value, auto: false } })
      const [now] = ownControls({ exposureMode: ['manual'], exposureTime: caps.exposureTime }, set)
      expect(now.value).toBeCloseTo(value, 1)
    }
    expect(ownConstraints(caps, { shutter: { value: 1, auto: false } })).toEqual([{ exposureMode: 'manual', exposureTime: 2047 }])
  })
})
