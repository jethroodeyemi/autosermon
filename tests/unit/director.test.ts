/**
 * Knowing where the service is, and what to put on the screen there.
 *
 * The schedule under test is the real September 6th run sheet, read out of the
 * real PDF, because the ambiguities are its own: two prayer items twenty
 * minutes apart, a closing item that mentions both prayers and songs, and a
 * praise item and a thanksgiving item that are the same choir doing the same
 * thing at either end of the morning.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pdfText } from '../../src/main/services/docs/pdf-text'
import { planToSessions, readServicePlans } from '../../src/main/services/docs/service-plan'
import {
  MIN_SEGMENT_MS,
  SegmentTracker,
  cueKinds,
  roomIsSinging,
  songAtEntry,
  songIsOnTheScreens,
  sustainsSinging
} from '../../src/main/services/director/segments'
import { prayerPoints, readPoints, samePoint } from '../../src/main/services/director/prayer'

/** The same order of service with its times taken off, for going by ear. */
const untimed = (): ReturnType<typeof planToSessions> =>
  sessions().map((s) => ({ ...s, start: undefined }))

const sessions = (): ReturnType<typeof planToSessions> => {
  const rows = pdfText(new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'order-of-service.pdf')))).rows.flat()
  return planToSessions(readServicePlans(rows)[0])
}

/** 8:05 on the morning of the service, as a wall clock. */
const at = (clock: string): Date => {
  const [h, m] = clock.split(':').map(Number)
  const d = new Date(2026, 8, 6, h, m, 0)
  return d
}

describe('cueKinds', () => {
  it('hears a handover', () => {
    expect(cueKinds('Let us all be upstanding as we go into a time of prayer').map((c) => c.kind)).toContain('prayer')
    expect(cueKinds('Open your bibles with me to Romans chapter eight').map((c) => c.kind)).toContain('word')
    expect(cueKinds('The grace of our Lord Jesus Christ be with you all').map((c) => c.kind)).toContain('closing')
    expect(cueKinds('A very warm welcome to church this morning').map((c) => c.kind)).toContain('welcome')
  })

  it('says nothing about an ordinary sentence', () => {
    expect(cueKinds('and so he went down to the city of Joppa')).toEqual([])
    expect(cueKinds('that is what the Lord has done for us')).toEqual([])
  })
})

describe('SegmentTracker', () => {
  it('starts nowhere', () => {
    const tracker = new SegmentTracker(sessions())
    expect(tracker.state.index).toBe(-1)
    expect(tracker.state.kind).toBe('other')
  })

  it('starts the service when the room starts sounding like it', () => {
    const tracker = new SegmentTracker(sessions())
    const now = 1_000_000

    // The choir is singing: that is praise, which is the second item.
    tracker.observe('praise', 1, now)
    const move = tracker.advance(now, at('08:02'))

    expect(move?.reason).toBe('start')
    expect(tracker.state.kind).toBe('praise')
  })

  /*
   * Joining a service that is already running.
   *
   * The app is not always open before the service is. It gets restarted, or
   * somebody arrives at the desk at twenty past nine, and what has to happen
   * then is that it picks up from where the morning actually is. The old rule
   * took the first item of whatever kind it heard, so arriving during the
   * thanksgiving — a choir, singing — put the service into the Praise &
   * Worship of an hour and a half before, and since it only ever moves
   * forward, it stayed behind for the rest of the morning.
   */
  describe('joining a service already under way', () => {
    it('lands on the thanksgiving, not the praise, when it arrives to singing', () => {
      const tracker = new SegmentTracker(sessions())
      const now = 1_000_000

      tracker.observeSinging(now)
      tracker.advance(now, at('09:25'))

      expect(tracker.state.index).toBe(6)
      expect(tracker.state.kind).toBe('thanksgiving')
    })

    it('lands on the praise when it arrives to singing at five past eight', () => {
      // The same evidence, two hours apart, and the clock is what separates them.
      const tracker = new SegmentTracker(sessions())
      const now = 1_000_000

      tracker.observeSinging(now)
      tracker.advance(now, at('08:05'))

      expect(tracker.state.index).toBe(1)
      expect(tracker.state.kind).toBe('praise')
    })

    it('takes the sheet when it arrives to a quiet room', () => {
      // Nine o'clock and nothing heard yet: a service is in its sermon.
      const tracker = new SegmentTracker(sessions())
      const move = tracker.advance(1_000_000, at('09:00'))

      expect(move?.to).toBe(5)
      expect(tracker.state.kind).toBe('word')
    })

    it('believes the room over the sheet when the service is running late', () => {
      // Half past nine and still preaching, which is an ordinary Sunday.
      const tracker = new SegmentTracker(sessions())
      const now = 1_000_000

      tracker.observe('word', 0.9, now)
      tracker.advance(now, at('09:30'))

      expect(tracker.state.kind).toBe('word')
      expect(tracker.state.index).toBe(5)
    })

    it('tells the two prayer items apart by the time of day', () => {
      const early = new SegmentTracker(sessions())
      early.observe('prayer', 0.9, 1_000_000)
      early.advance(1_000_000, at('07:50'))
      expect(early.state.index).toBe(0)

      const later = new SegmentTracker(sessions())
      later.observe('prayer', 0.9, 1_000_000)
      later.advance(1_000_000, at('08:22'))
      expect(later.state.index).toBe(2)
    })

    it('waits to be told when it is opened nowhere near the service', () => {
      // Two in the afternoon is a rehearsal, and the sheet says nothing useful.
      const tracker = new SegmentTracker(sessions())
      expect(tracker.advance(1_000_000, at('14:00'))).toBeNull()
      expect(tracker.state.index).toBe(-1)
    })
  })

  it('does not move on for one stray cue', () => {
    const tracker = new SegmentTracker(sessions())
    const now = 1_000_000
    tracker.moveTo(1, now, 'start')

    // The worship leader reads a verse mid-set. That is not the sermon.
    tracker.observe('word', 0.7, now)
    expect(tracker.advance(now + 1000, at('08:10'))).toBeNull()
    expect(tracker.state.kind).toBe('praise')
  })

  it('moves on at the printed time', () => {
    const tracker = new SegmentTracker(sessions())
    const now = 1_000_000
    tracker.moveTo(1, now, 'start')

    // Praise runs to 08:20 and the Prayer Session begins there.
    expect(tracker.advance(now + 1000, at('08:19'))).toBeNull()
    const move = tracker.advance(now + 2000, at('08:20'))

    expect(move?.reason).toBe('clock')
    expect(tracker.state.kind).toBe('prayer')
  })

  it('does not move on for what it hears, however clearly', () => {
    /*
     * The rule the operator asked for, and the one a real service needed. A
     * choir ministration during the family specials moved the app into the
     * Thanksgiving Celebration half an hour early, skipping the sermon. What a
     * room sounds like cannot tell four singing items apart; the sheet can.
     */
    const tracker = new SegmentTracker(sessions())
    const now = 1_000_000
    tracker.moveTo(1, now, 'start')

    tracker.observe('prayer', 0.9, now + 1000)
    tracker.observe('prayer', 0.9, now + 20_000)
    tracker.observe('prayer', 0.9, now + 40_000)
    // 08:10, and Praise & Worship runs to 08:20.
    expect(tracker.advance(now + 41_000, at('08:10'))).toBeNull()
    expect(tracker.state.kind).toBe('praise')
  })

  it('does not end a singing item while the room is still singing', () => {
    /*
     * The sheet used to end it, and that was wrong on a real morning. On a
     * thanksgiving Sunday the worship still had more than ten minutes to run
     * when its printed twenty were up; the app moved into the prayer session
     * on the clock while the choir was going, so the words on the screens
     * stopped being the words being sung — and because a prayer item lets
     * notes through, the summariser turned the lyrics into points and put
     * "You take the honor, I just wanna say you'll get the glor." up in front
     * of the congregation.
     *
     * This is the counterpart of the rule above and rests on the same
     * evidence: sustained singing already brings a singing item forward, so it
     * must also hold one open.
     */
    const tracker = new SegmentTracker(sessions())
    const now = 1_000_000
    tracker.moveTo(1, now, 'start')
    tracker.observeSinging(now)

    expect(tracker.advance(now + 1000, at('08:25')), 'the choir was cut off by the clock').toBeNull()
    expect(tracker.state.kind).toBe('praise')
  })

  it('but lets the sheet end it once the singing stops', () => {
    const tracker = new SegmentTracker(sessions())
    const now = 1_000_000
    tracker.moveTo(1, now, 'start')
    tracker.observeSinging(now)
    // Nothing sung for a minute; the room has moved on and so does the sheet.
    expect(tracker.advance(now + 90_000, at('08:25'))?.reason).toBe('clock')
    expect(tracker.state.kind).toBe('prayer')
  })

  it('holds a singing item open while the song on the screens is still being sung', () => {
    /*
     * s16's choir closed on "consuming fire" chanted with gaps, which the gate
     * called 40 of 60 seconds sung — not enough to hold the item — so at its
     * printed end the app entered the sermon with the choir still going and
     * took the song down. The follower was agreeing with it line after line.
     */
    const tracker = new SegmentTracker(sessions())
    const now = 1_000_000
    tracker.moveTo(1, now, 'start')
    tracker.observeSongSung(now)
    expect(tracker.advance(now + 20_000, at('08:25')), 'the last chorus was cut off by the clock').toBeNull()
    expect(tracker.state.kind).toBe('praise')
    // Forty seconds with no line of it sung, and the sheet has its way.
    expect(tracker.advance(now + 60_000, at('08:25'))?.reason).toBe('clock')
    expect(tracker.state.kind).toBe('prayer')
  })

  it('does not let a song sung bring the next singing item in early', () => {
    /*
     * The song hold is only a hold. A choir ministration singing a line of the
     * thanksgiving list must not move the service into the thanksgiving.
     */
    const tracker = new SegmentTracker([
      { id: 'a', name: 'Welcome', start: '08:00', duration: 1200, kind: 'welcome', triggerItemId: null, triggerSlideIndex: null, triggered: false },
      { id: 'b', name: 'Thanksgiving', start: '08:40', duration: 1200, kind: 'thanksgiving', triggerItemId: null, triggerSlideIndex: null, triggered: false }
    ] as ReturnType<typeof planToSessions>)
    let now = 1_000_000
    tracker.moveTo(0, now, 'start')
    for (let i = 0; i < 8; i += 1) {
      tracker.observeSongSung((now += 20_000))
      expect(tracker.advance(now, at('08:10'))).toBeNull()
    }
    expect(tracker.state.kind).toBe('welcome')
  })

  it('does not let a stuck gate freeze the morning', () => {
    /*
     * The hold is bounded. A gate that goes on reporting singing — a band
     * playing under everything, a microphone left open — must not keep a
     * service in its opening item all morning.
     */
    const tracker = new SegmentTracker(sessions())
    let now = 1_000_000
    tracker.moveTo(1, now, 'start')
    let moved: ReturnType<typeof tracker.advance> = null
    for (let minute = 0; minute < 40 && !moved; minute += 1) {
      now += 60_000
      tracker.observeSinging(now)
      moved = tracker.advance(now, at('08:25'))
    }
    expect(moved?.reason, 'singing held the item open for ever').toBe('clock')
  })

  it('ignores the clock outside the morning the sheet describes', () => {
    /*
     * A rehearsal on a Tuesday evening, or an operator setting up at eleven at
     * night. Every item on an eight o'clock sheet is hours overdue, and a clock
     * that believes that walked the whole order of service in five lines —
     * entering a segment clears the evidence that would have argued for
     * staying, so the next line moved it on again.
     */
    const tracker = new SegmentTracker(sessions())
    let now = 1_000_000
    tracker.moveTo(1, now, 'start')

    for (let i = 0; i < 6; i += 1) {
      now += 90_000
      tracker.advance(now, at('23:05'))
    }
    expect(tracker.state.kind, 'the clock raced through the service').toBe('praise')
  })

  it('follows the choir into the thanksgiving before the sheet says so', () => {
    /*
     * The one thing the room is allowed to say on a timed sheet.
     *
     * A choir that starts early used to sing a whole set with nothing on the
     * screens, because the clock alone decided and the clock said the sermon
     * was still running. Replayed against a recorded service, letting
     * sustained singing enter the very next item cut that from four minutes to
     * one. It may only ever step one item: The WORD is item five and the
     * Thanksgiving Celebration is item six.
     */
    const tracker = new SegmentTracker(sessions())
    let now = 1_000_000
    tracker.moveTo(5, now, 'clock') // The WORD, printed 08:50 to 09:20

    for (let i = 0; i < 6; i += 1) tracker.observeSinging((now += 20_000))
    // 09:16 — four minutes before the sheet hands over, as the measured choir was.
    const move = tracker.advance(now, at('09:16'))

    expect(move?.to, 'a choir singing through the sermon was ignored').toBe(6)
    expect(tracker.state.kind).toBe('thanksgiving')
  })

  it('does not take music a quarter of an hour early for the next item', () => {
    /*
     * 27 Sep: a video's soundtrack six minutes before the choir, a keyboard
     * under the blessing seven minutes before Thanksgiving. Singing may bring
     * the next item forward by five minutes, not more.
     */
    const tracker = new SegmentTracker(sessions())
    let now = 1_000_000
    tracker.moveTo(5, now, 'clock') // The WORD, printed 08:50 to 09:20
    for (let i = 0; i < 6; i += 1) tracker.observeSinging((now += 20_000))
    expect(tracker.advance(now, at('09:05'))).toBeNull()
    expect(tracker.state.index).toBe(5)
  })

  it('does follow a choir a quarter of an hour early when the words are the songs', () => {
    // A soundtrack cannot sing the lines of a song on the list; a choir can.
    const tracker = new SegmentTracker(sessions())
    let now = 1_000_000
    tracker.moveTo(5, now, 'clock')
    for (let i = 0; i < 6; i += 1) {
      now += 20_000
      tracker.observeSinging(now)
      tracker.observeLyrics(now)
    }
    expect(tracker.advance(now, at('09:05'))?.to).toBe(6)
  })

  it('stays where the operator put it, whatever the clock and the room say', () => {
    const tracker = new SegmentTracker(sessions())
    let now = 1_000_000
    tracker.moveTo(5, now, 'operator') // The WORD, held by the desk
    // Past the sermon's printed end, with the choir singing: neither moves it.
    for (let i = 0; i < 6; i += 1) tracker.observeSinging((now += 20_000))
    expect(tracker.advance(now, at('09:30'))).toBeNull()
    expect(tracker.heldByOperator).toBe(true)
    expect(tracker.state.index).toBe(5)

    // Handed back, it moves on to where the sheet and the room say.
    tracker.resume()
    const move = tracker.advance(now, at('09:30'))
    expect(move, 'a resumed service did not move on').not.toBeNull()
    expect(tracker.state.index).toBeGreaterThan(5)
  })

  /*
   * The worship item holds itself open while the room sings; what counts as
   * singing decides whether a prayer over a keyboard is taken for it. On 27
   * Sep the gate called about half of every prayer minute sung, the worship
   * item stayed open twenty minutes, and the prayer and the announcements
   * were never entered at all.
   */
  describe('singing, for the order of service', () => {
    /** Past the worship's printed end, a verdict a second, `sung` of every sixty voiced. */
    const playPast = (sung: number): { tracker: SegmentTracker; entered: Array<number | undefined> } => {
      const tracker = new SegmentTracker(sessions())
      const verdicts: Array<{ at: number; voiced: boolean }> = []
      const entered: Array<number | undefined> = []
      let lastVote = -Infinity
      const start = new Date(2026, 8, 6, 8, 15, 0).getTime()
      tracker.moveTo(1, 0, 'clock') // Praise & Worship, printed 08:00 to 08:20
      for (let second = 0; second < 10 * 60; second += 1) {
        const at = second * 1000
        const voiced = second % 60 < sung
        verdicts.push({ at, voiced })
        // As the director sends them: one vote a half minute, and only while the minute is sung.
        if (voiced && at - lastVote >= 30_000 && sustainsSinging(verdicts, at)) {
          lastVote = at
          tracker.observeSinging(at)
        }
        const move = tracker.advance(at, new Date(start + at))
        if (move) entered.push(move.to)
      }
      return { tracker, entered }
    }

    it('does not take a prayer over a keyboard for the worship going on', () => {
      // 08:15 to 08:25 with half of each minute sung: the prayer is entered at 08:20.
      expect(playPast(30).entered).toEqual([2])
    })

    it('still holds the worship open while the choir really is singing', () => {
      expect(playPast(57).entered).toEqual([])
    })

    it('needs half a minute of verdicts before it calls anything sustained', () => {
      const few = Array.from({ length: 20 }, (_, i) => ({ at: i * 1000, voiced: true }))
      expect(sustainsSinging(few, 19_000)).toBe(false)
      const minute = Array.from({ length: 60 }, (_, i) => ({ at: i * 1000, voiced: i % 60 < 45 }))
      expect(sustainsSinging(minute, 59_000)).toBe(true)
      expect(sustainsSinging(minute.map((v, i) => ({ ...v, voiced: i < 38 })), 59_000)).toBe(false)
    })
  })

  /*
   * 27 Sep: the WORD printed to 11:35 and preached to 11:55, its slides
   * moving every few minutes to the last.
   */
  describe('a sermon still being preached from its slides', () => {
    const minute = 60_000
    const clockAt = (hhmm: string): Date => at(hhmm)

    it('stays open past its printed end while its slides are still moving', () => {
      const tracker = new SegmentTracker(sessions())
      tracker.moveTo(5, 0, 'clock') // The WORD, printed 08:50 to 09:20
      // Slides moving every five minutes, to twenty-five minutes over.
      for (let m = 20; m <= 55; m += 5) {
        tracker.observePreaching(m * minute)
        expect(tracker.advance(m * minute, clockAt(`09:${String(m - 10).padStart(2, '0')}`)), `left the sermon at 09:${m - 10}`).toBeNull()
      }
      // Eight minutes after the last slide, the sermon is over: into Thanksgiving, not past it.
      const move = tracker.advance(64 * minute, clockAt('09:54'))
      expect(move, 'held the sermon after its slides had stopped').not.toBeNull()
      expect(move!.to, 'the overrun skipped the item after the sermon').toBe(6)
      // Which then has its printed fifteen minutes before the closing.
      expect(tracker.advance(78 * minute, clockAt('10:08'))).toBeNull()
      expect(tracker.advance(79 * minute + 1_000, clockAt('10:09')), 'the sheet did not move with the overrun').not.toBeNull()
    })

    it('does not hold a sermon whose slides stopped long before its printed end', () => {
      const tracker = new SegmentTracker(sessions())
      tracker.moveTo(5, 0, 'clock')
      tracker.observePreaching(10 * minute) // 09:00
      expect(tracker.advance(31 * minute, clockAt('09:21'))?.to).toBe(6)
    })

    it('lets announcements go at their own pace, not a sermon’s', () => {
      /*
       * 27 Sep: slides every half minute, the last at 10:37, the video at
       * 10:38. Eight quiet minutes, right for a sermon point, held the
       * announcements to 10:45.
       */
      const tracker = new SegmentTracker(sessions())
      tracker.moveTo(3, 0, 'clock') // Welcoming, printed 08:30 to 08:40
      const s = 1_000
      // A slide every thirty seconds from 08:32, the last at 08:37:30.
      for (let at = 120; at <= 450; at += 30) tracker.observePreaching(at * s)
      // At 08:40 the last slide is two and a half minutes old: past this deck's pace, so the clock moves it on.
      expect(tracker.advance(600 * s, atSeconds('08:40:00'))?.to).toBe(4)
    })

    it('lets the singing that follows a sermon end it, and enters the singing it overran', () => {
      /*
       * 27 Sep: the last sermon slides moved at 11:54 and 11:56, during the
       * blessing, and the thanksgiving choir began at 12:06 — still inside
       * the sermon's hold, and with the overrun moving the Thanksgiving's
       * time ten minutes later again.
       */
      // The shape of that morning: the sermon, a spoken item, then the singing.
      const tracker = new SegmentTracker([
        { id: 'w', name: 'The WORD', kind: 'word', start: '08:50', duration: 1800, triggered: false },
        { id: 'b', name: "Father's Blessing", kind: 'other', start: '09:20', duration: 600, triggered: false },
        { id: 't', name: 'Thanksgiving Celebration', kind: 'thanksgiving', start: '09:30', duration: 1200, triggered: false },
        { id: 'c', name: 'Closing', kind: 'closing', start: '09:50', duration: 600, triggered: false }
      ])
      tracker.moveTo(0, 0, 'clock')
      // Slides every six minutes to 09:26, past the sermon's printed end.
      for (let m = 6; m <= 36; m += 6) tracker.observePreaching(m * minute)
      expect(tracker.advance(37 * minute, clockAt('09:27')), 'did not hold a sermon still moving').toBeNull()
      // At 09:28 a choir begins, and keeps on.
      const start = 38 * minute
      const entered: Array<{ to: number; at: number }> = []
      for (let now = start; now < start + 12 * minute; now += 1_000) {
        if ((now - start) % 30_000 === 0) tracker.observeSinging(now)
        const move = tracker.advance(now, new Date(clockAt('09:28').getTime() + (now - start)))
        if (move) entered.push({ to: move.to, at: now - start })
      }
      // Into the thanksgiving within two minutes of the singing: its printed 09:30 had come.
      const thanksgiving = entered.find((e) => e.to === 2)
      expect(thanksgiving, 'the singing did not take the service to the thanksgiving').toBeDefined()
      expect(thanksgiving!.at, 'the thanksgiving waited for the overrun, not the singing').toBeLessThan(2 * minute)
    })

    it('does not carry a sermon slide over into the next item', () => {
      const tracker = new SegmentTracker(sessions())
      tracker.moveTo(5, 0, 'clock')
      tracker.observePreaching(29 * minute)
      tracker.moveTo(6, 30 * minute, 'clock') // Thanksgiving, printed 09:20 to 09:35
      expect(tracker.advance(46 * minute, clockAt('09:36'))?.to).toBe(7)
    })
  })

  /*
   * s01, 3 Oct: The WORD printed to end at 81:25 and preached to 98:00 with no
   * deck the app followed. The clock put the sermon in the Thanksgiving, whose
   * "Nothing" silenced the verses read in it, and scripture went on being read
   * the whole time.
   */
  describe('a sermon preached without slides', () => {
    const minute = 60_000
    /** `m` minutes after 08:50, when The WORD is printed to begin. */
    const word = (m: number): Date => new Date(at('08:50').getTime() + m * minute)
    /** The WORD, printed 08:50 to 09:20, with the Thanksgiving after it; scripture read every five minutes to `until`. */
    const preached = (until: number): SegmentTracker => {
      const tracker = new SegmentTracker(sessions())
      tracker.moveTo(5, 0, 'clock')
      for (let m = 5; m <= until; m += 5) {
        tracker.observe('word', 1, m * minute)
        expect(tracker.advance(m * minute + 1_000, word(m)), `left the sermon ${m} minutes in`).toBeNull()
      }
      return tracker
    }

    it('stays open past its printed end while scripture is still being read, when the singing item is next', () => {
      const tracker = preached(55)
      // Nine minutes after the last reading it is still the sermon...
      expect(tracker.advance(64 * minute, word(64))).toBeNull()
      // ...and ten minutes after it, the Thanksgiving: the item after, not the one the clock has reached.
      expect(tracker.advance(65 * minute + 1_000, word(65))?.to).toBe(6)
      // Which then has its printed fifteen minutes before the closing.
      expect(tracker.advance(79 * minute, word(79))).toBeNull()
      expect(tracker.advance(80 * minute + 1_000, word(80))?.to).toBe(7)
    })

    it('ends when somebody calls the singing item up', () => {
      const tracker = preached(40)
      // s01 at 102:00, the sermon and the altar call over.
      for (const cue of cueKinds("So it's Thanksgiving time. It's Thanksgiving time.")) tracker.observe(cue.kind, cue.weight, 42 * minute)
      expect(tracker.advance(42 * minute + 1_000, word(42))?.to).toBe(6)
    })

    it('ends when the room sings', () => {
      const tracker = preached(40)
      tracker.observeSinging(42 * minute)
      expect(tracker.advance(42 * minute + 1_000, word(42))?.to).toBe(6)
    })

    it('ends on a song’s words where there is no gate to hear the singing', () => {
      const tracker = preached(40)
      tracker.observeLyrics(42 * minute)
      expect(tracker.advance(42 * minute + 1_000, word(42))?.to).toBe(6)
    })

    it('does not hold a sermon whose scripture stopped long before its printed end', () => {
      const tracker = preached(15)
      expect(tracker.advance(30 * minute + 1_000, word(30))?.to).toBe(6)
    })

    it('does not hold it past forty-five minutes over, however long the reading goes on', () => {
      const tracker = preached(70)
      for (let m = 75; m <= 120; m += 5) tracker.observe('word', 1, m * minute)
      // Held from its printed end at 09:20, so given up at 10:05.
      expect(tracker.advance(74 * minute, word(74))).toBeNull()
      expect(tracker.advance(75 * minute + 1_000, word(75))?.to).toBe(6)
    })

    it('does not hold a sermon before a spoken item', () => {
      /*
       * The counter-case. Nothing ends the hold there: s12's communion reads
       * John 6 and 1 Corinthians 11, and held on its readings that sermon kept
       * the whole communion and the closing.
       */
      const tracker = new SegmentTracker([
        { id: 'w', name: 'The WORD', kind: 'word', start: '08:50', duration: 2100, triggered: false },
        { id: 'c', name: 'Communion', kind: 'communion', start: '09:25', duration: 600, triggered: false },
        { id: 'z', name: 'Closing Prayers and Benediction', kind: 'closing', start: '09:35', duration: 300, triggered: false }
      ])
      tracker.moveTo(0, 0, 'clock')
      for (let m = 5; m <= 35; m += 5) tracker.observe('word', 1, m * minute)
      expect(tracker.advance(35 * minute + 1_000, word(35))?.to).toBe(1)
    })

    it('holds a sermon before an item of no known kind, and the singing after it still comes in', () => {
      // This church's thanksgiving sheet: The WORD, Father's Blessing, Thanksgiving Celebration.
      const tracker = new SegmentTracker([
        { id: 'w', name: 'The WORD', kind: 'word', start: '08:50', duration: 1800, triggered: false },
        { id: 'f', name: "Father's Blessing", kind: 'other', start: '09:20', duration: 600, triggered: false },
        { id: 't', name: 'Thanksgiving Celebration', kind: 'thanksgiving', start: '09:30', duration: 1200, triggered: false },
        { id: 'c', name: 'Closing Prayers', kind: 'closing', start: '09:50', duration: 600, triggered: false }
      ])
      tracker.moveTo(0, 0, 'clock')
      for (let m = 5; m <= 45; m += 5) {
        tracker.observe('word', 1, m * minute)
        expect(tracker.advance(m * minute + 1_000, word(m)), `left the sermon ${m} minutes in`).toBeNull()
      }
      // Ten minutes after the last reading: the blessing, not the Thanksgiving the clock has reached.
      expect(tracker.advance(54 * minute, word(54))).toBeNull()
      expect(tracker.advance(55 * minute + 1_000, word(55))?.to).toBe(1)
      // And the choir brings the Thanksgiving in.
      for (let i = 0; i < 6; i += 1) tracker.observeSinging(56 * minute + i * 20_000)
      expect(tracker.advance(57 * minute + 41_000, word(57))?.to).toBe(2)
    })
  })

  /** A time of day with seconds, for a hold that ends mid-minute. */
  const atSeconds = (clock: string): Date => {
    const [h, m, s] = clock.split(':').map(Number)
    return new Date(2026, 8, 6, h, m, s)
  }

  /*
   * 27 Sep, replayed: the desk brought the prayer in early and the app never
   * moved on its own again. The item chosen keeps its printed length from the
   * click, and the sheet goes on from there without another.
   */
  it('keeps an item chosen early for its printed length, then goes on by itself', () => {
    const tracker = new SegmentTracker(sessions())
    let now = 1_000_000
    tracker.moveTo(1, now, 'clock') // Praise & Worship, printed 08:00 to 08:20
    const clicked = now
    // At 08:17 the desk takes the service into the Prayer Session, printed for ten minutes.
    tracker.moveTo(2, now, 'operator', atSeconds('08:17:00'))
    expect(tracker.heldByOperator).toBe(true)

    now = clicked + 9 * 60_000 + 59_000
    expect(tracker.advance(now, atSeconds('08:26:59')), 'left the item chosen before its ten minutes').toBeNull()

    // Ten minutes on, the welcome: at 08:27, three minutes before the paper said, because the prayer was.
    now = clicked + 10 * 60_000 + 1_000
    expect(tracker.advance(now, atSeconds('08:27:01'))?.to).toBe(3)
    expect(tracker.heldByOperator).toBe(false)
    // And the rest of the sheet keeps that step: the family specials ten minutes after that.
    now += 9 * 60_000
    expect(tracker.advance(now, atSeconds('08:36:01'))).toBeNull()
    now += 60_000
    expect(tracker.advance(now, atSeconds('08:37:01'))?.to).toBe(4)
  })

  it('keeps an item gone back to, and then goes on from it rather than jumping to the clock', () => {
    const tracker = new SegmentTracker(sessions())
    let now = 1_000_000
    tracker.moveTo(6, now, 'clock') // Thanksgiving, printed 09:20
    const clicked = now
    // The sermon overran: at 09:25 the desk goes back to The WORD, printed for thirty minutes.
    tracker.moveTo(5, now, 'operator', atSeconds('09:25:00'))
    now = clicked + 20 * 60_000
    expect(tracker.advance(now, atSeconds('09:45:00'))).toBeNull()
    // Thirty minutes after the click, Thanksgiving — not the closing the printed 09:55 would say.
    now = clicked + 30 * 60_000 + 1_000
    expect(tracker.advance(now, atSeconds('09:55:01'))?.to).toBe(6)
  })

  it('starts a service again on its printed times, whatever the last one ran to', () => {
    const tracker = new SegmentTracker(sessions())
    tracker.moveTo(1, 0, 'clock')
    tracker.moveTo(2, 0, 'operator', atSeconds('08:17:00'))
    tracker.reset()
    // 08:28 on the paper is the prayer, not the welcome the desk's early move would make it.
    expect(tracker.advance(1_000, atSeconds('08:28:00'))?.to).toBe(2)
  })

  it('goes back to the times as printed when the service is handed back', () => {
    const tracker = new SegmentTracker(sessions())
    const now = 1_000_000
    tracker.moveTo(1, now, 'clock')
    tracker.moveTo(2, now, 'operator', atSeconds('08:17:00'))
    tracker.resume()
    // 08:28 is still the prayer on the paper, whatever the desk did earlier.
    expect(tracker.advance(now + 60_000, atSeconds('08:28:00'))).toBeNull()
    expect(tracker.advance(now + 180_000, atSeconds('08:30:01'))?.to).toBe(3)
  })

  it('stays in the family specials while a choir ministers in them', () => {
    /*
     * Exactly what went wrong on a Sunday. During Our Family Specials the
     * choir sang, and the app took that as the Thanksgiving Celebration — half
     * an hour early, over the top of the sermon that had not happened yet.
     */
    const tracker = new SegmentTracker(sessions())
    let now = 1_000_000
    tracker.moveTo(4, now, 'clock') // Our Family Specials, 08:40 to 08:50

    for (let i = 0; i < 8; i += 1) {
      tracker.observeSinging((now += 20_000))
      expect(tracker.advance(now, at('08:45')), 'singing moved the service on').toBeNull()
    }
    expect(tracker.state.kind).toBe('specials')
  })

  it('is not still in the announcements three minutes after they ended', () => {
    /*
     * The other half of the same Sunday: at 10:58 the app was still showing
     * the welcome that the sheet had ended at 10:55, because leaving an item
     * needed four minutes of grace on top of its printed end and silence with
     * it.
     */
    const tracker = new SegmentTracker(sessions())
    const now = 1_000_000
    tracker.moveTo(3, now, 'clock') // Welcoming, 08:30 to 08:40

    const move = tracker.advance(now + 1000, at('08:41'))
    expect(move?.reason).toBe('clock')
    expect(tracker.state.kind).toBe('specials')
  })

  it('goes straight to the item the sheet says, without walking there', () => {
    /*
     * An operator who starts the app at nine gets the sermon, not praise and
     * then a minute of prayer and then the announcements. There is no minimum
     * time in a segment any more, because there is nothing to protect against:
     * the clock moves once per printed time and never twice for one.
     */
    const tracker = new SegmentTracker(sessions())
    const now = 1_000_000
    tracker.moveTo(1, now, 'start')

    const move = tracker.advance(now + 4000, at('09:00'))
    expect(move?.reason).toBe('clock')
    expect(tracker.state.kind, 'it did not go straight to the sermon').toBe('word')
  })

  it('reaches the sermon without being walked through every item first', () => {
    /*
     * What happened over ninety minutes of a real service.
     *
     * The tracker entered praise twenty seconds in and was still in praise at
     * the benediction — 7% of the morning placed correctly. The sermon had
     * announced itself six times, six chapters and verses read aloud, and none
     * of it could be acted on: The WORD is the sixth item and only the third
     * was ever considered.
     */
    const all = sessions()
    const tracker = new SegmentTracker(all)
    let clock = 1_000_000
    tracker.moveTo(1, clock, 'start')

    // Scripture, twice over a minute, which is what a sermon sounds like. One
    // reference is a quotation; two, a minute apart, is an exposition.
    tracker.observe('word', 1, (clock += 30_000))
    tracker.observe('word', 1, (clock += 30_000))
    const move = tracker.advance(clock, at('09:00'))

    expect(move, 'it could not reach the sermon at all').toBeTruthy()
    expect(all[move!.to].name).toBe('The WORD')
    expect(tracker.state.kind).toBe('word')
  })

  it('does not skip ahead on one stray cue', () => {
    const tracker = new SegmentTracker(sessions())
    const now = 1_000_000
    tracker.moveTo(1, now, 'start')

    // The worship leader reads a verse mid-set. Being able to look ahead must
    // not mean leaping to the sermon because somebody quoted one.
    tracker.observe('praise', 1, now)
    tracker.observe('word', 0.7, now + 1000)
    expect(tracker.advance(now + 2000, at('08:10'))).toBeNull()
    expect(tracker.state.kind).toBe('praise')
  })

  it('forgets evidence when it moves', () => {
    const tracker = new SegmentTracker(sessions())
    const now = 1_000_000
    tracker.observe('praise', 1, now)
    tracker.moveTo(1, now, 'start')
    // The praise evidence belonged to getting here, not to staying.
    expect(tracker.confidence(now)).toBe(0)
  })

  it('runs the whole morning in order', () => {
    const all = sessions()
    const tracker = new SegmentTracker(all)
    let clock = 1_000_000
    const visited: string[] = []

    for (let i = 0; i < all.length; i += 1) {
      const kind = all[i].kind ?? 'other'
      // Two independent cues for the next thing, which is what a handover
      // sounds like.
      tracker.observe(kind, 0.9, clock)
      tracker.observe(kind, 0.9, clock + 20_000)
      // The wall clock keeps up with the sheet: this is a service running to
      // time, which is the only condition under which two cues should move it.
      const move = tracker.advance(clock + 21_000, at(all[i].start ?? '08:00'))
      if (move) visited.push(all[move.to].name)
      clock += 60_000
    }

    expect(visited[0]).toBe("Worker's Prayer Meeting")
    expect(visited).toContain('The WORD')
    expect(visited).toContain('Thanksgiving Celebration')
    // It never went backwards.
    const order = visited.map((name) => all.findIndex((s) => s.name === name))
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })
})

describe('songIsOnTheScreens', () => {
  const MEMORY = 20_000

  it('is false where the sheet says singing but nothing is up', () => {
    /*
     * What verses and notes are held back on, and the reason it is not
     * `roomIsSinging`. A printed twenty-minute praise row covers the prayer
     * that opens it and the gaps between songs; holding scripture back
     * through all of it protects a blank screen at the cost of the reading.
     *
     * Measured over fourteen recorded services: twenty-five of four hundred
     * and ninety-six references are read inside a segment the truth calls
     * praise. A midweek service made it total — its sheet opens on a praise
     * row, the room prays through the first fourteen minutes, and every
     * reference read in that prayer was found and none was shown.
     */
    expect(songIsOnTheScreens(false, 0, MEMORY)).toBe(false)
    expect(songIsOnTheScreens(false, 1_000_000, MEMORY)).toBe(false)
  })

  it('is true while a song is up and still being agreed with', () => {
    expect(songIsOnTheScreens(true, 0, MEMORY)).toBe(true)
    expect(songIsOnTheScreens(true, MEMORY - 1, MEMORY)).toBe(true)
  })

  it('lets go once nothing has agreed with what is up', () => {
    expect(songIsOnTheScreens(true, MEMORY, MEMORY)).toBe(false)
  })
})

describe('roomIsSinging', () => {
  const MEMORY = 20_000

  it('is false through a sermon, however the gate hears the preacher', () => {
    /*
     * The bug this exists for. The gate marks amplified preaching `voiced`,
     * and when that verdict decided this flag, one window every twenty
     * seconds silenced a thirty-minute sermon: one verse and nine notes,
     * while Matthew 21:22, Mark 11:24-25 and Mark 9:23-24 were read aloud and
     * transcribed correctly.
     */
    expect(roomIsSinging('word', false, 0, MEMORY)).toBe(false)
    expect(roomIsSinging('word', false, 1_000_000, MEMORY)).toBe(false)
  })

  it('is true through an item the church printed as singing', () => {
    expect(roomIsSinging('praise', false, 1_000_000, MEMORY)).toBe(true)
    expect(roomIsSinging('thanksgiving', false, 1_000_000, MEMORY)).toBe(true)
  })

  it('is true while a song is actually on the screens, whatever the item', () => {
    // A choir sings through the prayer session; the words up are a song's.
    expect(roomIsSinging('prayer', true, 5_000, MEMORY)).toBe(true)
    // And stops being true once that song has gone quiet.
    expect(roomIsSinging('prayer', true, MEMORY + 1, MEMORY)).toBe(false)
    expect(roomIsSinging('prayer', false, 0, MEMORY)).toBe(false)
  })

  it('says nothing is singing before the service has a kind', () => {
    expect(roomIsSinging(null, false, 0, MEMORY)).toBe(false)
  })
})

describe('songAtEntry', () => {
  it('keeps a song still being sung when only the clock moved', () => {
    // s01, 3 Oct: the clock entered the announcements at 31:26 with My Everything confirmed a second before.
    expect(songAtEntry('testimony', 'clock', true, true)).toBe('keep')
    expect(songAtEntry('word', 'clock', true, true)).toBe('keep')
    expect(songAtEntry('thanksgiving', 'clock', true, true)).toBe('keep')
  })

  it('takes the song down once its singing has stopped', () => {
    // s14 at 19:35, 33 s after the last line agreeing with the song up, into the Prayer Session.
    expect(songAtEntry('prayer', 'clock', true, false)).toBe('clear')
  })

  it('takes the song down when the part was heard or chosen to change', () => {
    expect(songAtEntry('prayer', 'cue', true, true)).toBe('clear')
    expect(songAtEntry('word', 'operator', true, true)).toBe('clear')
  })

  it('leaves the slide of a singing item for the follower to find its place again', () => {
    expect(songAtEntry('praise', 'operator', true, true)).toBe('slide')
    expect(songAtEntry('thanksgiving', 'clock', true, false)).toBe('slide')
  })

  it('clears whatever else is up', () => {
    expect(songAtEntry('praise', 'clock', false, false)).toBe('clear')
    expect(songAtEntry('word', 'clock', false, true)).toBe('clear')
  })
})

describe('prayerPoints', () => {
  it('finds a petition', () => {
    expect(prayerPoints('Father we ask that you would heal every sick body in this place')).toEqual([
      'Father we ask that you would heal every sick body in this place'
    ])
    expect(prayerPoints('Lord let your fire fall on this congregation this morning')).toHaveLength(1)
  })

  it('ignores instruction to the room', () => {
    expect(prayerPoints('Let us all stand to our feet')).toEqual([])
    expect(prayerPoints('Please open your bibles and turn with me')).toEqual([])
    expect(prayerPoints('Everybody lift your hands and say after me')).toEqual([])
  })

  it('ignores the room answering', () => {
    expect(prayerPoints('Amen')).toEqual([])
    expect(prayerPoints('Hallelujah!')).toEqual([])
    expect(prayerPoints('Thank you Jesus')).toEqual([])
  })

  it('cuts a run-on prayer into its petitions', () => {
    const heard =
      'Father we thank you for this morning. Lord we ask that you would provide for every family here. ' +
      'God we pray that you would protect our children this week.'
    expect(prayerPoints(heard).length).toBeGreaterThanOrEqual(2)
  })

  it('drops anything too long to read off a wall', () => {
    const rambling = `Father we ask ${'and again '.repeat(20)} that you would help us`
    expect(prayerPoints(rambling)).toEqual([])
  })
})

describe('readPoints', () => {
  it('takes the model at its word when the word is usable', () => {
    expect(readPoints({ points: ['Pray for healing over every sick body', 'Thank God for His faithfulness'] })).toEqual([
      'Pray for healing over every sick body',
      'Thank God for His faithfulness'
    ])
  })

  it('drops what will not fit on a screen', () => {
    expect(readPoints({ points: ['Pray', `Pray ${'for everything '.repeat(12)}`] })).toEqual([])
  })

  it('survives a model that answers with nonsense', () => {
    expect(readPoints(null)).toEqual([])
    expect(readPoints({ points: 'not a list' })).toEqual([])
    expect(readPoints({})).toEqual([])
  })

  it('does not repeat itself', () => {
    expect(
      readPoints({ points: ['Pray for healing over the sick', 'Pray for healing over the sick people'] })
    ).toHaveLength(1)
  })
})

describe('samePoint', () => {
  it('sees through a rewording of one petition', () => {
    expect(samePoint('Pray for healing over the sick', 'Ask God for healing over the sick')).toBe(true)
    expect(samePoint('Thank God for His faithfulness', 'Thank God for His faithfulness this year')).toBe(true)
  })

  it('keeps two different petitions apart', () => {
    expect(samePoint('Pray for healing over the sick', 'Pray for the nation and its leaders')).toBe(false)
  })
})

/*
 * Cues counted once, from the words that are new.
 *
 * A transcript line grows: the recogniser hands back the whole paragraph again
 * each time it extends it. Counting it whole votes for everything in it once
 * per growth, and two votes clear any bar this system has.
 */
describe('a phrase counted once', () => {
  it('does not move the service because a sermon mentioned it', () => {
    const tracker = new SegmentTracker(sessions())
    let clock = 1_000_000
    tracker.moveTo(5, clock, 'cue') // The WORD

    // Exactly what a preacher said thirty-five minutes into a real sermon.
    const said = 'Always be thankful to God for all past victories. Live a life of Thanksgiving.'
    for (const cue of cueKinds(said)) tracker.observe(cue.kind, cue.weight, (clock += 1000))

    expect(tracker.advance(clock, at('09:00')), 'a sermon aside moved the service on').toBeNull()
    expect(tracker.state.kind).toBe('word')
  })

  it('moves when the choir is actually called up, on a sheet with no times', () => {
    const tracker = new SegmentTracker(untimed())
    let clock = 1_000_000
    tracker.moveTo(5, clock, 'cue')

    // What this church actually says at the handover.
    const handover = 'Amen. As I call on the choir to come, it is our thanksgiving.'
    const cues = cueKinds(handover)
    expect(cues.map((c) => c.kind), 'the real handover was not recognised').toContain('thanksgiving')
    for (const cue of cues) tracker.observe(cue.kind, cue.weight, (clock += 1000))

    /*
     * And then the choir sings, which is what follows a handover.
     *
     * Sung audio is evidence for the singing item the service is heading for,
     * not the one it happens to be in — voting for praise here would argue for
     * an item three quarters of an hour in the past.
     */
    expect(tracker.singingKind(), 'singing argued for the wrong item').toBe('thanksgiving')
    tracker.observe(tracker.singingKind(), 0.7, (clock += 20_000))

    expect(tracker.advance(clock, at('09:25'))?.reason).toBe('cue')
    expect(tracker.state.kind).toBe('thanksgiving')
  })
})

/*
 * One utterance never moves a service, however emphatic.
 *
 * Both false moves over a real ninety-minute recording were single sentences:
 * one scripture reference eleven minutes in took it to the sermon, and "live a
 * life of thanksgiving" took it to the thanksgiving. No weighting of a single
 * utterance is safe — what separates a handover from a passing remark is that
 * the room goes on sounding like the new thing.
 */
describe('evidence that has to last', () => {
  it('does not move on one reference, however strong', () => {
    const tracker = new SegmentTracker(sessions())
    const clock = 1_000_000
    tracker.moveTo(1, clock, 'start')

    // A single verse read aloud during praise. This took a real service to the
    // sermon at eleven minutes.
    tracker.observe('word', 1, clock + 1000)
    expect(tracker.advance(clock + 2000, at('08:10')), 'one reference moved the service').toBeNull()
    expect(tracker.state.kind).toBe('praise')
  })

  it('does not move on two of the same breath', () => {
    const tracker = new SegmentTracker(sessions())
    const clock = 1_000_000
    tracker.moveTo(1, clock, 'start')

    // Two observations a second apart are one utterance counted twice.
    tracker.observe('word', 1, clock + 1000)
    tracker.observe('word', 1, clock + 2000)
    expect(tracker.advance(clock + 3000, at('08:10'))).toBeNull()
  })

  it('moves when the room keeps sounding like it, on a sheet with no times', () => {
    const tracker = new SegmentTracker(untimed())
    const clock = 1_000_000
    tracker.moveTo(1, clock, 'start')

    tracker.observe('word', 1, clock + 1000)
    tracker.observe('word', 1, clock + 40_000)
    expect(tracker.advance(clock + 41_000, at('08:50'))?.reason).toBe('cue')
    expect(tracker.state.kind).toBe('word')
  })
})

/*
 * Singing says what kind of thing is happening, not that the service has
 * jumped ahead.
 *
 * Both faults here were measured on a recorded service. A song during the
 * announcements argued that the thanksgiving — three items and forty minutes
 * away — had arrived. And a choir ministration during the family specials
 * moved the service past the entire sermon, after which nothing moved it back.
 */
describe('singing, and how far it can carry the service', () => {
  it('does not let a song during the announcements reach the thanksgiving', () => {
    const all = sessions()
    const tracker = new SegmentTracker(all)
    const clock = 1_000_000
    // Welcoming, Announcement & Offerings — three items before the thanksgiving.
    tracker.moveTo(3, clock, 'cue')

    expect(tracker.singingKind(), 'a welcome song voted for the thanksgiving').toBeNull()
  })

  it('lets singing reach the thanksgiving once the sermon has been reached', () => {
    const all = sessions()
    const tracker = new SegmentTracker(all)
    const clock = 1_000_000
    tracker.moveTo(5, clock, 'cue') // The WORD

    expect(tracker.singingKind()).toBe('thanksgiving')
  })

  it('leaves a singing item when the room stops singing, on a sheet with no times', () => {
    const all = untimed()
    const tracker = new SegmentTracker(all)
    let clock = 1_000_000
    tracker.moveTo(1, clock, 'start') // Praise & Worship

    tracker.observeSinging((clock += 1000))
    tracker.observeSinging((clock += 30_000))
    // And then the singing stops, which is a fact about the room and needs no
    // phrase to confirm it.
    const move = tracker.advance((clock += 200_000), at('08:25'))
    expect(move?.reason, 'it stayed in praise through the silence').toBe('end')
    expect(tracker.state.kind).not.toBe('praise')
  })
})
