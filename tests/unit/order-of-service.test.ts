/**
 * The church's printed orders of service, as the replay hands them to the app.
 *
 * The sheet is the ground truth for what runs and in what order. An earlier
 * version of the replay built the running order out of the recogniser's
 * segmentation instead and used the sheet only for names, which meant
 * reordering the church's own programme to match whatever had been detected —
 * one thanksgiving Sunday had the birthdays lifted to the end of the morning
 * because that is where a five-minute chunk happened to mention them — and
 * dropping any row nothing was detected for, so a 105-minute order of service
 * arrived as 63 minutes of it.
 *
 * These assertions are the paper. If they fail, either the church changed its
 * programme or something has started rearranging it again.
 */
import { describe, expect, it } from 'vitest'
import { MIDWEEK, SUNDAY, THANKSGIVING, printedSchedule } from '../e2e/sheets'
import { timedBlocks } from '../e2e/blocks'
import { segmentSings, segmentSpeaks } from '../../src/shared/types'

const minutes = (rows: Array<{ minutes: number }>): number => rows.reduce((a, r) => a + r.minutes, 0)
const streamed = (rows: Array<{ minutes: number; streamed?: boolean }>): number =>
  minutes(rows.filter((r) => r.streamed !== false))

describe('the regular Sunday morning service', () => {
  it('is the seven rows on the sheet, in that order', () => {
    expect(SUNDAY.map((r) => r.name)).toEqual([
      "Worker's Prayer Meeting",
      'Sunday School',
      'Praise & Worship',
      'Prayer Session',
      'Welcoming, Announcement & Offerings',
      'The WORD',
      'Closing Prayers, Pastoral Blessing, Benediction & Closing Songs'
    ])
  })

  it('runs 07:45 to 09:30 — 105 minutes, of which 70 are streamed', () => {
    expect(minutes(SUNDAY)).toBe(105)
    // The workers' prayer meeting and Sunday school are timed in house and
    // neither streamed nor put on a screen.
    expect(streamed(SUNDAY)).toBe(70)
  })

  it('keeps the printed lengths', () => {
    expect(SUNDAY.map((r) => r.minutes)).toEqual([15, 20, 20, 10, 5, 30, 5])
  })
})

describe('the first Sunday of the month', () => {
  it('is the eight rows on the sheet, in that order', () => {
    expect(THANKSGIVING.map((r) => r.name)).toEqual([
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

  it('puts the family specials before the WORD, as printed', () => {
    const specials = THANKSGIVING.findIndex((r) => r.kind === 'specials')
    const word = THANKSGIVING.findIndex((r) => r.kind === 'word')
    const thanks = THANKSGIVING.findIndex((r) => r.kind === 'thanksgiving')
    expect(specials).toBeLessThan(word)
    expect(word).toBeLessThan(thanks)
  })

  it('runs 07:45 to 09:45 — 120 minutes, of which 105 are streamed', () => {
    expect(minutes(THANKSGIVING)).toBe(120)
    expect(streamed(THANKSGIVING)).toBe(105)
  })

  it('has no Sunday school', () => {
    expect(THANKSGIVING.some((r) => /sunday school/i.test(r.name))).toBe(false)
  })
})

describe('laying a sheet on the recording', () => {
  it('starts the recording at the first row that is streamed', () => {
    const rows = printedSchedule(SUNDAY)
    expect(rows).toHaveLength(SUNDAY.length)
    const praise = rows.find((r) => r.name === 'Praise & Worship')
    expect(praise?.at, 'the stream does not begin at Praise & Worship').toBe(0)
  })

  it('runs the rows before the camera up to it', () => {
    const rows = printedSchedule(SUNDAY)
    // Sunday school is the twenty minutes before, the prayer meeting the
    // fifteen before that.
    expect(rows[1].at).toBe(-20 * 60)
    expect(rows[0].at).toBe(-35 * 60)
  })

  it('keeps every row, at its printed length, in its printed order', () => {
    for (const sheet of [SUNDAY, THANKSGIVING, MIDWEEK]) {
      const rows = printedSchedule(sheet)
      expect(rows.map((r) => r.name)).toEqual(sheet.map((r) => r.name))
      expect(rows.map((r) => r.minutes)).toEqual(sheet.map((r) => r.minutes))
      for (let i = 1; i < rows.length; i += 1) {
        expect(rows[i].at, `${rows[i].name} does not follow ${rows[i - 1].name}`).toBe(
          rows[i - 1].at + rows[i - 1].minutes * 60
        )
      }
    }
  })
})

describe('what the app will do in each row', () => {
  it('follows the songs through the singing, and listens through the speaking', () => {
    const sings = SUNDAY.filter((r) => segmentSings(r.kind)).map((r) => r.name)
    expect(sings).toEqual(['Praise & Worship'])

    const speaks = SUNDAY.filter((r) => segmentSpeaks(r.kind)).map((r) => r.name)
    expect(speaks).toEqual(["Worker's Prayer Meeting", 'Prayer Session', 'The WORD'])

    // Sunday school is timed and nothing else, which is the church's answer.
    const school = SUNDAY.find((r) => r.name === 'Sunday School')!
    expect(segmentSings(school.kind)).toBe(false)
    expect(segmentSpeaks(school.kind)).toBe(false)
  })
})

describe('a service the church timed by hand', () => {
  it('is the blocks they wrote down', () => {
    const s13 = timedBlocks('s13')!
    expect(s13.blocks.map((b) => b.name)).toEqual([
      'Sunday School',
      'Praise & Worship',
      'Prayer Session',
      'Welcoming, Announcements & Offering',
      'The Word',
      'Closing Prayers, Benediction & Pastoral Blessing'
    ])
    expect(s13.blocks.map((b) => b.at)).toEqual([0, 1229, 2340, 2935, 3241, 5065])
  })

  it('starts where the church still records', () => {
    // Sunday school was streamed when this was recorded and is not any more,
    // so the app would never be given the first twenty and a half minutes.
    expect(timedBlocks('s13')!.from).toBe(1229)
  })

  /*
   * This is the case the printed sheet is measured against.
   *
   * The morning kept to its paper almost exactly, so an app that follows the
   * sheet should be right nearly all of it — and where it is not, the gap is
   * the sheet's rather than the app's.
   */
  it('ran very nearly to its printed lengths', () => {
    const s13 = timedBlocks('s13')!
    const ran = (name: string): number => {
      const i = s13.blocks.findIndex((b) => b.name === name)
      const next = s13.blocks[i + 1]
      return Math.round(((next?.at ?? 5891) - s13.blocks[i].at) / 60)
    }
    const printed = new Map(SUNDAY.map((r) => [r.kind, r.minutes]))
    expect(ran('Prayer Session'), 'the prayer session').toBe(printed.get('prayer'))
    expect(ran('Welcoming, Announcements & Offering'), 'the welcome').toBe(printed.get('welcome'))
    expect(ran('The Word'), 'the sermon').toBe(printed.get('word'))
    // The one that differs, and by which every later block runs early.
    expect(ran('Praise & Worship'), 'the worship').toBe(19)
  })
})
