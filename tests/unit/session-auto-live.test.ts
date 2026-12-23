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
import { AUTO_LIVE_KINDS, AUTO_LIVE_SETTING_KINDS, SCHEDULE_VERSION, inheritedAutoLive } from '../../src/shared/types'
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
 * A session made with Duplicate kept the original's type through a rename, so
 * a sermon copied from the singing had its verses held back (the church's own
 * order of service, 22 Dec 2026).
 */
describe('the type of a session copied from another', () => {
  const types = (sessions: Array<[string, Session['kind']]>, version = 2): Array<Session['kind']> =>
    coerceSchedule({
      id: 's',
      name: 'Evening',
      sessions: sessions.map(([name, kind], i) => session({ id: `s${i}`, name, kind })),
      createdAt: 0,
      updatedAt: 0,
      version
    })!.sessions.map((s) => s.kind)

  it('comes from its own name, in a schedule from before', () => {
    const copies: Array<[string, Session['kind']]> = [
      ['Youth Praise & Worship', 'praise'],
      ['Youth Prayer', 'praise'],
      ['Youth Word', 'praise'],
      ['Youth Hour', 'praise'],
      ['Youth Closing', 'praise'],
      ['Sermon', 'word']
    ]
    // A name that says nothing keeps what it has.
    expect(types(copies)).toEqual(['praise', 'prayer', 'word', 'praise', 'closing', 'word'])
    // Saved since, a type is one somebody chose.
    expect(types(copies, SCHEDULE_VERSION)).toEqual(['praise', 'praise', 'praise', 'praise', 'praise', 'word'])
  })

  it('is left where it was not copied from the session before it', () => {
    expect(types([['Sermon', 'word'], ['Prayer', 'praise'], ['Work as Worship', 'word']])).toEqual(['word', 'praise', 'word'])
    // Other is how a church has the app do nothing in a part.
    expect(types([['Sunday School', 'other'], ['Prayer', 'other']])).toEqual(['other', 'other'])
  })
})

/*
 * The slides joined the list: a song's in version 2 of a schedule, a talk's
 * in version 3. Before, a session's own list held back verses and notes and
 * never these, which went up whatever it said; a list from then keeps them,
 * and "Nothing" is nothing, slides included.
 */
describe('slides, added to what a session allows', () => {
  const old = (sessions: Session[], version?: number): Session[] =>
    coerceSchedule(JSON.parse(JSON.stringify({ id: 's', name: 'Before', sessions, createdAt: 0, updatedAt: 0, version })))!.sessions

  it('keeps songs going up in a list written before Songs could be in it', () => {
    const [out] = old([session({ name: 'Praise & Worship', kind: 'praise', autoLive: ['verse'] })])
    expect(out.autoLive).toEqual(['song', 'verse'])
  })

  it('keeps a talk’s slides going up in a list from when only songs were in it', () => {
    const [talk, song] = old([session({ kind: 'word', autoLive: ['verse'] }), session({ id: 'sess-2', kind: 'praise', autoLive: ['verse'] })], 2)
    expect(talk.autoLive).toEqual(['song', 'verse'])
    // A singing session's songs could be taken off then, and were.
    expect(song.autoLive).toEqual(['verse'])
  })

  it('leaves an old "Nothing" as nothing, and an old inherit as inherit', () => {
    const [quiet, inherit] = old([session({ autoLive: [] }), session({ id: 'sess-2' })])
    expect(quiet.autoLive).toEqual([])
    expect(inherit.autoLive).toBeUndefined()
  })

  it('brings a schedule forward once: a list saved since keeps its slides taken off', () => {
    const [upgraded] = old([session({ autoLive: ['verse'] })])
    const [kept] = roundTrip([{ ...upgraded, autoLive: ['verse'] }])
    expect(kept.autoLive, 'Slides came back after the operator took them off').toEqual(['verse'])
    expect(coerceSchedule({ id: 's', name: 'x', sessions: [], createdAt: 0, updatedAt: 0 })!.version).toBe(SCHEDULE_VERSION)
  })

  it('takes the slides out of a church’s saved setting, and keeps the rest of it', () => {
    const kinds = (version: number, autoLiveKinds: string[]): unknown => {
      const after = migrateSettings({ version, bible: { general: { autoLiveKinds } } })
      expect(after.version).toBe(defaultSettings().version)
      return ((after.bible as Record<string, unknown>).general as Record<string, unknown>).autoLiveKinds
    }
    expect(kinds(6, ['song', 'verse', 'quote'])).toEqual(['verse', 'quote'])
    expect(kinds(6, ['song'])).toEqual([])
    expect(kinds(4, ['verse', 'point'])).toEqual(['verse', 'point'])
    // As it shipped once, never chosen: the default now, verses alone.
    expect(kinds(4, ['verse', 'point', 'application', 'quote'])).toEqual(['verse'])
    expect(defaultSettings().bible.general.autoLiveKinds).toEqual(['verse'])
    expect(AUTO_LIVE_SETTING_KINDS.map((k) => k.kind)).toEqual(['verse', 'point', 'application', 'quote', 'summary'])
  })

  it('keeps songs no session is linked to off the screens of a church that had taken Songs off', () => {
    const outside = (autoLiveKinds: string[], followOutsideSession: boolean): unknown => {
      const after = migrateSettings({ version: 6, bible: { general: { autoLiveKinds, followOutsideSession } } })
      return ((after.bible as Record<string, unknown>).general as Record<string, unknown>).followOutsideSession
    }
    expect(outside(['verse'], true)).toBe(false)
    expect(outside(['song', 'verse'], true)).toBe(true)
    expect(outside(['verse'], false)).toBe(false)
  })

  it('shows a singing session its slides alone, and every other session what the church allows too', () => {
    const church = defaultSettings().bible.general.autoLiveKinds
    expect(inheritedAutoLive('praise', church)).toEqual(['song'])
    expect(inheritedAutoLive('thanksgiving', ['verse', 'point'])).toEqual(['song'])
    expect(inheritedAutoLive('word', church)).toEqual(['song', 'verse'])
    expect(inheritedAutoLive(undefined, ['song', 'verse', 'point'])).toEqual(['song', 'verse', 'point'])
    expect(inheritedAutoLive('word', [])).toEqual(['song'])
  })
})
