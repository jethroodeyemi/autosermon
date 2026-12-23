/**
 * Reading a run sheet's own words.
 *
 * Every name here was written by a church on an order of service, taken from
 * twelve recorded ones. The classifier used to disagree with what the segment
 * actually turned out to be on 57 of the 145 distinct names, and the expensive
 * misses were not exotic: "Choir Ministration" fell through to 'other', so the
 * song follower never ran through the whole of it, and a dozen names beginning
 * "Teaching on", "Seminar" or "Q&A" were not read as preaching.
 *
 * The kind an operator can set is what finally settles a name like "Work as
 * Worship" — a sermon title with a singing word in it, which nothing reading
 * names alone can place. This only has to supply a sensible first guess.
 */
import { describe, expect, it } from 'vitest'
import { segmentKind } from '../../src/main/services/docs/service-plan'
import { OFFERED_SEGMENT_KINDS, SEGMENT_KINDS, SEGMENT_KIND_NAMES, offeredKind, segmentSings, segmentSpeaks } from '../../src/shared/types'

describe('what a session name means', () => {
  it.each([
    ['Choir Ministration', 'praise'],
    ['Congregational Singing', 'praise'],
    ['Opening Worship', 'praise'],
    ['Hymn', 'praise'],
    ['Songs of Praise', 'praise'],
    ['Ministration', 'praise'],
    ['Ministration of the Word', 'word'],
    ['Teaching on Forgiveness', 'word'],
    ['Parenting Seminar (Part 1)', 'word'],
    ['Q&A Session', 'word'],
    ['Panel Discussion on Forgiveness', 'word'],
    ['The WORD', 'word'],
    ['Communion', 'communion'],
    ["Lord's Supper", 'communion'],
    ['Bible Reading', 'reading'],
    ['Scripture Reading', 'reading'],
    ['Testimonies', 'testimony'],
    ['Announcements', 'welcome'],
    ['Offering & Announcements', 'welcome'],
    ['Prophetic Declarations', 'prayer'],
    ['Altar Call', 'prayer'],
    ['Praise & Worship', 'praise'],
    ['Thanksgiving', 'thanksgiving'],
    ['Send-off for a Member', 'specials'],
    ['Baby Dedication', 'specials'],
    ['Benediction', 'closing'],
    ['Youth Word', 'word'],
    ['Word of Welcome', 'welcome'],
    ['Word of Prayer', 'prayer']
  ])('%s is %s', (name, want) => {
    expect(segmentKind(name)).toBe(want)
  })

  /*
   * A prayer that mentions singing is a prayer.
   *
   * Thanksgiving and "congregational" are both singing words, and a singing
   * kind is one the follower hunts songs through — so reading these as singing
   * would put slides up in front of a praying congregation.
   */
  it.each([
    'Prayer of Thanksgiving',
    'Thanksgiving Prayer',
    'Opening Prayer & Thanksgiving',
    'Congregational Prayer',
    'Offering Prayer'
  ])('%s is not a singing item', (name) => {
    expect(segmentSings(segmentKind(name))).toBe(false)
  })

  it('still closes on a closing prayer', () => {
    expect(segmentKind('Closing Prayer')).toBe('closing')
  })

  /*
   * The church's own printed order of service, row for row.
   *
   * Every other name here was collected from recordings; these are the sheet
   * itself, which is what the app is actually handed on a Sunday. "Sunday
   * School" is the one that cannot be read from its name at all: it is
   * teaching, and this church neither streams it nor puts anything on a screen
   * for it, so the right answer is the one only the church knows.
   */
  it.each([
    ["Worker's Prayer Meeting", 'prayer'],
    /*
     * Sunday School is timed and nothing else.
     *
     * It looks like teaching and it is, but this church does not stream it or
     * put anything on a screen for it, so the app has nothing to do in it —
     * and 'other' is exactly that: the clock runs, nothing goes live. A church
     * that does present it sets the kind on the session.
     */
    ['Sunday School', 'other'],
    ['Praise & Worship', 'praise'],
    ['Prayer Session', 'prayer'],
    ['Welcoming, Announcement & Offerings', 'welcome'],
    ['The WORD', 'word'],
    ['Closing Prayers, Pastoral Blessing, Benediction & Closing Songs', 'closing'],
    // The first Sunday of the month, from the thanksgiving sheet's own rows.
    ['Welcoming, Announcement & Offerings, Testimony', 'testimony'],
    ['Our Family Specials: Baby dedication, Marriage, & Birthdays', 'specials'],
    ['Thanksgiving Celebration', 'thanksgiving'],
    // The Wednesday Bible service.
    ['Communion', 'communion'],
    ['Thanksgiving', 'thanksgiving'],
    ['Offering & Thanksgiving', 'thanksgiving']
  ])('the printed sheet: %s is %s', (name, want) => {
    expect(segmentKind(name)).toBe(want)
  })

  it('listens for scripture wherever somebody is speaking', () => {
    for (const name of ['Teaching on Conflict', 'Communion', 'Bible Reading', 'Testimony', 'Altar Call']) {
      expect(segmentSpeaks(segmentKind(name)), name).toBe(true)
    }
    for (const name of ['Offering', 'Announcements', 'Praise & Worship', 'Baby Dedication']) {
      expect(segmentSpeaks(segmentKind(name)), name).toBe(false)
    }
  })
})

describe('the types an operator chooses from', () => {
  it('are the parts most orders of service have, each under its own name', () => {
    const names = OFFERED_SEGMENT_KINDS.map((k) => SEGMENT_KIND_NAMES[k])
    expect(names).toEqual(['Songs', 'Sermon', 'Prayer', 'Scripture reading', 'Communion', 'Announcements', 'Offering', 'Closing', 'Other'])
    expect(new Set(names).size).toBe(names.length)
  })

  it('show every finer kind as the type it belongs under, with its name', () => {
    for (const kind of SEGMENT_KINDS) {
      expect(OFFERED_SEGMENT_KINDS, kind).toContain(offeredKind(kind))
      expect(SEGMENT_KIND_NAMES[kind], kind).toBe(SEGMENT_KIND_NAMES[offeredKind(kind)])
    }
    // A thanksgiving set is sung: it is shown as Songs, and still followed as a song set.
    expect(offeredKind('thanksgiving')).toBe('praise')
    expect(segmentSings(offeredKind('thanksgiving'))).toBe(segmentSings('thanksgiving'))
  })
})
