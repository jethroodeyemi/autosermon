/**
 * The editor's rotation rules: angles kept in (-180, 180], a turned layer's
 * box and hits, and a resize of a turned layer that leaves the opposite
 * corner where it was.
 */
import { describe, expect, it } from 'vitest'
import {
  angleAbout,
  centreOf,
  hitsTurned,
  normaliseAngle,
  resizeTurned,
  rotatePoint,
  snapAngle,
  turnedBounds
} from '../../src/renderer/src/overlays/editor/rotate'

const near = (a: number, b: number): void => expect(Math.abs(a - b)).toBeLessThan(1e-6)

describe('angles', () => {
  it('are kept in (-180, 180]', () => {
    expect(normaliseAngle(0)).toBe(0)
    expect(normaliseAngle(270)).toBe(-90)
    expect(normaliseAngle(-180)).toBe(180)
    expect(normaliseAngle(180)).toBe(180)
    expect(normaliseAngle(725)).toBe(5)
    expect(normaliseAngle(-45.06)).toBe(-45.1)
    expect(normaliseAngle(Number.NaN)).toBe(0)
  })

  it('snap to 15 degrees', () => {
    expect(snapAngle(7)).toBe(0)
    expect(snapAngle(8)).toBe(15)
    expect(snapAngle(-97)).toBe(-90)
  })

  it('are read clockwise from straight up', () => {
    const c = { x: 0, y: 0 }
    near(angleAbout({ x: 0, y: -10 }, c), 0)
    near(angleAbout({ x: 10, y: 0 }, c), 90)
    near(angleAbout({ x: 0, y: 10 }, c), 180)
    near(angleAbout({ x: -10, y: 0 }, c), -90)
  })
})

describe('a turned layer', () => {
  const r = { x: 100, y: 100, w: 200, h: 100 }

  it('turns clockwise about its centre', () => {
    const p = rotatePoint({ x: 300, y: 150 }, centreOf(r), 90)
    near(p.x, 200)
    near(p.y, 250)
  })

  it('covers the upright box of its four corners', () => {
    const b = turnedBounds(r, 90)
    near(b.x, 150)
    near(b.y, 50)
    near(b.w, 100)
    near(b.h, 200)
    expect(turnedBounds(r, 0)).toEqual(r)
  })

  it('is hit where it is drawn, not where its upright rect is', () => {
    // At 90 degrees the box stands on end: (160, 60) is on it, (110, 110) is not.
    expect(hitsTurned({ x: 160, y: 60 }, r, 90)).toBe(true)
    expect(hitsTurned({ x: 110, y: 110 }, r, 90)).toBe(false)
    expect(hitsTurned({ x: 110, y: 110 }, r, 0)).toBe(true)
  })
})

describe('resizing a turned layer', () => {
  // The editor's upright rule for the south-east handle: the far corner follows the pointer.
  const se = (r: { x: number; y: number }) => (p: { x: number; y: number }) => ({ x: r.x, y: r.y, w: p.x - r.x, h: p.y - r.y })

  it('keeps the corner opposite the handle where it was on the slide', () => {
    const r = { x: 100, y: 100, w: 200, h: 100 }
    const deg = 30
    const before = rotatePoint({ x: r.x, y: r.y }, centreOf(r), deg)
    // The pointer where the turned south-east corner of a 300 x 150 box would be.
    const target = rotatePoint({ x: r.x + 300, y: r.y + 150 }, centreOf(r), deg)
    const next = resizeTurned(r, deg, target, { fx: 0, fy: 0 }, se(r))
    near(next.w, 300)
    near(next.h, 150)
    const after = rotatePoint({ x: next.x, y: next.y }, centreOf(next), deg)
    near(after.x, before.x)
    near(after.y, before.y)
  })

  it('is the upright resize when the layer is not turned', () => {
    const r = { x: 100, y: 100, w: 200, h: 100 }
    expect(resizeTurned(r, 0, { x: 400, y: 260 }, { fx: 0, fy: 0 }, se(r))).toEqual({ x: 100, y: 100, w: 300, h: 160 })
  })
})
