/**
 * The Timer's switches, now that the main-process timer owns them.
 *
 *   - dynamic adjustment on a start by hand: what moves, by how much, and what
 *     is left alone (it used to live on the Timer screen alone);
 *   - the switches a window kept in localStorage before the move are carried
 *     over, and rubbish in there is not;
 *   - "From file…" asks for the extension schedules are actually written with.
 */
import { describe, expect, it } from 'vitest'
import type { Session } from '../../src/shared/types'
import { adjustForStart } from '../../src/main/services/timer'
import { DOC_EXTENSIONS } from '../../src/main/services/formats'
import { legacyTimerPatch } from '../../src/renderer/src/lib/timerOptions'
import { SCHEDULE_FILE_EXTENSIONS } from '../../src/renderer/src/lib/scheduleFiles'

const session = (id: string, start: string | undefined, minutes: number): Session => ({
  id,
  name: id,
  start,
  duration: minutes * 60,
  triggered: false
})

const at = (clock: string): number => {
  const [h, m] = clock.split(':').map(Number)
  return h * 60 + m
}

const order = (): Session[] => [
  session('welcome', '10:00', 5),
  session('praise', '10:05', 20),
  session('sermon', '10:25', 40),
  session('close', '11:05', 10)
]

describe('dynamic adjustment on a start by hand', () => {
  it('does nothing with No adjustment, on time, or for a session with no start time', () => {
    expect(adjustForStart(order(), 1, 'none', at('10:09'))).toBeNull()
    expect(adjustForStart(order(), 1, 'shift', at('10:05'))).toBeNull()
    const untimed = [session('a', undefined, 5), session('b', '10:05', 5)]
    expect(adjustForStart(untimed, 0, 'shift', at('10:09'))).toBeNull()
  })

  it('shift moves the started session and every later one by the same minutes', () => {
    const result = adjustForStart(order(), 1, 'shift', at('10:09'))
    expect(result?.sessions.map((s) => s.start)).toEqual(['10:00', '10:09', '10:29', '11:09'])
    expect(result?.sessions.map((s) => s.duration)).toEqual([300, 1200, 2400, 600])
    expect(result?.message).toBe('Shifted 3 sessions by +4 min.')
  })

  it('shift moves them earlier for an early start', () => {
    const result = adjustForStart(order(), 2, 'shift', at('10:20'))
    expect(result?.sessions.map((s) => s.start)).toEqual(['10:00', '10:05', '10:20', '11:00'])
    expect(result?.message).toBe('Shifted 2 sessions by -5 min.')
  })

  it('compress takes a late start out of the sessions after it, never below a minute', () => {
    const result = adjustForStart(order(), 1, 'compress', at('10:15'))
    // 10 minutes late with 50 minutes to come: 40 and 10 become 32 and 8.
    expect(result?.sessions.map((s) => s.duration)).toEqual([300, 1200, 1920, 480])
    expect(result?.sessions.map((s) => s.start)).toEqual(['10:00', '10:15', '10:35', '11:07'])
    expect(result?.message).toBe('Compressed 2 remaining sessions to absorb 10 min.')

    const squeezed = adjustForStart(order(), 1, 'compress', at('11:30'))
    expect(squeezed?.sessions.slice(2).every((s) => s.duration >= 60)).toBe(true)
  })

  it('compress leaves an early start alone', () => {
    expect(adjustForStart(order(), 1, 'compress', at('10:01'))).toBeNull()
  })

  it('reads a start just after midnight as late, not a day early', () => {
    const late = [session('vigil', '23:58', 10), session('after', '00:08', 10)]
    const result = adjustForStart(late, 0, 'shift', at('00:02'))
    expect(result?.sessions.map((s) => s.start)).toEqual(['00:02', '00:12'])
  })
})

describe('switches kept by the Timer screen before they moved', () => {
  it('carries every switch and the adjustment policy over', () => {
    const raw = JSON.stringify({
      autoPlay: true,
      allowOverrun: false,
      useDurations: false,
      triggerOnce: false,
      overrunPolicy: 'shift'
    })
    expect(legacyTimerPatch(raw)).toEqual({
      autoPlay: true,
      allowOverrun: false,
      useDurations: false,
      triggerOnce: false,
      overrunPolicy: 'shift'
    })
  })

  it('drops anything that is not a switch value', () => {
    expect(legacyTimerPatch(JSON.stringify({ autoPlay: 'yes', overrunPolicy: 'panic', mode: 'countto' }))).toEqual(
      {}
    )
    expect(legacyTimerPatch('{not json')).toEqual({})
    expect(legacyTimerPatch(null)).toEqual({})
  })
})

describe('From file…', () => {
  it('offers the extension schedules are written with', () => {
    expect(SCHEDULE_FILE_EXTENSIONS).toContain(DOC_EXTENSIONS.schedule)
    expect(SCHEDULE_FILE_EXTENSIONS).toContain(DOC_EXTENSIONS.service)
  })
})
