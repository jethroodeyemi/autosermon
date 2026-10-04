/**
 * Which disconnected screen a monitor belongs to when it is plugged back in
 * (shared/monitors.ts): by the monitor's name and size, never a stranger's.
 */
import { describe, expect, it } from 'vitest'
import { displayHolding, missingFor } from '../../src/shared/monitors'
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
