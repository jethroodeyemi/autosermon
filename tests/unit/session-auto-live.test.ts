/**
 * A session's own answer to what may go on the screens by itself.
 *
 * Two answers have to survive everything the app does to a schedule, and they
 * are not the same answer: a session with no list inherits whatever the church
 * allows, and a session with an EMPTY list has been silenced — nothing goes up
 * by itself during it. A testimony is the case that asked for this: the words
 * are written into slides and put up by hand, and a point drawn out of it
 * arriving mid-sentence is worse than a blank screen.
 *
 * Anything that rebuilds a session field by field can flatten one into the
 * other without saying so, which is what these guard.
 */
import { describe, expect, it } from 'vitest'
import { coerceSchedule } from '../../src/main/services/formats'
import { AUTO_LIVE_KINDS } from '../../src/shared/types'
import type { AutoLiveKind, Schedule, Session } from '../../src/shared/types'

const session = (over: Partial<Session> = {}): Session => ({
  id: 'sess-1',
  name: 'Testimonies',
  duration: 600,
  triggered: false,
  ...over
})

const roundTrip = (sessions: Session[]): Session[] => {
  const schedule: Schedule = {
    id: 's',
    name: 'Order of service',
    sessions,
    createdAt: 0,
    updatedAt: 0
  }
  // Through JSON, because that is what the disk and the network do to it.
  return coerceSchedule(JSON.parse(JSON.stringify(schedule)))!.sessions
}

describe('what a session allows on the screens', () => {
  it('keeps a session that was silenced silenced', () => {
    const [out] = roundTrip([session({ autoLive: [] })])
    expect(out.autoLive, 'an empty list came back as "inherit"').toEqual([])
  })

  it('keeps a session that never chose inheriting', () => {
    const [out] = roundTrip([session()])
    expect(out.autoLive, 'a session with no answer was given one').toBeUndefined()
  })

  it('keeps the list a session chose', () => {
    const [out] = roundTrip([session({ autoLive: ['verse'] })])
    expect(out.autoLive).toEqual(['verse'])
  })

  it('drops a kind no version of the app knows', () => {
    const [out] = roundTrip([session({ autoLive: ['verse', 'nonsense' as AutoLiveKind] })])
    expect(out.autoLive).toEqual(['verse'])
  })

  it('ignores an autoLive that is not a list at all', () => {
    const raw = { id: 's', name: 'x', sessions: [{ ...session(), autoLive: 'verse' }], createdAt: 0, updatedAt: 0 }
    expect(coerceSchedule(raw)!.sessions[0].autoLive).toBeUndefined()
  })

  it('offers every kind the type allows, once', () => {
    const kinds = AUTO_LIVE_KINDS.map((k) => k.kind)
    expect(new Set(kinds).size).toBe(kinds.length)
    expect(kinds).toEqual(['verse', 'point', 'application', 'quote', 'summary'])
    for (const entry of AUTO_LIVE_KINDS) {
      expect(entry.label.trim(), `${entry.kind} has no label`).not.toBe('')
      expect(entry.hint.trim(), `${entry.kind} has no hint`).not.toBe('')
    }
  })
})
