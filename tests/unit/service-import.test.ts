/**
 * Importing the documents a church sends before a Sunday.
 *
 * The fixtures are the real thing — one run sheet holding two services, and
 * four choir sheets in two formats — because every hard part of this is a
 * property of real files: a table whose columns are only implied by geometry,
 * a song list with no titles, a sheet that numbers its songs and one that
 * separates them with a blank line.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { docxText } from '../../src/main/services/docs/docx-text'
import { pdfText } from '../../src/main/services/docs/pdf-text'
import {
  looksLikeServicePlan,
  planToSessions,
  readServicePlans,
  segmentKind
} from '../../src/main/services/docs/service-plan'
import { looksLikeSongSheet, songSlides, songbookFromText, splitSongs } from '../../src/main/services/docs/songbook'

const FIXTURES = join(__dirname, 'fixtures')
const read = (name: string): Uint8Array => new Uint8Array(readFileSync(join(FIXTURES, name)))

const orderRows = (): string[][] => pdfText(read('order-of-service.pdf')).rows.flat()

describe('reading a run sheet', () => {
  it('finds both services with every item in order', () => {
    const plans = readServicePlans(orderRows())

    expect(plans).toHaveLength(2)
    expect(plans[0].name).toBe('1st Service')
    expect(plans[1].name).toBe('2nd Service')
    for (const plan of plans) expect(plan.items).toHaveLength(8)

    expect(plans[0].items.map((i) => i.name)).toEqual([
      "Worker's Prayer Meeting",
      'Praise & Worship',
      'Prayer Session',
      'Welcoming, Announcement & Offerings, Testimony',
      'Our Family Specials: Baby dedication, Marriage, & Birthdays',
      'The WORD',
      'Thanksgiving Celebration',
      'Closing Prayers, Pastoral Blessing, Benediction & Closing Songs'
    ])
  })

  it('reads the clock and the length of each item', () => {
    const [first, second] = readServicePlans(orderRows())

    expect(first.items[1]).toMatchObject({ start: '08:00', end: '08:20', minutes: 20 })
    expect(first.items[5]).toMatchObject({ name: 'The WORD', start: '08:50', minutes: 30 })
    // The second service is the same programme against a later clock; getting
    // it wrong would run every timer an hour early.
    expect(second.items[1]).toMatchObject({ start: '10:15', end: '10:35', minutes: 20 })
    expect(second.items[7]).toMatchObject({ start: '11:50', minutes: 10 })
    expect(first.items.reduce((sum, i) => sum + (i.minutes ?? 0), 0)).toBe(120)
  })

  it('separates the item from who is leading it', () => {
    const [first] = readServicePlans(orderRows())

    expect(first.items[0]).toMatchObject({ coordinator: 'Bro Emmanuel Amah', backup: 'Prayer Team' })
    expect(first.items[1].coordinator).toBe("God's True Worshippers Choir")
    // "N/A" is how the sheet writes "nobody" and must not reach the screen.
    expect(first.items[5].backup).toBeUndefined()
  })

  it('picks up the date and the theme', () => {
    const [first] = readServicePlans(orderRows())
    expect(first.date).toBe('2026-09-06')
    expect(first.theme).toContain('Born to Shine')
  })

  it('says what the app should be doing in each segment', () => {
    const [first] = readServicePlans(orderRows())
    expect(first.items.map((i) => i.kind)).toEqual([
      // A workers' prayer meeting before the doors open is still prayer.
      'prayer',
      'praise',
      'prayer',
      // Testimonies are their own part now: somebody is speaking, and what
      // they quote is worth listening for. They used to be filed with the
      // welcome, which is only timed.
      'testimony',
      'specials',
      'word',
      'thanksgiving',
      // Closing prayers and closing songs: the end of the service, not either.
      'closing'
    ])
  })

  it('reads the ambiguous names the way a service runs them', () => {
    expect(segmentKind('Closing Prayers, Pastoral Blessing, Benediction & Closing Songs')).toBe('closing')
    expect(segmentKind('Praise & Worship')).toBe('praise')
    expect(segmentKind('The WORD')).toBe('word')
    expect(segmentKind('Sermon')).toBe('word')
    expect(segmentKind('Thanksgiving Celebration')).toBe('thanksgiving')
    expect(segmentKind('Offering and Tithes')).toBe('offering')
    /*
     * A choir ministration is singing, whatever the sheet calls it.
     *
     * This read as 'other' until real run sheets were counted: across twelve
     * recorded services the follower never once looked for a song through a
     * segment named this way, because 'other' is not a singing kind. Ministering
     * the WORD is preaching and is still read as such.
     */
    expect(segmentKind('Choir Ministration')).toBe('praise')
    expect(segmentKind('Ministration of the Word')).toBe('word')
  })

  it('turns a plan into sessions the timer can run', () => {
    const sessions = planToSessions(readServicePlans(orderRows())[0])

    expect(sessions).toHaveLength(8)
    expect(sessions[1]).toMatchObject({ name: 'Praise & Worship', start: '08:00', duration: 20 * 60, kind: 'praise' })
    expect(sessions[5].duration).toBe(30 * 60)
    expect(sessions.every((s) => s.triggered === false)).toBe(true)
  })

  it('does not mistake a song sheet for a run sheet', () => {
    expect(looksLikeServicePlan(orderRows())).toBe(true)
    expect(looksLikeServicePlan(pdfText(read('thanksgiving-first-service.pdf')).rows.flat())).toBe(false)
    expect(looksLikeServicePlan(pdfText(read('songs-first-service.pdf')).rows.flat())).toBe(false)
  })
})

const LINE_BREAK = String.fromCharCode(10)

describe('reading a choir sheet', () => {
  it('splits a numbered sheet at its numbers', () => {
    const songs = splitSongs(pdfText(read('thanksgiving-first-service.pdf')).text)

    expect(songs.length).toBeGreaterThanOrEqual(8)
    expect(songs[0].title).toContain('Ko soba bire')
    expect(songs[1].title).toContain('Come and see')
    // The heading is not a song.
    expect(songs.some((s) => /1ST SERVICE THANKSGIVING/i.test(s.title))).toBe(false)
    // Every line of a song stays with it.
    expect(songs[0].lines.length).toBeGreaterThanOrEqual(4)
  })

  /*
   * The shape the choir actually sends: a Worship song with no number, then
   * the Praise songs numbered one upward, then Worship again at the bottom.
   *
   * That last heading arrives while the last numbered song is still being
   * collected, and a heading was only dropped when nothing was being
   * collected — true of the headings at the top of a sheet and false of every
   * one after. On the list for the 6th of September the closing worship song
   * was glued onto song six, nineteen lines in one item, with the word
   * "Worship" sitting in the middle of it as line thirteen. An operator gets
   * one item holding two songs and a slide with a section heading on it for a
   * congregation to sing.
   */
  it('ends a song where a heading interrupts a numbered sheet', () => {
    const sheet = [
      'List for 1st Service 6th September, 2026',
      '',
      'Worship',
      'the opening song first line',
      'the opening song second line',
      '',
      'Praise',
      '',
      '1. the first praise song',
      'and its second line',
      '',
      '2. the second praise song',
      'and its second line',
      '',
      '3. the third praise song',
      'and its second line',
      '',
      'Worship',
      'the closing song first line',
      'the closing song second line'
    ].join(LINE_BREAK)

    const songs = splitSongs(sheet)

    expect(songs.map((s) => s.title)).toEqual([
      'the opening song first line',
      'the first praise song',
      'the second praise song',
      'the third praise song',
      'the closing song first line'
    ])
    // No song carries a heading as one of its lyrics.
    expect(songs.flatMap((s) => s.lines).some((l) => /^(?:worship|praise)$/i.test(l.trim()))).toBe(false)
  })

  it('splits an unnumbered sheet at its blank lines', () => {
    const songs = splitSongs(docxText(read('praise-worship.docx')).text)

    expect(songs.length).toBeGreaterThanOrEqual(3)
    expect(songs.some((s) => /Shine Jesus Shine/i.test(s.title))).toBe(true)
    // "Hymn." and "Praise Worship list" head the sheet; neither is a song.
    expect(songs.some((s) => /^Hymn/i.test(s.title))).toBe(false)
  })

  it('cuts a song into slides of two lines', () => {
    const slides = songSlides(['one', 'two', 'three', 'four', 'five'], 2)

    expect(slides).toHaveLength(3)
    expect(slides[0].layers[0]).toMatchObject({ kind: 'text' })
    expect(slides.map((s) => (s.layers[0] as { text: string }).text)).toEqual(['one\ntwo', 'three\nfour', 'five'])
  })

  it('keeps a section label with its lyric and marks the group', () => {
    const slides = songSlides(['Chorus: Shine, Jesus, shine', 'Fill this land'], 2)
    expect(slides[0].group).toBe('Chorus')
    expect((slides[0].layers[0] as { text: string }).text).toContain('Chorus: Shine, Jesus, shine')
  })

  it('builds one library item per song', () => {
    const book = songbookFromText(
      pdfText(read('thanksgiving-first-service.pdf')).text,
      'thanksgiving.pdf',
      2,
      ['Thanksgiving']
    )

    expect(book.warnings).toEqual([])
    expect(book.items.length).toBeGreaterThanOrEqual(8)
    for (const item of book.items) {
      expect(item.kind).toBe('song')
      expect(item.tags).toContain('Thanksgiving')
      expect(item.slides.length).toBeGreaterThan(0)
      // Two lines a slide is what a congregation can read off a wall.
      for (const slide of item.slides) {
        expect((slide.layers[0] as { text: string }).text.split('\n').length).toBeLessThanOrEqual(2)
      }
    }
  })

  it('tells a song sheet from a run sheet', () => {
    expect(looksLikeSongSheet(pdfText(read('thanksgiving-first-service.pdf')).text)).toBe(true)
    expect(looksLikeSongSheet(docxText(read('praise-worship.docx')).text)).toBe(true)
    expect(looksLikeSongSheet(docxText(read('thanksgiving-second-service.docx')).text)).toBe(true)
    expect(looksLikeSongSheet(pdfText(read('order-of-service.pdf')).text)).toBe(false)
  })
})
