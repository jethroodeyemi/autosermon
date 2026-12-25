/**
 * Which disconnected screen a monitor belongs to when it is plugged back in
 * (shared/monitors.ts): by the monitor's name and size, never a stranger's.
 */
import { describe, expect, it } from 'vitest'
import { displayHolding, missingFor, monitorsFor, pixelsOf, sharing } from '../../src/shared/monitors'
import type { DisplayInfo, Output } from '../../src/shared/types'

const screen = (id: string, monitor: Output['monitor']): Output =>
  ({ id, name: id, displayId: 1000, windowed: false, enabled: true, monitor }) as Output

const display = (label: string, width = 1920, height = 1080): DisplayInfo => ({
  id: 7,
  label,
  bounds: { x: 0, y: 0, width, height },
  primary: false,
  scaleFactor: 1
})

describe('a monitor plugged back in', () => {
  const projector = screen('projector', { label: 'EPSON PJ', width: 1920, height: 1080 })
  const foyer = screen('foyer', { label: 'Samsung TV', width: 3840, height: 2160 })
  const stage = screen('stage', { label: 'Samsung TV', width: 1920, height: 1080 })

  it('takes back the screen that was on a monitor of its name and size', () => {
    expect(missingFor([foyer, stage, projector], display('Samsung TV'))?.id).toBe('stage')
    expect(missingFor([foyer, stage, projector], display('Samsung TV', 3840, 2160))?.id).toBe('foyer')
    expect(missingFor([foyer, stage, projector], display('EPSON PJ'))?.id).toBe('projector')
  })

  it('a monitor of the same name at another size is still that screen', () => {
    expect(missingFor([projector, foyer], display('EPSON PJ', 1280, 800))?.id).toBe('projector')
  })

  it('a monitor nobody had takes no one’s screen', () => {
    expect(missingFor([projector, foyer], display('Dell U2419H'))).toBeUndefined()
  })

  it('a screen saved before screens remembered their monitor is taken by the next to arrive', () => {
    const old = screen('old', null)
    expect(missingFor([projector, old], display('Dell U2419H'))?.id).toBe('old')
    // But a monitor that is known goes to its own screen first.
    expect(missingFor([old, projector], display('EPSON PJ'))?.id).toBe('projector')
  })

  it('with nothing disconnected there is nothing to take back', () => {
    expect(missingFor([], display('EPSON PJ'))).toBeUndefined()
  })
})

describe('the monitor a window is on', () => {
  const rect = (x: number, y: number, width: number, height: number) => ({ bounds: { x, y, width, height } })
  const main = { id: 1, ...rect(0, 0, 1920, 1080) }
  const above = { id: 2, ...rect(0, -1080, 1920, 1080) }
  const right = { id: 3, ...rect(1920, 200, 1280, 720) }

  it('tells monitors stacked in a column apart, which the left edge alone cannot', () => {
    expect(displayHolding({ x: 0, y: -1080, width: 1920, height: 1080 }, [main, above])?.id).toBe(2)
    expect(displayHolding({ x: 0, y: 0, width: 1920, height: 1080 }, [main, above])?.id).toBe(1)
  })

  it('reads the centre, so a window half over a neighbour belongs to the one it mostly covers', () => {
    expect(displayHolding({ x: 1500, y: 100, width: 1000, height: 500 }, [main, right])?.id).toBe(3)
    expect(displayHolding({ x: 1000, y: 100, width: 1000, height: 500 }, [main, right])?.id).toBe(1)
  })

  it('a monitor beside another at a different height is told by the height too', () => {
    // x puts this inside the right monitor's columns, but it sits below that monitor.
    expect(displayHolding({ x: 2000, y: 960, width: 400, height: 120 }, [main, right])).toBeNull()
  })

  it('is null when the centre is on no monitor', () => {
    expect(displayHolding({ x: 9000, y: 9000, width: 100, height: 100 }, [main, right])).toBeNull()
  })
})

/*
 * Four monitors, three plugged back in (user, Nov 2026): Windows can hand one
 * of the three the id another had, and that screen's picture went to the
 * wrong monitor. Each screen finds its own by what it remembers.
 */
describe('which monitor each screen is on', () => {
  const at = (id: number, label: string, x: number, width = 1920, height = 1080): DisplayInfo => ({
    id,
    label,
    bounds: { x, y: 0, width, height },
    primary: x === 0,
    scaleFactor: 1
  })
  const pinned = (id: string, displayId: number, monitor: Output['monitor']) => ({ id, displayId, monitor })

  it('follows each monitor, not the id, when a missing one moves the ids along', () => {
    const screens = [
      pinned('projector', 11, { label: 'EPSON PJ', width: 1920, height: 1080, x: 1920, y: 0 }),
      pinned('stage', 12, { label: 'LG TV', width: 1920, height: 1080, x: 3840, y: 0 }),
      pinned('foyer', 13, { label: 'Samsung TV', width: 3840, height: 2160, x: 5760, y: 0 }),
      pinned('back', 14, { label: 'Dell P2419H', width: 1920, height: 1080, x: 9600, y: 0 })
    ]
    // The stage TV is not plugged in: the foyer's TV now has the stage's id, the back monitor the foyer's.
    const now = [at(11, 'EPSON PJ', 1920), at(12, 'Samsung TV', 3840, 3840, 2160), at(13, 'Dell P2419H', 7680)]
    const on = monitorsFor(screens, now)
    expect(Object.fromEntries(on)).toEqual({ projector: 11, stage: null, foyer: 12, back: 13 })
  })

  it('tells monitors of one make and size apart by where they sat', () => {
    const tv = (x: number) => ({ label: 'Generic PnP Monitor', width: 1920, height: 1080, x, y: 0 })
    const screens = [pinned('one', 21, tv(1920)), pinned('two', 22, tv(3840)), pinned('three', 23, tv(5760)), pinned('four', 24, tv(7680))]
    // The second is unplugged; the third and fourth sit where they did but now have the ids 22 and 23.
    const now = [at(21, 'Generic PnP Monitor', 1920), at(22, 'Generic PnP Monitor', 5760), at(23, 'Generic PnP Monitor', 7680)]
    expect(Object.fromEntries(monitorsFor(screens, now))).toEqual({ one: 21, two: null, three: 22, four: 23 })
  })

  it('keeps the monitor its id names when that is still its monitor, at a new resolution too', () => {
    const screens = [pinned('projector', 11, { label: 'EPSON PJ', width: 1920, height: 1080 })]
    expect(monitorsFor(screens, [at(11, 'EPSON PJ', 0, 1280, 800)]).get('projector')).toBe(11)
  })

  it('does not keep an id that now names a stranger’s monitor', () => {
    const screens = [pinned('projector', 11, { label: 'EPSON PJ', width: 1920, height: 1080 })]
    expect(monitorsFor(screens, [at(11, 'Dell P2419H', 0, 2560, 1440)]).get('projector')).toBeNull()
  })

  it('a screen saved before screens remembered their monitor keeps its id', () => {
    expect(monitorsFor([pinned('old', 5, null)], [at(5, 'Anything', 0)]).get('old')).toBe(5)
  })
})

describe('a monitor’s size in pixels', () => {
  it('is worked out from its length in the system’s units and its scaling', () => {
    // 100%, and whole scalings: exact.
    expect(pixelsOf(1920, 1)).toBe(1920)
    expect(pixelsOf(1920, 2)).toBe(3840)
    // 150%: 2560 × 1600 comes as 1707 × 1067, which is 2560.5 × 1600.5.
    expect(pixelsOf(1707, 1.5)).toBe(2560)
    expect(pixelsOf(1067, 1.5)).toBe(1600)
    // 125%: 1920 × 1080 is 1536 × 864.
    expect(pixelsOf(1536, 1.25)).toBe(1920)
    expect(pixelsOf(864, 1.25)).toBe(1080)
    // 175%: 3840 × 2160 is 2194 × 1234.
    expect(pixelsOf(2194, 1.75)).toBe(3840)
    expect(pixelsOf(1234, 1.75)).toBe(2160)
    // No scaling known.
    expect(pixelsOf(1920, 0)).toBe(1920)
  })
})

describe('screens on parts of one monitor', () => {
  const wall = { label: 'LED wall', width: 3840, height: 1080, x: 1920, y: 0 }
  const part = (id: string, n: number, displayId = 1000): Output => ({ ...screen(id, wall), displayId, target: { split: '2x1', part: n } })
  const on = (id: number, m: typeof wall): DisplayInfo => ({ ...display(m.label, m.width, m.height), id, bounds: { x: m.x, y: m.y, width: m.width, height: m.height } })

  it('go to it together when it is plugged back in', () => {
    const placed = monitorsFor([part('left', 0), part('right', 1)], [on(3, { ...wall, label: 'Laptop', width: 1920 }), on(9, wall)])
    expect(placed.get('left')).toBe(9)
    expect(placed.get('right')).toBe(9)
  })

  it('a screen that takes a whole monitor shares it with none', () => {
    const placed = monitorsFor([{ ...part('left', 0), target: null }, part('right', 1)], [on(9, wall)])
    expect([placed.get('left'), placed.get('right')].filter((id) => id === 9)).toHaveLength(1)
    expect(sharing({ ...part('left', 0), target: null })).not.toBe(sharing(part('right', 1)))
    expect(sharing(part('left', 0))).toBe(sharing(part('right', 1)))
  })
})
