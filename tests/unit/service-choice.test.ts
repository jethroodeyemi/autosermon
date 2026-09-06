/**
 * Which service the app runs when somebody presses Run service.
 *
 * The answer has to be "the one on screen". It was "the first one in the
 * library", which for a church that has used the app for a while is whatever
 * they made first — so the director followed last year's songs against a
 * schedule that never said which part of the morning anything was, and did
 * nothing at all, silently, for as long as anybody was willing to wait.
 */
import { describe, expect, it } from 'vitest'
import type { Playlist, Schedule } from '../../src/shared/types'
import { cannotRun, scheduleForPlaylist } from '../../src/renderer/src/lib/service'

const playlist = (id: string, name: string, itemIds: string[]): Playlist => ({
  id,
  name,
  itemIds,
  createdAt: 0,
  updatedAt: 0
})

const schedule = (
  id: string,
  name: string,
  sessions: Array<{ kind?: Schedule['sessions'][number]['kind']; trigger?: string }>
): Schedule => ({
  id,
  name,
  sessions: sessions.map((s, i) => ({
    id: `${id}-${i}`,
    name: `Item ${i}`,
    duration: 600,
    triggered: false,
    ...(s.kind ? { kind: s.kind } : {}),
    triggerItemId: s.trigger ?? null,
    triggerSlideIndex: 0
  })),
  createdAt: 0,
  updatedAt: 0
})

describe('scheduleForPlaylist', () => {
  const first = playlist('pl-1', '1st Service', ['a', 'b', 'c'])
  const second = playlist('pl-2', '2nd Service', ['x', 'y', 'z'])
  const sample = playlist('pl-0', 'Sample Service', ['s1'])

  const firstSched = schedule('sc-1', '1st Service', [{ kind: 'praise', trigger: 'a' }, { kind: 'word' }])
  const secondSched = schedule('sc-2', '2nd Service', [{ kind: 'praise', trigger: 'x' }, { kind: 'word' }])
  const sampleSched = schedule('sc-0', 'Sample', [{}, {}])

  it('finds the order of service that drives a playlist', () => {
    expect(scheduleForPlaylist(first, [sampleSched, firstSched, secondSched])?.id).toBe('sc-1')
    expect(scheduleForPlaylist(second, [sampleSched, firstSched, secondSched])?.id).toBe('sc-2')
  })

  it('does not hand back a schedule for a different service', () => {
    // The commonest real arrangement: two services, same programme, different
    // songs. Picking either at random runs the wrong morning.
    expect(scheduleForPlaylist(sample, [firstSched, secondSched])).toBeNull()
  })

  it('says nothing rather than guessing', () => {
    expect(scheduleForPlaylist(null, [firstSched])).toBeNull()
    expect(scheduleForPlaylist(first, [])).toBeNull()
    // A schedule that triggers nothing belongs to nothing.
    expect(scheduleForPlaylist(first, [sampleSched])).toBeNull()
  })
})

describe('cannotRun', () => {
  const pl = playlist('pl-1', '1st Service', ['a'])
  const good = schedule('sc-1', '1st Service', [{ kind: 'praise', trigger: 'a' }])
  const unclassified = schedule('sc-0', 'Sample', [{}, {}])

  it('is silent when the service can be run', () => {
    expect(cannotRun(pl, good, 12)).toBeNull()
  })

  it('says which thing is missing, in words an operator can act on', () => {
    expect(cannotRun(null, good, 12)).toMatch(/playlist/i)
    expect(cannotRun(pl, null, 12)).toMatch(/no order of service/i)
    // The one that actually happened: a schedule with no segment kinds runs
    // silently and does nothing.
    expect(cannotRun(pl, unclassified, 12)).toMatch(/which part of the service/i)
    expect(cannotRun(pl, good, 0)).toMatch(/no songs/i)
  })

  it('names the thing it is complaining about', () => {
    expect(cannotRun(pl, null, 5)).toContain('1st Service')
    expect(cannotRun(pl, unclassified, 5)).toContain('Sample')
  })
})
