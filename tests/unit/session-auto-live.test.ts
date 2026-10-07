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
import { migrateSettings } from '../../src/main/services/settings'
import { defaultSettings } from '../../src/shared/defaults'
import { AUTO_LIVE_KINDS, SCHEDULE_VERSION, inheritedAutoLive } from '../../src/shared/types'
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
    updatedAt: 0,
    version: SCHEDULE_VERSION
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
    const raw = { id: 's', name: 'x', sessions: [{ ...session(), autoLive: 'verse' }], createdAt: 0, updatedAt: 0, version: SCHEDULE_VERSION }
    expect(coerceSchedule(raw)!.sessions[0].autoLive).toBeUndefined()
  })

  it('offers every kind the type allows, once', () => {
    const kinds = AUTO_LIVE_KINDS.map((k) => k.kind)
    expect(new Set(kinds).size).toBe(kinds.length)
    expect(kinds).toEqual(['song', 'verse', 'point', 'application', 'quote', 'summary'])
    for (const entry of AUTO_LIVE_KINDS) {
      expect(entry.label.trim(), `${entry.kind} has no label`).not.toBe('')
      expect(entry.hint.trim(), `${entry.kind} has no hint`).not.toBe('')
    }
  })
})

/*
 * Songs joined the list. Before, a session's own list held back verses and
 * notes and never songs, which went up whatever it said; a list from then
 * keeps its songs, and "Nothing" is now nothing, songs included.
 */
describe('songs, added to what a session allows', () => {
  const old = (sessions: Session[]): Session[] =>
    coerceSchedule(JSON.parse(JSON.stringify({ id: 's', name: 'Before songs', sessions, createdAt: 0, updatedAt: 0 })))!.sessions

  it('keeps songs going up in a list written before Songs could be in it', () => {
    const [out] = old([session({ name: 'Praise & Worship', kind: 'praise', autoLive: ['verse'] })])
    expect(out.autoLive).toEqual(['song', 'verse'])
  })

  it('leaves an old "Nothing" as nothing, and an old inherit as inherit', () => {
    const [quiet, inherit] = old([session({ autoLive: [] }), session({ id: 'sess-2' })])
    expect(quiet.autoLive).toEqual([])
    expect(inherit.autoLive).toBeUndefined()
  })

  it('brings a schedule forward once: a list saved since keeps its songs taken off', () => {
    const [upgraded] = old([session({ autoLive: ['verse'] })])
    const [kept] = roundTrip([{ ...upgraded, autoLive: ['verse'] }])
    expect(kept.autoLive, 'Songs came back after the operator took them off').toEqual(['verse'])
    expect(coerceSchedule({ id: 's', name: 'x', sessions: [], createdAt: 0, updatedAt: 0 })!.version).toBe(SCHEDULE_VERSION)
  })

  it('gives a church’s saved setting Songs, once', () => {
    const before = migrateSettings({ version: 4, bible: { general: { autoLiveKinds: ['verse', 'point'] } } })
    expect(((before.bible as Record<string, unknown>).general as Record<string, unknown>).autoLiveKinds).toEqual(['song', 'verse', 'point'])
    expect(before.version).toBe(defaultSettings().version)
    // As it shipped, never chosen: the new default, songs and verses.
    const shipped = migrateSettings({ version: 4, bible: { general: { autoLiveKinds: ['verse', 'point', 'application', 'quote'] } } })
    expect(((shipped.bible as Record<string, unknown>).general as Record<string, unknown>).autoLiveKinds).toEqual(['song', 'verse'])
    // Taken off since: left off.
    const since = migrateSettings({ version: defaultSettings().version, bible: { general: { autoLiveKinds: ['verse'] } } })
    expect(((since.bible as Record<string, unknown>).general as Record<string, unknown>).autoLiveKinds).toEqual(['verse'])
    expect(defaultSettings().bible.general.autoLiveKinds).toEqual(['song', 'verse'])
  })

  it('shows a singing item its songs, and every other item the rest', () => {
    const church = defaultSettings().bible.general.autoLiveKinds
    expect(inheritedAutoLive('praise', church)).toEqual(['song'])
    expect(inheritedAutoLive('thanksgiving', ['verse'])).toEqual([])
    expect(inheritedAutoLive('word', church)).toEqual(church.filter((k) => k !== 'song'))
  })
})
