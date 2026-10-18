/**
 * The tour's way through its steps: a step whose workspace is switched off in
 * Settings → Features is left out both ways, so Back never lands on one and
 * bounces forwards again.
 */
import { describe, expect, it } from 'vitest'
import type { Settings } from '../../src/shared/types'
import { stepFrom } from '../../src/renderer/src/overlays/ProductTour'

const all: Settings['features'] = { slides: true, timer: true, bible: true, recorder: true, stream: true }

describe('stepFrom', () => {
  it('takes the step itself when its workspace is on, or it has none', () => {
    expect(stepFrom(0, 1, all)).toBe(0)
    expect(stepFrom(3, -1, all)).toBe(3)
    expect(stepFrom(0, 1, undefined)).toBe(0)
  })

  it('leaves out the Bible steps with the Bible workspace off', () => {
    const off = { ...all, bible: false }
    expect(stepFrom(0, 1, off)).toBe(3)
    // Back from the first step shown has nowhere to go.
    expect(stepFrom(2, -1, off)).toBe(-1)
  })

  it('leaves out the Presentation steps with Slides off, either way', () => {
    const off = { ...all, slides: false }
    expect(stepFrom(4, 1, off)).toBe(6)
    expect(stepFrom(5, -1, off)).toBe(3)
  })

  it('answers -1 past either end', () => {
    expect(stepFrom(9, 1, all)).toBe(-1)
    expect(stepFrom(-1, -1, all)).toBe(-1)
  })
})
