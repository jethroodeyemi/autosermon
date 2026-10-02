/**
 * Stage objects as ProPresenter's stage editor makes them: a box that can be
 * turned, faded, bordered, shadowed and rounded; shown only while conditions
 * hold; a clock and a timer in the format asked for; and the editor's own
 * moves — restack, reorder, nudge, align, copy — as pure steps on the list.
 *
 * Layouts are a file an operator can edit and a document that can be
 * imported, so every new field is fed junk as well as the real thing, and a
 * layout saved before them has to read exactly as it did.
 */
import { describe, expect, it } from 'vitest'
import { defaultStageLayouts } from '@shared/defaults'
import {
  alignObjects,
  copyObjects,
  formatStageClock,
  formatStageTimer,
  newStageObject,
  nudgeObjects,
  reorderObjects,
  restackObjects,
  stageConditionsHold,
  type StageFacts
} from '@shared/stage'
import { coerceStageLayout } from '../../src/main/services/formats'
import type { StageObject } from '@shared/types'

const layoutWith = (objects: unknown[]): ReturnType<typeof coerceStageLayout> =>
  coerceStageLayout({ id: 'l', name: 'L', background: '#000', objects })

const one = (raw: Record<string, unknown>): StageObject => {
  const read = layoutWith([{ id: 'o', kind: 'current-text', rect: { x: 100, y: 100, w: 400, h: 200 }, ...raw }])
  return read!.objects[0]!
}

describe('the box, read back', () => {
  it('reads a layout saved before these fields exactly as it was', () => {
    for (const l of defaultStageLayouts()) {
      const read = coerceStageLayout(JSON.parse(JSON.stringify(l)))!
      expect(read).toEqual(l)
      for (const o of read.objects) {
        for (const field of ['rotation', 'opacity', 'border', 'boxShadow', 'radius', 'showWhen', 'clock', 'timer']) {
          expect(field in o, `${o.id}.${field}`).toBe(false)
        }
      }
    }
  })

  it('keeps rotation, opacity, border, shadow and corners, in range', () => {
    const o = one({
      rotation: 375.25,
      opacity: 1.7,
      border: { width: 900, color: '#ff0000' },
      boxShadow: { x: 4, y: 9000, blur: -3, color: 'red' },
      radius: 2000
    })
    expect(o.rotation).toBe(15.3)
    expect(o.opacity).toBe(1)
    expect(o.border).toEqual({ width: 200, color: '#ff0000' })
    expect(o.boxShadow).toEqual({ x: 4, y: 500, blur: 0, color: 'red' })
    expect(o.radius).toBe(540)
    expect(one({ opacity: -1 }).opacity).toBe(0)
    expect(one({ rotation: -90 }).rotation).toBe(-90)
  })

  it('takes null as no border and no shadow, and junk as nothing said', () => {
    const off = one({ border: null, boxShadow: null })
    expect(off.border).toBeNull()
    expect(off.boxShadow).toBeNull()
    const junk = one({ rotation: 'ninety', opacity: NaN, border: 'thick', boxShadow: 7, radius: '4' })
    for (const field of ['rotation', 'opacity', 'border', 'boxShadow', 'radius']) expect(field in junk, field).toBe(false)
    // A border with parts missing is filled in rather than dropped.
    expect(one({ border: { color: 7 } }).border).toEqual({ width: 2, color: '#ffffff' })
  })

  it('keeps the conditions that make sense and drops the rest', () => {
    const o = one({
      showWhen: {
        match: 'any',
        conditions: [
          { source: 'message', test: 'has-text' },
          { source: 'timer', test: 'running' },
          // The timer has no words; words do not run.
          { source: 'timer', test: 'has-text' },
          { source: 'notes', test: 'running' },
          { source: 'weather', test: 'has-text' },
          'nonsense'
        ]
      }
    })
    expect(o.showWhen).toEqual({
      match: 'any',
      conditions: [
        { source: 'message', test: 'has-text' },
        { source: 'timer', test: 'running' }
      ]
    })
    // Anything but "any" is "all"; no condition left is no condition.
    expect(one({ showWhen: { match: 'most', conditions: [{ source: 'group', test: 'no-text' }] } }).showWhen?.match).toBe('all')
    expect('showWhen' in one({ showWhen: { match: 'all', conditions: [{ source: 'x', test: 'y' }] } })).toBe(false)
    expect('showWhen' in one({ showWhen: null })).toBe(false)
  })

  it('reads a clock and a timer format on those objects only', () => {
    const [clock, timer, words] = layoutWith([
      { kind: 'clock', clock: { hours: 24, seconds: true } },
      { kind: 'timer', timer: { format: 'hms', showName: false, overrunColor: '#ffaa00' } },
      { kind: 'current-text', clock: { hours: 12 }, timer: { format: 'hms' } }
    ])!.objects
    expect(clock!.clock).toEqual({ hours: 24, seconds: true })
    expect(timer!.timer).toEqual({ format: 'hms', showName: false, overrunColor: '#ffaa00' })
    expect('clock' in words!).toBe(false)
    expect('timer' in words!).toBe(false)
    const [junkClock, junkTimer] = layoutWith([
      { kind: 'clock', clock: { hours: 13, seconds: 'yes' } },
      { kind: 'timer', timer: { format: 'ss', showName: 1, overrunColor: '' } }
    ])!.objects
    expect(junkClock!.clock).toEqual({})
    expect(junkTimer!.timer).toEqual({})
  })

  it('keeps a message box’s flash, off unless it says on, and on no other kind', () => {
    const [on, junk, blank, words] = layoutWith([
      { kind: 'message', flash: { on: true, color: '#00ff00' } },
      { kind: 'message', flash: { on: 'yes', color: 7 } },
      { kind: 'message', flash: { on: true, color: '  ' } },
      { kind: 'current-text', flash: { on: true, color: '#00ff00' } }
    ])!.objects
    expect(on!.flash).toEqual({ on: true, color: '#00ff00' })
    expect(junk!.flash).toEqual({ on: false, color: '#e5484d' })
    expect(blank!.flash).toEqual({ on: true, color: '#e5484d' })
    expect('flash' in words!).toBe(false)
    expect('flash' in one({ kind: 'message' })).toBe(false)
    expect('flash' in one({ kind: 'message', flash: null })).toBe(false)
  })

  it('ships every message box flashing red, and nothing else flashing', () => {
    for (const l of defaultStageLayouts()) {
      for (const o of l.objects) {
        if (o.kind === 'message') expect(o.flash, o.id).toEqual({ on: true, color: '#e5484d' })
        else expect('flash' in o, o.id).toBe(false)
      }
    }
  })

  it('comes back unchanged through a save and a read', () => {
    const read = layoutWith([
      {
        id: 'a',
        kind: 'message',
        rect: { x: 10, y: 20, w: 300, h: 100 },
        rotation: 12,
        opacity: 0.5,
        border: { width: 3, color: '#fff' },
        boxShadow: { x: 1, y: 2, blur: 3, color: '#000' },
        radius: 16,
        showWhen: { match: 'all', conditions: [{ source: 'message', test: 'has-text' }] }
      }
    ])!
    expect(coerceStageLayout(JSON.parse(JSON.stringify(read)))).toEqual(read)
  })
})

describe('shown when', () => {
  const facts = (over: Partial<StageFacts> = {}): StageFacts => ({
    'current-text': '',
    'next-text': '',
    notes: '',
    message: '',
    group: '',
    timerRunning: false,
    ...over
  })

  it('shows an object with no conditions always', () => {
    expect(stageConditionsHold(undefined, facts())).toBe(true)
    expect(stageConditionsHold(null, facts())).toBe(true)
    expect(stageConditionsHold({ match: 'all', conditions: [] }, facts())).toBe(true)
  })

  it('reads words as having text only when there is more than space', () => {
    const when = { match: 'all' as const, conditions: [{ source: 'message' as const, test: 'has-text' as const }] }
    expect(stageConditionsHold(when, facts())).toBe(false)
    expect(stageConditionsHold(when, facts({ message: '   ' }))).toBe(false)
    expect(stageConditionsHold(when, facts({ message: 'Time up' }))).toBe(true)
    const none = { match: 'all' as const, conditions: [{ source: 'current-text' as const, test: 'no-text' as const }] }
    expect(stageConditionsHold(none, facts())).toBe(true)
    expect(stageConditionsHold(none, facts({ 'current-text': 'Amazing grace' }))).toBe(false)
  })

  it('reads the timer as running or not', () => {
    const running = { match: 'all' as const, conditions: [{ source: 'timer' as const, test: 'running' as const }] }
    const stopped = { match: 'all' as const, conditions: [{ source: 'timer' as const, test: 'stopped' as const }] }
    expect(stageConditionsHold(running, facts({ timerRunning: true }))).toBe(true)
    expect(stageConditionsHold(running, facts())).toBe(false)
    expect(stageConditionsHold(stopped, facts())).toBe(true)
  })

  it('needs all of them, or any of them, as the object says', () => {
    const conditions = [
      { source: 'next-text' as const, test: 'has-text' as const },
      { source: 'group' as const, test: 'has-text' as const }
    ]
    const half = facts({ 'next-text': 'Then sings my soul' })
    expect(stageConditionsHold({ match: 'all', conditions }, half)).toBe(false)
    expect(stageConditionsHold({ match: 'any', conditions }, half)).toBe(true)
    expect(stageConditionsHold({ match: 'all', conditions }, { ...half, group: 'Chorus' })).toBe(true)
    expect(stageConditionsHold({ match: 'any', conditions }, facts())).toBe(false)
  })
})

describe('clock and timer formats', () => {
  const at = (h: number, m: number, s: number): Date => new Date(2026, 9, 1, h, m, s)

  it('writes the time in 12 or 24 hours, with seconds when asked', () => {
    expect(formatStageClock(at(9, 5, 7), { hours: 24 })).toBe('09:05')
    expect(formatStageClock(at(21, 5, 7), { hours: 24, seconds: true })).toBe('21:05:07')
    expect(formatStageClock(at(21, 5, 7), { hours: 12 })).toBe('9:05 PM')
    expect(formatStageClock(at(0, 0, 0), { hours: 12, seconds: true })).toBe('12:00:00 AM')
    expect(formatStageClock(at(12, 30, 0), { hours: 12 })).toBe('12:30 PM')
    // Neither said: this computer's own way, which has the minutes in it.
    expect(formatStageClock(at(9, 5, 7))).toMatch(/05/)
  })

  it('counts down as the screens do, or always with hours', () => {
    expect(formatStageTimer(300)).toBe('5:00')
    expect(formatStageTimer(3900)).toBe('1:05:00')
    expect(formatStageTimer(300, 'hms')).toBe('0:05:00')
    expect(formatStageTimer(-65)).toBe('-1:05')
    expect(formatStageTimer(-65, 'hms')).toBe('-0:01:05')
    expect(formatStageTimer(0)).toBe('0:00')
    expect(formatStageTimer(Number.NaN)).toBe('0:00')
  })
})

describe('the editor moves', () => {
  const obj = (id: string, x = 0, y = 0, w = 200, h = 100): StageObject => ({
    ...newStageObject('text'),
    id,
    rect: { x, y, w, h }
  })
  const ids = (list: StageObject[]): string[] => list.map((o) => o.id)
  const list = [obj('a'), obj('b'), obj('c'), obj('d')]

  it('restacks the selection a step or all the way, keeping its own order', () => {
    expect(ids(restackObjects(list, ['b'], 'forward'))).toEqual(['a', 'c', 'b', 'd'])
    expect(ids(restackObjects(list, ['c'], 'backward'))).toEqual(['a', 'c', 'b', 'd'])
    expect(ids(restackObjects(list, ['a', 'c'], 'front'))).toEqual(['b', 'd', 'a', 'c'])
    expect(ids(restackObjects(list, ['b', 'd'], 'back'))).toEqual(['b', 'd', 'a', 'c'])
    // Already at the front, or a pair moving together: nothing jumps over its partner.
    expect(ids(restackObjects(list, ['d'], 'forward'))).toEqual(['a', 'b', 'c', 'd'])
    expect(ids(restackObjects(list, ['b', 'c'], 'forward'))).toEqual(['a', 'd', 'b', 'c'])
    expect(ids(restackObjects(list, ['a'], 'backward'))).toEqual(['a', 'b', 'c', 'd'])
  })

  it('moves one object from a paint position to another, as a drag in the list does', () => {
    expect(ids(reorderObjects(list, 3, 0))).toEqual(['d', 'a', 'b', 'c'])
    expect(ids(reorderObjects(list, 0, 2))).toEqual(['b', 'c', 'a', 'd'])
    expect(ids(reorderObjects(list, 1, 9))).toEqual(['a', 'b', 'c', 'd'])
  })

  it('nudges and aligns the selection, keeping every box on the canvas', () => {
    const moved = nudgeObjects([obj('a', 10, 10), obj('b', 1700, 900)], ['a', 'b'], 100, 100)
    expect(moved.map((o) => [o.rect.x, o.rect.y])).toEqual([
      [110, 110],
      [1720, 980]
    ])
    const two = [obj('a', 50, 50), obj('b', 70, 70)]
    expect(alignObjects(two, ['a'], 'right').map((o) => o.rect.x)).toEqual([1720, 70])
    expect(alignObjects(two, ['a', 'b'], 'center').map((o) => o.rect.x)).toEqual([860, 860])
    expect(alignObjects(two, ['b'], 'middle')[1]!.rect.y).toBe(490)
    expect(alignObjects(two, ['b'], 'bottom')[1]!.rect.y).toBe(980)
    expect(alignObjects(two, ['a'], 'top')[0]!.rect.y).toBe(0)
    expect(alignObjects(two, ['b'], 'left')[1]!.rect.x).toBe(0)
  })

  it('copies with new ids, a step down and right, still on the canvas', () => {
    const [copy, edge] = copyObjects([obj('a', 10, 10), obj('b', 1720, 980)])
    expect(copy!.id).not.toBe('a')
    expect(copy!.rect).toEqual({ x: 50, y: 50, w: 200, h: 100 })
    expect(edge!.rect).toEqual({ x: 1720, y: 980, w: 200, h: 100 })
    expect(copy!.style).toEqual(list[0]!.style)
    expect(copy!.style).not.toBe(list[0]!.style)
  })
})
