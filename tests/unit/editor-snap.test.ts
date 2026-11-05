import { describe, expect, it } from 'vitest'
import { boundsOf, boxBetween, intersects, keepOnPage, snapBox } from '../../src/shared/snap'

const page = { w: 1920, h: 1080 }

describe('snapBox', () => {
  it('snaps a box near the page centre onto it, with a guide across the page', () => {
    // Centre at 955: 5 short of 960.
    const r = snapBox({ x: 855, y: 100, w: 200, h: 100 }, page, [], 8)
    expect(r.dx).toBe(5)
    expect(r.dy).toBe(0)
    expect(r.guides).toContainEqual({ axis: 'x', at: 960, from: 0, to: 1080 })
  })

  it('snaps to the page edges', () => {
    const r = snapBox({ x: 6, y: 1080 - 100 - 4, w: 300, h: 100 }, page, [], 8)
    expect(r.dx).toBe(-6)
    expect(r.dy).toBe(4)
  })

  it('snaps to another object and draws the guide over both', () => {
    const other = { x: 400, y: 600, w: 300, h: 200 }
    // Left edge at 404: 4 past the other's left.
    const r = snapBox({ x: 404, y: 100, w: 150, h: 80 }, page, [other], 8)
    expect(r.dx).toBe(-4)
    expect(r.guides).toContainEqual({ axis: 'x', at: 400, from: 100, to: 800 })
  })

  it('leaves a box alone when nothing is within the threshold', () => {
    const r = snapBox({ x: 300, y: 300, w: 100, h: 100 }, page, [{ x: 600, y: 600, w: 100, h: 100 }], 8)
    expect(r).toEqual({ dx: 0, dy: 0, guides: [] })
  })

  it('takes the nearest line, whichever edge meets it', () => {
    const r = snapBox({ x: 1610, y: 0, w: 300, h: 50 }, page, [], 20)
    // Right edge at 1910: 10 from the page edge; centre and left are far.
    expect(r.dx).toBe(10)
  })

  it('on a resize, snaps only the dragged edge', () => {
    const r = snapBox({ x: 955, y: 0, w: 200, h: 50 }, page, [], 8, {
      left: false,
      right: true,
      top: false,
      bottom: false,
      centre: false
    })
    // The left edge is 5 from the centre line, but it is not the one moving.
    expect(r.dx).toBe(0)
  })
})

describe('keepOnPage', () => {
  it('lets a box hang over the edge but not leave the page', () => {
    expect(keepOnPage({ x: -150, y: 0, w: 200, h: 100 }, page, 40)).toEqual({ dx: 0, dy: 0 })
    expect(keepOnPage({ x: -190, y: 0, w: 200, h: 100 }, page, 40)).toEqual({ dx: 30, dy: 0 })
    expect(keepOnPage({ x: 1900, y: 1070, w: 200, h: 100 }, page, 40)).toEqual({ dx: -20, dy: -30 })
  })
})

describe('marquee helpers', () => {
  it('builds the box between two corners dragged any way', () => {
    expect(boxBetween(500, 400, 100, 100)).toEqual({ x: 100, y: 100, w: 400, h: 300 })
  })
  it('finds what a marquee touches', () => {
    expect(intersects({ x: 0, y: 0, w: 100, h: 100 }, { x: 90, y: 90, w: 50, h: 50 })).toBe(true)
    expect(intersects({ x: 0, y: 0, w: 100, h: 100 }, { x: 120, y: 0, w: 50, h: 50 })).toBe(false)
  })
  it('bounds several boxes', () => {
    expect(boundsOf([{ x: 10, y: 20, w: 30, h: 40 }, { x: 100, y: 0, w: 10, h: 10 }])).toEqual({ x: 10, y: 0, w: 100, h: 60 })
  })
})
