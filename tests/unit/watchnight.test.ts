/**
 * An order of service that runs past midnight.
 *
 * Every time on the sheet was read as a time of day, so a watchnight service
 * printed 23:30, 23:50 and 00:05 had its last item before its first, and at a
 * quarter past midnight the director held that the service had not begun. The
 * suite found it by running across midnight: a sheet moved to "thirty-six
 * minutes ago" at 00:15 lands on the evening before.
 */
import { describe, expect, it } from 'vitest'
import type { Session } from '../../src/shared/types'
import { minutesSince, nowOnSheet, onSheet, SegmentTracker } from '../../src/main/services/director/segments'

const session = (name: string, kind: Session['kind'], start: string): Session =>
  ({ id: name, name, kind, start, duration: 600, triggered: false }) as unknown as Session

const watchnight = (): Session[] => [
  session('Prayer', 'prayer', '23:30'),
  session('Praise', 'praise', '23:50'),
  session('The Word', 'word', '00:05'),
  session('Closing', 'closing', '00:40')
]

const at = (day: number, clock: string): Date => {
  const [h, m] = clock.split(':').map(Number)
  return new Date(2026, 11, day, h, m, 0)
}

describe('the sheet on one line', () => {
  it('puts a time after midnight after the times before it', () => {
    expect(onSheet(watchnight())).toEqual([1410, 1430, 1445, 1480])
  })

  it('reads the clock after midnight as inside a service that began before it', () => {
    expect(nowOnSheet(at(1, '00:10'), 1410)).toBe(1450)
    // But a morning is a morning: 07:00 is before a 09:00 service, not after one.
    expect(nowOnSheet(at(1, '07:00'), 540)).toBe(420)
  })

  it('counts the minutes since a start across midnight, either way', () => {
    expect(minutesSince(at(1, '00:00'), '23:50')).toBe(10)
    expect(minutesSince(at(31, '23:50'), '00:05')).toBe(-15)
    expect(minutesSince(at(1, '09:30'), '09:00')).toBe(30)
  })
})

describe('the director in a watchnight service', () => {
  it('knows at ten past midnight that the Word has begun', () => {
    const tracker = new SegmentTracker(watchnight())
    tracker.advance(1_000_000, at(1, '00:10'))
    expect(tracker.state.kind).toBe('word')
  })

  it('knows before midnight that it is still praise', () => {
    const tracker = new SegmentTracker(watchnight())
    // Opened before the praise's printed time (opened inside it, the screens wait for the room: segments.ts beganInside).
    tracker.advance(1_000_000, at(31, '23:45'))
    tracker.advance(1_600_000, at(31, '23:55'))
    expect(tracker.state.kind).toBe('praise')
  })
})
