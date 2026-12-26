/**
 * A passage goes up a verse at a time, and the reading is followed on the
 * screens (8 Dec 2026): shared/passage.ts decides what goes up,
 * transcription/reading.ts moves the screens as the reader goes, and the
 * requests layer does "next verse" and "verse 12" while a reading is up.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { keepReading, oneVerseAtATime, takesReadingBack } from '../../src/shared/passage'
import { createReadingFollower } from '../../src/main/services/transcription/reading'
import { createRequests } from '../../src/main/services/transcription/requests'
import { defaultSettings } from '../../src/shared/defaults'
import type { ServiceContext } from '../../src/main/context'
import type { HeardRequest, MainEvent, ProgramContent, Settings, Verse, VerseRef } from '../../src/shared/types'

type Scripture = Extract<ProgramContent, { type: 'scripture' }>

const TEXTS: Record<number, string> = {
  6: 'Which made heaven, and earth, the sea, and all that therein is: which keepeth truth for ever:',
  7: 'Which executeth judgment for the oppressed: which giveth food to the hungry. The LORD looseth the prisoners:',
  8: 'The LORD openeth the eyes of the blind: the LORD raiseth them that are bowed down: the LORD loveth the righteous:',
  9: 'The LORD preserveth the strangers; he relieveth the fatherless and widow: but the way of the wicked he turneth upside down.',
  10: 'The LORD shall reign for ever, even thy God, O Zion, unto all generations. Praise ye the LORD.'
}

/** The chapter after, for a reading that runs on into it. */
const NEXT_CHAPTER: Record<number, string> = {
  1: 'Praise ye the LORD: for it is good to sing praises unto our God; for it is pleasant; and praise is comely.',
  2: 'The LORD doth build up Jerusalem: he gathereth together the outcasts of Israel.'
}

const psalm = (verse: number, translation = 'KJV', chapter = 146): Verse => ({
  ref: `Psalms ${chapter}:${verse}`,
  bookIndex: 19,
  book: 'Psalms',
  chapter,
  verse,
  text: (chapter === 146 ? TEXTS : NEXT_CHAPTER)[verse] ?? '',
  translation
})

const passage = (first: number, last: number): Scripture => {
  const verses: Verse[] = []
  for (let v = first; v <= last; v += 1) verses.push(psalm(v))
  return { type: 'scripture', verses, ref: first === last ? `Psalms 146:${first}` : `Psalms 146:${first}-${last}`, translation: 'KJV' }
}

describe('a passage a verse at a time', () => {
  it('goes up as its first verse, keeping the passage as the reading', () => {
    expect(oneVerseAtATime(passage(7, 9), true)).toMatchObject({
      ref: 'Psalms 146:7',
      verses: [{ verse: 7 }],
      reading: { book: 'Psalms', chapter: 146, verse: 7, endVerse: 9 }
    })
  })

  it('leaves one verse, and every passage with the setting off, as it is', () => {
    expect(oneVerseAtATime(passage(7, 7), true)).toEqual(passage(7, 7))
    expect(oneVerseAtATime(passage(7, 9), false)).toEqual(passage(7, 9))
  })

  it('keeps the reading for a verse inside it, or beside the one up', () => {
    const up = oneVerseAtATime(passage(7, 8), true)
    expect(keepReading(passage(8, 8), up).reading).toEqual(up.reading)
    // Read on past the end of the range, a verse at a time.
    const past = { ...passage(8, 8), reading: up.reading }
    expect(keepReading(passage(9, 9), past).reading).toEqual(up.reading)
  })

  it('makes a verse elsewhere, or a new passage, a passage of its own', () => {
    const up = oneVerseAtATime(passage(6, 7), true)
    expect(keepReading(passage(10, 10), up)).not.toHaveProperty('reading')
    const john: Scripture = {
      type: 'scripture',
      verses: [{ ...psalm(7), ref: 'John 3:7', bookIndex: 43, book: 'John', chapter: 3 }],
      ref: 'John 3:7',
      translation: 'KJV'
    }
    expect(keepReading(john, up)).not.toHaveProperty('reading')
    const fresh = oneVerseAtATime(passage(8, 9), true)
    expect(keepReading(fresh, up).reading).toEqual(fresh.reading)
  })
})

describe('the passage being read raised again', () => {
  const reading = oneVerseAtATime(passage(7, 9), true).reading
  const followedTo = (verse: number): Scripture => ({ ...passage(verse, verse), reading, followed: true })
  const raised = (kind: string, first: number, last: number) => ({ kind, verses: passage(first, last).verses })

  it('does not take the screens back from the verse the reader was followed to', () => {
    // Titus 2:11-12 settled after the unsettled words' 2:11-15, with the reader on 2:12.
    expect(takesReadingBack(raised('direct', 7, 9), followedTo(8))).toBe(true)
    expect(takesReadingBack(raised('direct', 7, 8), followedTo(8))).toBe(true)
    // An earlier verse of it matched on its words: Psalm 103:2 opens as 103:1 does.
    expect(takesReadingBack(raised('paraphrase', 7, 7), followedTo(8))).toBe(true)
  })

  it('but a verse up for a naming may be put right by a better hearing of it', () => {
    // Proverbs 3:6 heard, then 3:5-6: the reader is on 3:5.
    expect(takesReadingBack(raised('direct', 7, 9), passage(8, 8))).toBe(false)
    expect(takesReadingBack(raised('paraphrase', 7, 7), { ...followedTo(8), followed: undefined })).toBe(false)
  })

  it('and a reference named that does not reach the verse up is the reader going back or on', () => {
    expect(takesReadingBack(raised('direct', 7, 8), followedTo(9))).toBe(false)
    expect(takesReadingBack(raised('direct', 10, 10), followedTo(9))).toBe(false)
    expect(takesReadingBack(raised('paraphrase', 10, 10), followedTo(9))).toBe(false)
    expect(takesReadingBack({ kind: 'direct', verses: [psalm(1, 'KJV', 147), psalm(2, 'KJV', 147)] }, followedTo(9))).toBe(false)
    expect(takesReadingBack(raised('direct', 7, 9), null)).toBe(false)
  })
})

interface App {
  ctx: ServiceContext
  settings: Settings
  screen: () => ProgramContent | null
  shows: Array<{ content: ProgramContent; opts: Record<string, unknown> | undefined }>
  heard: HeardRequest[]
  director: { autoLive: boolean; singingNow: boolean; autoLiveKinds: string[] | null }
  put: (content: ProgramContent) => void
}

const app = (): App => {
  const settings: Settings = defaultSettings()
  settings.voice.requests = { mode: 'suggest' }
  let content: ProgramContent | null = null
  const shows: App['shows'] = []
  const heard: HeardRequest[] = []
  const director = { autoLive: true, singingNow: false, autoLiveKinds: null as string[] | null }
  // As program.ts: a passage a verse at a time, the reading kept for a verse stepped to.
  // As program.ts too: each show counted, and the operator's told by its having no rank.
  const last = { seq: 0, byOperator: false }
  const show = (next: ProgramContent, opts?: Record<string, unknown>): boolean => {
    content = next.type === 'scripture' ? keepReading(oneVerseAtATime(next, settings.bible.general.followReading !== false), content) : next
    shows.push({ content, opts })
    last.seq += 1
    last.byOperator = opts?.rank === undefined
    return true
  }
  const ctx = {
    settings: () => settings,
    emit: (event: MainEvent) => {
      if (event.type === 'transcription:request') heard.push(event.request)
    },
    toast: () => undefined,
    services: {
      program: {
        state: () => ({ content, shownLagMs: null }),
        show,
        lastShow: () => ({ ...last }),
        clear: () => (content = null),
        clearSlide: () => (content = null)
      },
      bible: {
        parse: () => [],
        verses: (translation: string, ref: VerseRef) => {
          const last = ref.endVerse ?? ref.verse
          return Object.keys(ref.chapter === 146 ? TEXTS : ref.chapter === 147 ? NEXT_CHAPTER : {})
            .map(Number)
            .filter((v) => v >= ref.verse && v <= last)
            .map((v) => psalm(v, translation, ref.chapter))
        },
        installed: () => []
      },
      director: { state: () => ({ ...director }) }
    }
  } as unknown as ServiceContext
  return {
    ctx,
    settings,
    screen: () => content,
    shows,
    heard,
    director,
    put: (next) => {
      show(next)
      shows.length = 0
    }
  }
}

/** A paragraph said a word at a time, then settled. */
const say = (hear: (id: string, text: string, final: boolean) => void, id: string, text: string): void => {
  const words = text.split(' ')
  for (let i = 1; i <= words.length; i += 1) hear(id, words.slice(0, i).join(' '), false)
  hear(id, text, true)
}

const READ = 'which executeth judgment for the oppressed which giveth food to the hungry the Lord looseth the prisoners the Lord openeth the eyes of the blind'

describe('the reading followed on the screens', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('puts the next verse up as it is read, keeping the reading and the verse’s clear time', () => {
    const { ctx, screen, shows, put } = app()
    const follower = createReadingFollower(ctx)
    put(passage(7, 8))
    expect(screen()).toMatchObject({ ref: 'Psalms 146:7', reading: { verse: 7, endVerse: 8 } })
    // The words that asked for it come first, and are not read against it.
    follower.hear('p0', 'Psalm 146 verses 7 to 8', true)
    say((id, text, final) => follower.hear(id, text, final), 'p1', READ)
    expect(shows.map((s) => (s.content as Scripture).ref)).toEqual(['Psalms 146:8'])
    expect(screen()).toMatchObject({ ref: 'Psalms 146:8', verses: [{ verse: 8 }], reading: { verse: 7, endVerse: 8 }, followed: true })
    expect(shows[0]!.opts).toMatchObject({ rank: 'verse', holdMs: 120_000 })
  })

  it('leaves the screens alone with Auto live off, while the room sings, or with the setting off', () => {
    for (const off of ['auto live', 'singing', 'setting'] as const) {
      const { ctx, shows, put, director, settings } = app()
      if (off === 'auto live') director.autoLive = false
      if (off === 'singing') director.singingNow = true
      if (off === 'setting') settings.bible.general.followReading = false
      const follower = createReadingFollower(ctx)
      put(passage(7, 8))
      follower.hear('p0', 'Psalm 146 verses 7 to 8', true)
      say((id, text, final) => follower.hear(id, text, final), 'p1', READ)
      expect(shows, off).toEqual([])
      expect(follower.following(), off).toBe(false)
    }
  })

  it('does not read the words said before the verse went up against it', () => {
    const { ctx, shows, put } = app()
    const follower = createReadingFollower(ctx)
    // The paragraph that named it had the whole of verse 7 and the start of 8 in it already.
    follower.hear('p1', `Psalm 146 verse 7 ${READ}`, false)
    put(passage(7, 8))
    follower.hear('p1', `Psalm 146 verse 7 ${READ} the Lord`, false)
    expect(shows).toEqual([])
    // What is said after it went up is followed.
    follower.hear('p2', 'which giveth food to the hungry the Lord looseth the prisoners', true)
    expect(shows.map((s) => (s.content as Scripture).ref)).toEqual(['Psalms 146:8'])
  })

  it('takes "next verse" while a reading is up, without waiting for the operator', () => {
    const { ctx, screen, heard, put } = app()
    const follower = createReadingFollower(ctx)
    const requests = createRequests(ctx, follower)
    put(passage(7, 9))
    follower.hear('p0', 'Psalm 146 verses 7 to 9', true)
    const ask = 'Next verse.'
    follower.hear('p1', ask, true)
    requests.observe('p1', ask, ask)
    expect(heard.map((r) => r.decision)).toEqual(['acted'])
    expect(screen()).toMatchObject({ ref: 'Psalms 146:8', reading: { verse: 7, endVerse: 9 } })
  })

  it('does not step again for a "next verse" said as the follower moved on', () => {
    const { ctx, screen, heard, put } = app()
    const follower = createReadingFollower(ctx)
    const requests = createRequests(ctx, follower)
    put(passage(7, 9))
    follower.hear('p0', 'Psalm 146 verses 7 to 9', true)
    say((id, text, final) => follower.hear(id, text, final), 'p1', 'which giveth food to the hungry the Lord looseth the prisoners')
    expect(screen()).toMatchObject({ ref: 'Psalms 146:8' })
    // "Next verse" said as the reader finished 7, after the follower had put 8 up.
    const ask = 'Next verse.'
    follower.hear('p2', ask, true)
    requests.observe('p2', ask, ask)
    expect(heard.map((r) => [r.decision, r.why])).toEqual([['declined', 'the next verse is already up']])
    expect(screen()).toMatchObject({ ref: 'Psalms 146:8' })
  })

  it('does not step again for a "next verse" that settled after the follower began the verse', () => {
    // "Next verse." alone, then the reader straight into it: the opening moves the screens before the words settle.
    const { ctx, screen, heard, put } = app()
    const follower = createReadingFollower(ctx)
    const requests = createRequests(ctx, follower)
    put(passage(7, 9))
    follower.hear('p0', 'Psalm 146 verses 7 to 9', true)
    follower.hear('p1', 'Next verse.', false)
    say((id, text, final) => follower.hear(id, text, final), 'p2', 'the Lord openeth the eyes of the blind')
    expect(screen()).toMatchObject({ ref: 'Psalms 146:8' })
    follower.hear('p1', 'Next verse.', true)
    requests.observe('p1', 'Next verse.', 'Next verse.')
    expect(heard.map((r) => r.decision)).toEqual(['declined'])
    expect(screen()).toMatchObject({ ref: 'Psalms 146:8' })
  })

  it('steps for a "next verse" said a while after the follower put the verse up', () => {
    vi.useFakeTimers()
    const { ctx, screen, heard, put } = app()
    const follower = createReadingFollower(ctx)
    const requests = createRequests(ctx, follower)
    put(passage(7, 9))
    follower.hear('p0', 'Psalm 146 verses 7 to 9', true)
    say((id, text, final) => follower.hear(id, text, final), 'p1', 'the Lord looseth the prisoners the Lord openeth the eyes of the blind')
    expect(screen()).toMatchObject({ ref: 'Psalms 146:8' })
    // Verse 8 talked about for longer than either answer lasts, and not read to its end.
    vi.advanceTimersByTime(9000)
    const ask = 'He opens blind eyes, church. Next verse.'
    follower.hear('p2', ask, true)
    requests.observe('p2', ask, ask)
    expect(heard.map((r) => r.decision)).toEqual(['acted'])
    expect(screen()).toMatchObject({ ref: 'Psalms 146:9' })
  })

  it('answers nothing about a new passage with what it did for the last one', () => {
    const { ctx, screen, heard, put } = app()
    const follower = createReadingFollower(ctx)
    const requests = createRequests(ctx, follower)
    put(passage(7, 9))
    follower.hear('p0', 'Psalm 146 verses 7 to 9', true)
    say((id, text, final) => follower.hear(id, text, final), 'p1', 'which giveth food to the hungry the Lord looseth the prisoners')
    expect(screen()).toMatchObject({ ref: 'Psalms 146:8' })
    // Moments later another passage goes up, and "next verse" is about that one.
    put(passage(6, 9))
    follower.hear('p2', 'Psalm 146 verses 6 to 9', true)
    const ask = 'Next verse.'
    follower.hear('p3', ask, true)
    requests.observe('p3', ask, ask)
    expect(heard.map((r) => r.decision)).toEqual(['acted'])
    expect(screen()).toMatchObject({ ref: 'Psalms 146:7', reading: { verse: 6, endVerse: 9 } })
  })

  /*
   * User, 9 Dec 2026: the app goes on to the next verse, the preacher stops to
   * explain the one before, and the operator clicks back on it. From then the
   * reading is the operator's: the app does not move it again.
   */
  describe('a reading the operator takes over', () => {
    const VERSE_8 = 'the Lord openeth the eyes of the blind the Lord raiseth them that are bowed down the Lord loveth the righteous'

    const takenOver = () => {
      const world = app()
      const follower = createReadingFollower(world.ctx)
      const hear = (id: string, text: string, final: boolean): void => follower.hear(id, text, final)
      world.put(passage(7, 9))
      follower.hear('p0', 'Psalm 146 verses 7 to 9', true)
      say(hear, 'p1', 'which giveth food to the hungry the Lord looseth the prisoners')
      expect(world.screen()).toMatchObject({ ref: 'Psalms 146:8' })
      // The operator clicks verse 7 again: no rank, as from a card or the chapter.
      world.put(passage(7, 7))
      expect(world.screen()).toMatchObject({ ref: 'Psalms 146:7', reading: { verse: 7, endVerse: 9 } })
      return { ...world, follower, hear }
    }

    it('moves nothing once the operator has put one of its verses up themselves', () => {
      const { follower, hear, shows, screen } = takenOver()
      follower.hear('p2', 'now look at what he says here', true)
      say(hear, 'p3', READ)
      say(hear, 'p4', VERSE_8)
      expect(shows).toEqual([])
      expect(screen()).toMatchObject({ ref: 'Psalms 146:7' })
      expect(follower.following()).toBe(false)
    })

    it('stays theirs as they step through it, and leaves "next verse" to them', () => {
      const { ctx, follower, hear, shows, put, heard, screen } = takenOver()
      const requests = createRequests(ctx, follower)
      put(passage(8, 8))
      say(hear, 'p2', VERSE_8)
      expect(shows).toEqual([])
      const ask = 'Next verse.'
      follower.hear('p3', ask, true)
      requests.observe('p3', ask, ask)
      // Offered to the operator, not done by the app.
      expect(heard.map((r) => r.decision)).toEqual(['offered'])
      expect(screen()).toMatchObject({ ref: 'Psalms 146:8' })
    })

    it('follows a new range named afterwards, whoever puts it up', () => {
      for (const by of ['the app', 'the operator'] as const) {
        const { ctx, follower, hear, shows, screen } = takenOver()
        const next = { ...passage(9, 10) }
        if (by === 'the app') ctx.services.program!.show(next, { rank: 'verse' })
        else ctx.services.program!.show(next)
        shows.length = 0
        follower.hear('p2', 'Psalm 146 verses 9 to 10', true)
        say(hear, 'p3', 'the Lord preserveth the strangers he relieveth the fatherless and widow but the way of the wicked he turneth upside down')
        expect(screen(), by).toMatchObject({ ref: 'Psalms 146:10' })
        expect(shows.length, by).toBe(1)
      }
    })

    it('is followed again in a new transcript, the operator putting the same chapter up', () => {
      const { follower, hear, put, shows, screen } = takenOver()
      follower.reset()
      put(passage(7, 7))
      shows.length = 0
      follower.hear('p2', 'let us read', true)
      say(hear, 'p3', READ)
      expect(shows.length).toBeGreaterThan(0)
      expect(screen()).toMatchObject({ ref: 'Psalms 146:8' })
    })

    it('is not taken over by the app’s own moves, or by the operator putting the passage up to begin with', () => {
      const { ctx, screen, put } = app()
      const follower = createReadingFollower(ctx)
      const hear = (id: string, text: string, final: boolean): void => follower.hear(id, text, final)
      put(passage(7, 9))
      follower.hear('p0', 'Psalm 146 verses 7 to 9', true)
      say(hear, 'p1', 'which giveth food to the hungry the Lord looseth the prisoners')
      say(hear, 'p2', VERSE_8)
      expect(screen()).toMatchObject({ ref: 'Psalms 146:9' })
      expect(follower.following()).toBe(true)
    })
  })

  it('follows a reading on into the next chapter', () => {
    const { ctx, screen, put } = app()
    const follower = createReadingFollower(ctx)
    put({ type: 'scripture', verses: [psalm(9), psalm(10), psalm(1, 'KJV', 147)], ref: 'Psalms 146:9-147:1', translation: 'KJV' })
    expect(screen()).toMatchObject({ ref: 'Psalms 146:9', reading: { chapter: 146, verse: 9, endChapter: 147, endVerse: 1 } })
    follower.hear('p0', 'Psalm 146 verse 9 to Psalm 147 verse 1', true)
    const hear = (id: string, text: string, final: boolean): void => follower.hear(id, text, final)
    say(hear, 'p1', 'the Lord preserveth the strangers he relieveth the fatherless and widow but the way of the wicked he turneth upside down')
    expect(screen()).toMatchObject({ ref: 'Psalms 146:10' })
    // The chapter's last verse read to its end: the next chapter's first goes up, still part of the reading.
    say(hear, 'p2', 'the Lord shall reign for ever even thy God O Zion unto all generations praise ye the Lord')
    expect(screen()).toMatchObject({ ref: 'Psalms 147:1', verses: [{ chapter: 147, verse: 1 }], reading: { chapter: 146, endChapter: 147 } })
  })

  it('stays on a chapter’s last verse when the reading ends with it', () => {
    const { ctx, screen, shows, put } = app()
    const follower = createReadingFollower(ctx)
    put(passage(9, 10))
    follower.hear('p0', 'Psalm 146 verses 9 to 10', true)
    const hear = (id: string, text: string, final: boolean): void => follower.hear(id, text, final)
    say(hear, 'p1', 'the Lord preserveth the strangers he relieveth the fatherless and widow but the way of the wicked he turneth upside down')
    say(hear, 'p2', 'the Lord shall reign for ever even thy God O Zion unto all generations praise ye the Lord')
    say(hear, 'p3', 'praise ye the Lord for it is good to sing praises unto our God')
    expect(shows.map((s) => (s.content as Scripture).ref)).toEqual(['Psalms 146:10'])
    expect(screen()).toMatchObject({ ref: 'Psalms 146:10' })
  })

  it('offers "next verse" as before when no reading is being followed', () => {
    const { ctx, screen, heard, put, director } = app()
    director.autoLive = false
    const follower = createReadingFollower(ctx)
    const requests = createRequests(ctx, follower)
    put(passage(7, 9))
    const ask = 'Next verse.'
    follower.hear('p1', ask, true)
    requests.observe('p1', ask, ask)
    expect(heard.map((r) => r.decision)).toEqual(['offered'])
    expect(screen()).toMatchObject({ ref: 'Psalms 146:7' })
  })
})
