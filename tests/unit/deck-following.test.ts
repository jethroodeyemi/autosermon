/**
 * Following a sermon's deck: the slide changes a livestream's operator makes
 * on the words of recorded services, from the slides each was preached from,
 * as the PowerPoint importer gives them.
 *
 * A line of the next slide said as written; a passage read off the slide up;
 * a slide whose verses are still to be read; the next slide's own words
 * rather than the ones it shares with the slide up; and going back only to
 * put a move of the follower's own right.
 */
import { describe, expect, it } from 'vitest'
import { textSlide } from '../../src/shared/defaults'
import type { ServiceItem } from '../../src/shared/types'
import { DeckFollower, speechToken, type DeckMove } from '../../src/main/services/director/deck'
import { findBook } from '../../src/main/services/bible/books'

/** A deck as the PowerPoint importer gives it: each slide's notes are its words; its title the first line. */
const imported = (name: string, slides: string[]): ServiceItem => ({
  id: name,
  kind: 'presentation',
  name,
  color: '#d97706',
  slides: slides.map((notes) => textSlide(notes.split('\n')[0] ?? '', { notes })),
  tags: ['powerpoint'],
  createdAt: 0,
  updatedAt: 0
})

/** Words arriving a few at a time, a second apart, from `at`; the moves the follower makes, each one taken. */
const preach = (deck: DeckFollower, text: string, at: number): DeckMove[] => {
  const words = text.split(/\s+/).filter(Boolean)
  const moves: DeckMove[] = []
  for (let i = 0; i < words.length; i += 4) {
    const when = at + (i / 4) * 1_000
    const move = deck.hear(words.slice(i, i + 4).join(' '), when)
    if (move) {
      moves.push(move)
      deck.moved(move.to, when, move.why)
    }
  }
  return moves
}

const min = (m: number, s: number): number => (m * 60 + s) * 1_000

const verse = (book: string, chapter: number, n: number, text: string) => ({
  bookIndex: findBook(book)!.index,
  chapter,
  verse: n,
  text
})

/* 19 Jul: Christ Our Solid Foundation — its first six slides. */
const JULY = [
  'Christ: Our Eternal Foundation\n1 Corinthians 3:11; Psalm 11:3; Matthew 7:24–27',
  "Introduction\nThe foundation determines a building's stability, but the materials determine its endurance.\nWhat are you building on, and with what are you building?\nHebrews 3:4 NKJV",
  'Pay Attention to The Cracks\nThe cracks begin with the materials – Isaiah 28:16. 1 Corinthians 3:11-13\nThe crack is not the cause; it is the evidence of a load test.',
  'Let’s Examine The Materials\n1. Wood, Hay & Stubble\n1 Corinthians 3:12-13\nCommon, cheap, and quick to gather – and they burn quickly.\nLiving for temporary gains – Philippians 3:19; 1 Timothy 6:5\nBuilding a reputation without building character – Matthew 23:27-28\nActivity without intimacy – Isaiah 29:13\nBuilding with hypocrisy and emotions',
  '2. Gold, Silver & Precious Stones\nText: 1 Corinthians 3:12-13\nRefined, costly, and able to pass through intense heat without being destroyed.\nSound doctrine and Spirit-produced character – Psalm 12:6; Galatians 5:22-23\nGod builds with precious stones – Isaiah 28:16; Revelation 21:19-21\nThese survive the fire - 1 Corinthians 3:14',
  'Prepare for Life’s Test\nEarthly things are not designed for the weight we place on them. Psalm 24:2; Matthew 7:24-27\nThe rain tests your covering: security – wealth, marriage, career. Proverbs 11:4 NLT\nThe flood tests your stability: Temptations, pressures (in/out) and Satanic attacks etc. Isaiah 59:19; Psalm 32:6 (NKJV)\nThe wind tests your convictions: False doctrines, deception, criticism, doubt, accusations - Ephesians 4:14'
]

/* 8 Nov: The Fourth Man in the Fire — its third to ninth slides. */
const NOVEMBER = [
  'SERMON OUTLINE\n01\nFinding Him\nWhere we encounter His presence\n02\nGetting His Help\nHow we respond to His power\n03\nRemaining Connected to Him\nEven in the fire',
  'FINDING HIM\nHe is found in\nsurrender\n“Ye shall seek me, and find me,\nwhen ye shall search with all your heart.”\nJeremiah 29:13\n“When thou walkest through the fire,\nthou shalt not be burned.”\nIsaiah 43:2',
  'Outline 1 Focus – Finding Him\nWe find the Fourth Man not as a distant deity, but intimately — in surrender, in trial, and in earnest seeking.\nPoint 1: Place of Complete Separation\nPoint 2: Fire of Affliction\nPoint 3: Earnest, Wholehearted Seeking\nThey met Him inside the raging furnace, not in the palace. God often reveals His closest presence in the heat of a trial.\nTheir relationship was built through prayer long before the crisis. Seek Him with all your heart before the fire starts.\n2 Corinthians 6:17 • Joshua 24:15\nIsaiah 48:10 • Psalm 34:18\nJeremiah 29:13 • Proverbs 8:17',
  'GETTING HIS HELP\nObedience and\nsurrender\n“We ought to obey God\nrather than men.”\nActs 5:29 (KJV, excerpt)\n“nevertheless not my will,\nbut thine, be done.”\nLuke 22:42 (KJV, excerpt)',
  'Outline 2 Focus\nGetting His Help\nGod’s help is released through faith, obedience, and surrender.\nPoint 1: Activated by Uncompromising Faith\nThey boldly declared God was able to deliver them — and even if not, they would not bow. Radical faith moved heaven.\nHebrews 11:6 • Mark 11:24\nPoint 2: Obtained through Radical Obedience\nGod’s help is tied to obeying His word. They refused idols whatever the cost, and He wrapped them in protection.\nIsaiah 1:19 • Acts 5:29\nPoint 3: Released through Complete Surrender\nThey surrendered their lives to God (“but if not…”). When we stop saving ourselves, His supernatural help takes over.\nProverbs 3:5-6 • Luke 22:42',
  'REMAINING CONNECTED\nFocus on\nHis presence\n“Thou wilt keep him in perfect\npeace, whose mind is stayed\non thee: because he trusteth\nin thee.”\nIsaiah 26:3 (KJV)\nOur attention rests on Jesus\nwhile the trial continues.',
  'Point 1: Focus on His Presence, Not the Heat\nPoint 2: Maintain a Confession of Praise\nPoint 3: Endure to the End with Patience\nThey were walking in the fire, fellowshiping with the Son of God. Look to Jesus, not your problems.\nThe fire burned only their ropes. Offer a sacrifice of praise, which binds you closer to Him.\nThey waited until the king called them out. Endure the process until God opens the door.\nIsaiah 26:3 • Hebrews 12:2\nHebrews 13:15 • Psalm 34:1\nJames 1:4 • Matthew 24:13\nOutline 3 Focus – Remaining Connected to Him\nEven in the fire, we stay connected through presence, praise, and patience.'
]

/* 13 Sep: From Obscurity to Limelight — its first three slides. */
const SEPTEMBER = [
  'From Obscurity to Limelight\nIsaiah 60:1-3',
  'Isaiah 60:1-3 (NKJV): 1Arise, shine; For your light has come! And the glory of the Lord is risen upon you. 2For behold, the darkness shall cover the earth, And deep darkness the people; But the Lord will arise over you, And His glory will be seen upon you. 3The Gentiles shall come to your light, And kings to the brightness of your rising.\nBorn to Shine',
  'The nation of Israel was covered with darkness\nThey lost their light due to disobedience\nTheir iniquity separated them from God\nThey suffered oppression, shame and captivity\nIsaiah 58:2-3; Isaiah 59:1-2\nWhy the Call to Arise?'
]

/* 13 Sep: its seventh to ninth slides. The seventh's picture, which the importer does not read, says "Obscurity may be a result of wrong choices". */
const SEPTEMBER_LATER = [
  'It is your turn to shine\nYour Time is Now',
  'He was born to shine\nEnvy of his peers\nWent of his own volition into obscurity;\nArose one day and left obscurity for the limelight and fame\nThis is what happened when we return to the Father after wandering away\nLuke 15:11-16\nThe Prodigal Son',
  't Five Takeaways\n1. Obscurity Can Be the Result of Wrong Choices\nProv. 14:12, Isaiah 59.•2\n2. Self-Reflection: The Start of the Turning Point —\nLamentations 3:40, Psalm 119:59-60, 2 Cor. 13:15\n3. Arising and returning to the Father is the Road from\nobscurity to the limelight — Luke 15:18 (NKJV), 20, Joel 2:24,\nJames 4:8\n4. Father restored all that was lost — Luke 15:22-23\nLamentations 3:40, Psalm 119:59-60,\n5. Shame Replaced with Honour — Luke 15:24, Isaiah 61:7,\nJoel 2.•22-25\nWanderers come back home'
]

/* 6 May: A New Heart and New Desires — its fifth to seventh slides. */
const MAY = [
  'God Initiates Heart Transformation\nregeneration is an act of divine grace, not human resolve.\nEzekiel 36:26–27 “speaks to Israel in exile—morally broken, spiritually dead, and powerless to restore themselves. God promises unilateral action\nJer 31:33\nJn 1:12-13\nTitus 3:5\nEphesians 2:4–5',
  'New Heart = New Desires ≠ Just New Duties\nmotivational change, not merely new commands.\nPsalm 37:4 David contrasts striving with trusting. Delight flows from relationship, not religious pressure. God doesn’t merely fulfill desires—He reshapes them.\nRomans 8:5–6\nGalatians 5:16–17\nPhilippians 2:13\nRomans 6:17–18\nWhen desires change, obedience follows naturally—not mechanically.',
  'New Heart Learns to Live Dependently\nEzekiel 36:27 “I will put My Spirit within you and cause you to walk in My statutes.”\nGod doesn’t just give a new heart; He indwells and sustains the life it produces.\nScriptures\nRomans 8:10–11\nThe Spirit gives ongoing life and power to believers.\n2 Corinthians 3:5–6\nOur sufficiency comes from God, through the Spirit—not ourselves.'
]

describe('a possessive', () => {
  it('is its word, whichever apostrophe it was written or heard with', () => {
    expect(speechToken("life's")).toBe(speechToken('Life’s'))
    expect(speechToken("life's")).toBe(speechToken('life'))
    expect(speechToken("Jesus'")).toBe(speechToken('Jesus'))
    // A contraction is not a possessive: church speech is measured with it as it is.
    expect(speechToken("don't")).toBe(speechToken('don’t'))
    expect(speechToken("don't")).not.toBe(speechToken('don'))
  })
})

describe('a line of the next slide said as written', () => {
  /*
   * 19 Jul, 42:38: "In the name of Jesus Christ. Now, by way of introduction."
   * The operator had the second slide up at 42:44; the words alone took 20 s
   * more, until "the foundations determine the stability" made a pair.
   */
  it('takes the deck to it at once, a one-word heading too when church speech seldom says it', () => {
    const deck = new DeckFollower(imported('july', JULY))
    deck.sync(0, min(40, 40))
    expect(preach(deck, 'I pray for every one of us this morning. That our lives will not collapse right in front of us.', min(42, 30))).toEqual([])
    expect(preach(deck, 'In the name of Jesus Christ. Now, by way of introduction.', min(42, 38))).toEqual([{ to: 1, why: 'words' }])
  })

  // 19 Jul, 58:35: "…prepare for life's tests": the sixth slide's heading, its possessive written with a curly apostrophe.
  it('hears a heading whose possessive the slide and the recogniser write differently', () => {
    const deck = new DeckFollower(imported('july', JULY))
    deck.sync(4, min(54, 14))
    expect(preach(deck, 'So my brothers and sisters, how do we prepare for life’s tests?'.replace('’', "'"), min(58, 33))).toEqual([
      { to: 5, why: 'words' }
    ])
  })

  /*
   * 8 Nov, 42:01: the outline up, the preacher reads its points — "getting the
   * help from this fourth man… how do I remain connected to him" — which are
   * the sixth and eighth slides' headings. The outline says them too: they
   * are its lines, not the next slide's.
   */
  it('not when the slide up says the same', () => {
    const deck = new DeckFollower(imported('november', NOVEMBER))
    deck.sync(0, min(41, 50))
    expect(
      preach(deck, 'We have to focus on how the mechanics of getting the help from this fourth man in the fire and most importantly how do I remain connected to him', min(42, 1))
    ).toEqual([])
  })

  // 8 Nov, 57:35: "…remaining connected to him even in the midst of that fire": the eighth slide, 10 s before its words were enough.
  it('a heading of everyday words, said as it is written', () => {
    const deck = new DeckFollower(imported('november', NOVEMBER))
    deck.sync(4, min(51, 39))
    expect(preach(deck, 'Point number three, very quickly as I move towards running up. Remaining connected to him even in the midst of that fire.', min(57, 30))).toEqual([
      { to: 5, why: 'words' }
    ])
  })
})

describe('a passage read off the slide up', () => {
  /*
   * 19 Jul, 47:28-48:12: the third slide carries 1 Corinthians 3:11-13, and
   * its reading — "gold, silver, precious stones, wood, hay, stubble… revealed
   * by fire" — is the fourth and fifth slides' headings. The words took the
   * deck to the fourth at 47:51 and the fifth at 48:06; the operator went on
   * once, at 48:20, after "Let's look at the materials".
   */
  const READ = [
    verse('1 Corinthians', 3, 11, 'For other foundation can no man lay than that is laid, which is Jesus Christ.'),
    verse('1 Corinthians', 3, 12, 'Now if any man build upon this foundation gold, silver, precious stones, wood, hay, stubble;'),
    verse('1 Corinthians', 3, 13, "Every man's work shall be made manifest: for the day shall declare it, because it shall be revealed by fire; and the fire shall try every man's work of what sort it is.")
  ]

  it('does not move the deck while it is read', () => {
    const deck = new DeckFollower(imported('july', JULY))
    deck.sync(2, min(45, 6))
    expect(preach(deck, 'Then I are different materials the Bible points out in 1 Corinthians chapter 3 from verse 11.', min(47, 22))).toEqual([])
    deck.reading(READ, min(47, 31))
    expect(
      preach(
        deck,
        'Please pay attention. For no other foundation can anyone lay than that which is laid, which is Jesus Christ. Now, next verse. Now, please look at it. ' +
          "Now, if anyone builds on this foundation, With gold, silver, precious stones, wood. Hay stubble. Next verse, each one's work will become clear. " +
          'For the day will declare it because it will be revealed by fire and the fire. The fire will test each one’s work of what. Of what sort it is.',
        min(47, 33)
      )
    ).toEqual([])
    expect(deck.slide).toBe(2)
  })

  it('and once it has been read, the next slide is taken from what is said after it', () => {
    const deck = new DeckFollower(imported('july', JULY))
    deck.sync(2, min(45, 6))
    deck.reading(READ, min(47, 31))
    preach(deck, 'For no other foundation can anyone lay than that which is laid, which is Jesus Christ. Now, if anyone builds on this foundation, With gold, silver, precious stones, wood. Hay stubble.', min(47, 33))
    expect(
      preach(deck, 'Let us examine the materials. The wood, the hay and the stubble are common and cheap, quick to gather, and they burn quickly.', min(48, 13))
    ).toEqual([{ to: 3, why: 'words' }])
  })
})

describe('a slide whose verses are still to be read', () => {
  /*
   * 8 Nov, 42:20: the fourth slide (Jeremiah 29:13, Isaiah 43:2) up, the
   * preacher says the fifth's opening line — "not a distant deity… he
   * reveals himself intimately… found when we surrender" — then reads both
   * verses, and only then goes on to the fifth. The operator kept the fourth
   * up through all of it.
   */
  const FIFTH = 'is not a distant deity. The Bible says we have a God that is not that type of God that has not experienced the challenges that we have dealt with. Because he lived in our midst. So he is not a distant deity, he reveals himself intimately to us.'

  it('keeps the screens until one is named', () => {
    const deck = new DeckFollower(imported('november', NOVEMBER))
    deck.sync(1, min(42, 18))
    expect(preach(deck, FIFTH, min(42, 26))).toEqual([])
  })

  it('and words move the deck once one has been', () => {
    const deck = new DeckFollower(imported('november', NOVEMBER))
    deck.sync(1, min(42, 18))
    deck.reading([verse('Jeremiah', 29, 13, 'And ye shall seek me, and find me, when ye shall search for me with all your heart.')], min(42, 20))
    // Named and not read: the reading is over in a few seconds.
    expect(preach(deck, FIFTH, min(42, 26))).toEqual([{ to: 2, why: 'words' }])
  })

  // The title slide lists the sermon's text; it is not up for the text to be read.
  it('not the title slide', () => {
    const deck = new DeckFollower(imported('september', SEPTEMBER))
    deck.sync(0, min(39, 52))
    expect(preach(deck, 'He says arise. Shine for your light has come. So when light comes, then light will shine. And the glory of the Lord is rising upon you.', min(40, 20))).toEqual([
      { to: 1, why: 'words' }
    ])
  })
})

describe('the next slide', () => {
  /*
   * 8 Nov, 50:46-51:12: the sixth slide, "Getting His Help", up, and its own
   * words — getting help, obey — are the seventh's too; the words took the
   * deck on at 51:12. The seventh's own — uncompromising faith, activated,
   * boldly — came at 51:34.
   */
  it('is taken on what it says that the slide up does not', () => {
    const deck = new DeckFollower(imported('november', NOVEMBER))
    // Up a while, its verses read: nothing else keeps it.
    deck.sync(3, min(49, 0))
    deck.reading([verse('Acts', 5, 29, 'Then Peter and the other apostles answered and said, We ought to obey God rather than men.')], min(49, 5))
    expect(
      preach(
        deck,
        "Very quickly, getting the help of the fourth man in the fire. Outline, and I'm trusting God will help us. Obedience and surrender. " +
          'We need to understand that there is a mechanics that goes with getting help from this fourth man in the fire. Who do you think we should obey? ' +
          'So understand that getting help will require you to have a posture of your heart, obedience and surrender.',
        min(50, 10)
      )
    ).toEqual([])
    expect(
      preach(deck, 'You must understand that your faith must be uncompromising. It is activated by an uncompromising faith. The three Hebrew boys boldly declared it.', min(51, 34))
    ).toEqual([{ to: 4, why: 'words' }])
  })
})

describe('a slide further on', () => {
  /*
   * 13 Sep, 55:50: with the seventh slide up, its picture preached —
   * "obscurity, as a result of wrong choices, like the case of the people of
   * Israel" — which the ninth slide's first takeaway says again. The operator
   * kept the seventh up; the eighth's prodigal son came four minutes later.
   */
  it('is no sign of the next one', () => {
    const deck = new DeckFollower(imported('september', SEPTEMBER_LATER))
    deck.sync(0, min(54, 57))
    expect(
      preach(deck, 'Obscurity as a result of wrong choices like case of the people of Israel. But also obscurity may be a result of wrong choices, preparation room to the next level, to your prominence', min(55, 50))
    ).toEqual([])
    expect(deck.slide).toBe(0)
  })
})

describe('going back', () => {
  /*
   * 8 Nov, 58:07: the ninth slide up on its own words ("not on the heat"),
   * the preacher reads the eighth's Isaiah 26:3 again — "thou wilt keep him
   * in perfect peace, whose mind is stayed on thee" — and the operator stays
   * on the ninth.
   */
  it('not from a slide its own words have borne out', () => {
    const deck = new DeckFollower(imported('november', NOVEMBER))
    deck.sync(5, min(57, 38))
    deck.moved(6, min(58, 3), 'words')
    expect(preach(deck, 'Not on the heat. Keep your focus on Christ and look to Jesus, not your problems, not on the heat of the fire.', min(58, 4))).toEqual([])
    deck.reading([verse('Isaiah', 26, 3, 'Thou wilt keep him in perfect peace, whose mind is stayed on thee: because he trusteth in thee.')], min(58, 12))
    expect(preach(deck, 'Thou wilt keep him in perfect peace, whose mind is stayed on thee, because he trusteth in thee.', min(58, 13))).toEqual([])
    expect(
      preach(deck, 'Remaining connected means our attention rests on Jesus while the trial continues. Focus on his presence, remain connected, keep him in perfect peace.', min(58, 30))
    ).toEqual([])
  })

  it('but from one its own words have not, when the slide before is preached again', () => {
    const deck = new DeckFollower(imported('november', NOVEMBER))
    deck.sync(5, min(57, 38))
    deck.moved(6, min(58, 3), 'words')
    deck.reading([verse('Isaiah', 26, 3, 'Thou wilt keep him in perfect peace, whose mind is stayed on thee: because he trusteth in thee.')], min(58, 12))
    expect(preach(deck, 'Thou wilt keep him in perfect peace, whose mind is stayed on thee, because he trusteth in thee.', min(58, 13))).toEqual([])
    expect(
      preach(deck, 'Remaining connected means our attention rests on Jesus while the trial continues. Focus on his presence, remain connected, keep him in perfect peace.', min(58, 30))
    ).toEqual([{ to: 5, why: 'words' }])
  })

  it('nor from one the operator put up', () => {
    const deck = new DeckFollower(imported('november', NOVEMBER))
    deck.sync(5, min(57, 38))
    deck.sync(6, min(58, 3))
    deck.reading([verse('Isaiah', 26, 3, 'Thou wilt keep him in perfect peace, whose mind is stayed on thee: because he trusteth in thee.')], min(58, 12))
    expect(preach(deck, 'Thou wilt keep him in perfect peace, whose mind is stayed on thee, because he trusteth in thee.', min(58, 13))).toEqual([])
    expect(
      preach(deck, 'Remaining connected means our attention rests on Jesus while the trial continues. Focus on his presence, remain connected, keep him in perfect peace.', min(58, 30))
    ).toEqual([])
  })
})

describe('a passage the slide up names and the next one prints', () => {
  /*
   * 13 Sep, 40:16: "our lesson is taken from Isaiah chapter 60, verse 1 to
   * 3": the title slide names it, the second prints it, and the operator put
   * the second up as the reading began.
   */
  it('is the slide that prints it', () => {
    const deck = new DeckFollower(imported('september', SEPTEMBER))
    deck.sync(0, min(39, 52))
    const isaiah = [
      verse('Isaiah', 60, 1, 'Arise, shine; for thy light is come, and the glory of the LORD is risen upon thee.'),
      verse('Isaiah', 60, 2, 'For, behold, the darkness shall cover the earth, and gross darkness the people: but the LORD shall arise upon thee, and his glory shall be seen upon thee.')
    ]
    expect(deck.slideQuoting(isaiah)).toBe(1)
  })

  /*
   * 6 May, 30:55: "Ezekiel chapter 36 from verses 26 to 27", named on the
   * fifth slide; the seventh prints verse 27, and is preached a quarter of an
   * hour later. The operator kept the fifth up.
   */
  it('not one further on', () => {
    const deck = new DeckFollower(imported('may', MAY))
    deck.sync(0, min(29, 28))
    const ezekiel = [
      verse('Ezekiel', 36, 26, 'A new heart also will I give you, and a new spirit will I put within you: and I will take away the stony heart out of your flesh, and I will give you an heart of flesh.'),
      verse('Ezekiel', 36, 27, 'And I will put my spirit within you, and cause you to walk in my statutes, and ye shall keep my judgments, and do them.')
    ]
    expect(deck.slideQuoting(ezekiel)).toBe(0)
  })
})

/** Paragraphs as the recogniser handed them over, each its whole text so far, through the follower as the director does: the moves, each taken. */
const recognised = (deck: DeckFollower, lines: Array<[number, string, string]>): Array<DeckMove & { at: number }> => {
  const moves: Array<DeckMove & { at: number }> = []
  for (const [seconds, line, text] of lines) {
    const at = seconds * 1_000
    for (const asked of deck.requests(line, text, at)) {
      moves.push({ ...asked, at: seconds })
      deck.moved(asked.to, at, asked.why)
    }
    const fresh = deck.fresh(line, text)
    const move = fresh ? deck.hear(fresh, at) : null
    if (move) {
      moves.push({ ...move, at: seconds })
      deck.moved(move.to, at, move.why)
    }
  }
  return moves
}

describe('a word the recogniser puts right', () => {
  /*
   * 13 Sep, 60:02: "Talk about the prodigal song", put right as the paragraph
   * settled, "Will we talk about the prodigal son?": the eighth slide's last
   * line said as written. Heard as they arrived, "son" came after "song", and
   * the line never read as written; the words took the deck there a minute
   * later.
   */
  it('replaces the word it corrects', () => {
    const deck = new DeckFollower(imported('september', SEPTEMBER_LATER))
    deck.sync(0, min(54, 57))
    expect(
      recognised(deck, [
        [3599.6, 'p298', 'Name of Jesus'],
        [3600.1, 'p298', 'Name of Jesus Christ'],
        [3601.2, 'p298', 'Mighty name of Jesus Christ.'],
        [3601.8, 'p299', 'Talk about the'],
        [3602.4, 'p299', 'Talk about the prodigal'],
        [3602.9, 'p299', 'Talk about the prodigal song'],
        [3604.1, 'p299', 'Talk about the prodigal song'],
        [3604.7, 'p299', 'Will we talk about the prodigal son?'],
        [3605.2, 'p300', 'Last'],
        [3605.7, 'p300', 'Last week']
      ])
    ).toEqual([{ to: 1, why: 'words', at: 3604.7 }])
  })
})

describe('a point named', () => {
  /*
   * 8 Nov, 51:33: "…from that fourth man in the fire, point number one, very
   * quickly on getting help": the seventh slide, whose lines are its points,
   * "Point 1: Activated by Uncompromising Faith" the first, under "Outline 2
   * Focus". The words alone took the deck there twelve seconds later.
   */
  it('is the next slide when a line of it is that point', () => {
    const deck = new DeckFollower(imported('november', NOVEMBER))
    deck.sync(3, min(50, 18))
    expect(
      recognised(deck, [
        [3090, 'p821', 'You are going to'],
        [3091.1, 'p821', 'You are going to get help from that'],
        [3092.2, 'p821', 'You are going to get help from that fourth man in the fire'],
        [3093.3, 'p821', 'You are going to get help from that fourth man in the fire point number one'],
        [3093.9, 'p821', 'You are going to get help from that fourth man in the fire point number one very quickly']
      ])
    ).toEqual([{ to: 4, why: 'point', at: 3093.3 }])
  })

  // Not when the slide up has that point too: the outline listing them, or the point's own slide.
  it('not when the slide up has it', () => {
    const deck = new DeckFollower(imported('november', NOVEMBER))
    deck.sync(4, min(52, 0))
    expect(deck.requests('p900', 'And so point number one.', min(52, 30))).toEqual([])
  })
})

/* 13 May: The Indwelling Spirit — its fourth to seventh slides. */
const MAY13 = [
  'The Indwelling Spirit – God Living Within the Believer\nKey Texts: Romans 8:9–11; 1 Corinthians 6:19',
  'Review & Transition\nWeek 1: God gave us a new heart\nWeek 2: God now lives in that new heart\nEmphasis: Christianity is not just changed desires, but God’s presence within!',
  'The Spirit Defines True Belonging to Christ\nThe indwelling Spirit is not optional—it is the evidence of salvation. Rom 8:9\nA believer is one in whom God dwells. 1Jn 4:13\nPaul teaches that Christianity is not external identity but internal habitation. Eph 1:13\nReal-Life Application',
  'The Spirit Makes the Believer God’s Dwelling Place\nBut in salvation, God doesn’t just visit—He moves in permanently.\nThe believer becomes God’s living temple. This shifts identity from visiting God to hosting His presence. 1Cor 6:19\nGod no longer primarily dwells in temples made with hands. 2Cor 6:16, Eph 2:22\nReal-Life Application'
]

describe('a verse the slide just left carries', () => {
  /*
   * 13 May, 24:26: the fourth slide's Romans 8:9-11 read, "that was where we
   * ended last week ... this new heart" took the deck on to the fifth, a
   * review of last week; 1 Corinthians 6:19, the fourth's other text, read
   * at 24:57, took it on to the seventh, which quotes it too. The operator
   * kept the fourth up until 25:52.
   */
  const corinthians = [
    verse('1 Corinthians', 6, 19, 'What? know ye not that your body is the temple of the Holy Ghost which is in you, which ye have of God, and ye are not your own?')
  ]

  it('takes the deck back to it, when the words alone took the deck on', () => {
    const deck = new DeckFollower(imported('may13', MAY13))
    deck.sync(0, min(22, 48))
    deck.moved(1, min(24, 26), 'words')
    expect(deck.slideQuoting(corinthians)).toBe(0)
  })

  it('not when the next slide carries it too', () => {
    const deck = new DeckFollower(imported('may13', MAY13))
    deck.sync(0, min(22, 48))
    deck.moved(1, min(24, 26), 'words')
    expect(deck.slideQuoting([verse('Romans', 8, 9, 'But ye are not in the flesh, but in the Spirit, if so be that the Spirit of God dwell in you.')])).toBe(2)
  })

  it('nor when the slide up was put there by the operator', () => {
    const deck = new DeckFollower(imported('may13', MAY13))
    deck.sync(0, min(22, 48))
    deck.sync(1, min(24, 26))
    expect(deck.slideQuoting(corinthians)).not.toBe(0)
  })
})

/* 12 Jul: Jesus our Solid Foundation — its third to fifth slides. */
const JULY_FOUNDATION = [
  'What is a Foundation?\nThe base or support upon which something else is built\nPhysical, spiritual or moral\nLowest load-bearing part of a building\nIt must be strong',
  'Needs for Foundations to be strong\nMatthew 7:24-25 (NLT) 24“Anyone who listens to my teaching and follows it is wise, like a person who builds a house on solid rock.',
  'A structure can collapse if its foundation is weakened\nPsalm 11:3 If the foundations are destroyed, what can the righteous do?'
]

describe('the next slide asked for', () => {
  /*
   * 12 Jul, 46:15: the words took the deck to the fourth slide, and at 46:39
   * "Next slide." asked for it: the preacher, watching the livestream's
   * screens, still had the third. The fourth's own words came after.
   */
  it('before the words that took the deck on are borne out, is the slide they took it to', () => {
    const deck = new DeckFollower(imported('july', JULY_FOUNDATION))
    deck.sync(0, min(45, 14))
    deck.moved(1, min(46, 15), 'words')
    expect(deck.requests('p229', 'Next slide. If you look at the script building you have seen there', min(46, 39))).toEqual([])
    // Asked for, the slide is borne out: the next request is for the one after it.
    expect(deck.requests('p240', 'Next slide.', min(48, 9))).toEqual([{ to: 2, why: 'next' }])
  })

  it('goes on from a slide the operator put up', () => {
    const deck = new DeckFollower(imported('july', JULY_FOUNDATION))
    deck.sync(0, min(45, 14))
    deck.sync(1, min(46, 39))
    expect(deck.requests('p240', 'Next slide.', min(48, 9))).toEqual([{ to: 2, why: 'next' }])
  })
})

/* 2 Aug: Mountain, Be Moved! — its first three slides. */
const AUGUST = [
  'MOUNTAIN,\nBE MOVED!\nZECHARIAH 4:6-10',
  'THE KEY TEXT\nWho are you, O great mountain? Before Zerubbabel you shall become a plain! And he shall bring forth the capstone With shouts of “Grace, grace to it!”\nZECHARIAH 4:7 NKJV',
  'INTRODUCTION\nEvery Generation Faces Mountains\nUncertainty about\nthe future\nFinancial pressure &\nfamily challenges\nNot all mountains are the same; every mountain requires a unique approach.'
]

describe('the next slide asked for just after a verse took the deck there', () => {
  /*
   * 2 Aug, 39:22: "the text is taken from Zechariah chapter 4", which the
   * title names and the key text's slide prints, took the deck to the key
   * text; "So on the next slide." at 39:31 asked for it, and took the deck on
   * to the introduction, preached two minutes later.
   */
  it('is that slide', () => {
    const deck = new DeckFollower(imported('august', AUGUST))
    deck.sync(0, min(39, 1))
    deck.moved(1, min(39, 22), 'verse')
    expect(deck.requests('p28', 'So on the next slide.', min(39, 31))).toEqual([])
    expect(deck.requests('p40', 'Next slide.', min(41, 16))).toEqual([{ to: 2, why: 'next' }])
  })

  it('but not long after', () => {
    const deck = new DeckFollower(imported('august', AUGUST))
    deck.sync(0, min(39, 1))
    deck.moved(1, min(39, 22), 'verse')
    expect(deck.requests('p40', 'Next slide.', min(41, 16))).toEqual([{ to: 2, why: 'next' }])
  })
})

/* 30 Aug: Faith to Take the Mountain — its fourth to sixth slides, headings only. */
const MOUNTAIN = [
  'THE TIMELINE – FROM THE WILDERNESS TO CANAAN\nThe promise was given — but the possession took time (process).',
  'LESSONS FROM CALEB',
  '1. Don’t Let Past Victories Become Today’s Obstacles\nCaleb was grateful, but never complacent.'
]

describe('a point named a slide or more ahead', () => {
  /*
   * 30 Aug, 42:23: "lesson number one", an aside while the fourth slide, the
   * timeline, was preached, took the deck past the fifth, "Lessons from
   * Caleb", to the sixth, the first lesson's, and the words then took it
   * further on; the first lesson came two and a half minutes later.
   */
  it('is not the point being begun', () => {
    const deck = new DeckFollower(imported('mountain', MOUNTAIN))
    deck.sync(0, min(41, 37))
    expect(deck.requests('p300', 'So lesson number one, and I will come back to it.', min(42, 23))).toEqual([])
  })

  it('but the next slide is', () => {
    const deck = new DeckFollower(imported('mountain', MOUNTAIN))
    deck.sync(1, min(43, 58))
    expect(deck.requests('p320', 'Lesson number one.', min(44, 52))).toEqual([{ to: 2, why: 'point' }])
  })
})

/* Slides headed by a point's name and number, in figures or words. */
const LESSONS = ['LESSON 1 – Begin with prayer', 'LESSON 2 – Keep the word', 'LESSON 3 – Stand firm']
const REASONS = ['Why we give', 'REASON ONE: It is commanded', 'REASON TWO: It blesses others']

describe('a slide headed with a lesson or reason by number', () => {
  it('is the next slide when that lesson is named', () => {
    const deck = new DeckFollower(imported('lessons', LESSONS))
    deck.sync(1, min(30, 0))
    expect(deck.requests('p1', 'Lesson number three.', min(34, 0))).toEqual([{ to: 2, why: 'point' }])
  })

  it('and when the heading has the number in words', () => {
    const deck = new DeckFollower(imported('reasons', REASONS))
    deck.sync(1, min(30, 0))
    expect(deck.requests('p1', 'Reason two.', min(34, 0))).toEqual([{ to: 2, why: 'point' }])
  })

  it('but not a slide or more ahead', () => {
    const deck = new DeckFollower(imported('lessons', LESSONS))
    deck.sync(0, min(30, 0))
    expect(deck.requests('p1', 'Lesson number three.', min(34, 0))).toEqual([])
  })
})

/* 2 Sep: The New Creation in the Workplace & Society — its fifth and sixth slides, headings only. */
const WORKPLACE = ['Believers in the Workplace', 'Diligence and Godly Example']

describe('back to the slide', () => {
  /*
   * 2 Sep, 57:46: with a verse on the livestream, "Yes, next slide, please.
   * Quickly, let's go back to that slide.": the preacher wanted the slides
   * back, not the next one, and the sixth was begun seven minutes later. The
   * app had the fifth up, and went on to the sixth.
   */
  it('just after "next slide" takes back the slide it went on to', () => {
    const deck = new DeckFollower(imported('workplace', WORKPLACE))
    deck.sync(0, min(51, 2))
    expect(deck.requests('p500', 'Yes, next slide, please.', min(57, 46))).toEqual([{ to: 1, why: 'next' }])
    deck.moved(1, min(57, 46), 'next')
    expect(deck.requests('p500', "Yes, next slide, please. Quickly, let's go back to that slide.", min(57, 50))).toEqual([{ to: 0, why: 'back' }])
  })

  // 2 Sep, 72:56, a verse up: "let's go back to the slide, please" asks for the slide up, again.
  it('is otherwise the slide up, again', () => {
    const deck = new DeckFollower(imported('workplace', WORKPLACE))
    deck.sync(1, min(64, 38))
    expect(deck.requests('p600', "Let's go back to the slide, please, quickly.", min(72, 56))).toEqual([{ to: 1, why: 'again' }])
  })
})

describe('a slide a verse took the deck back from', () => {
  /*
   * 13 May, 24:56: 1 Corinthians 6:19 took the deck back to the fourth slide
   * from the review the recap's words had put up; at 25:24 the same talk of
   * last week's new heart took it there again, 22 s before the review was
   * begun, "so week one, we said God gave us a new heart".
   */
  it('is not gone on to again on words alone for a minute', () => {
    const deck = new DeckFollower(imported('may13', MAY13))
    deck.sync(0, min(22, 48))
    deck.moved(1, min(24, 30), 'words')
    deck.moved(0, min(24, 56), 'verse')
    expect(preach(deck, 'That was where we ended last week. This new heart that we have right now, God gave it to us last week.', min(25, 20))).toEqual([])
  })

  it('but is on its own lines', () => {
    const deck = new DeckFollower(imported('may13', MAY13))
    deck.sync(0, min(22, 48))
    deck.moved(1, min(24, 30), 'words')
    deck.moved(0, min(24, 56), 'verse')
    expect(preach(deck, 'So week one, we said God gave us a new heart.', min(25, 46))).toEqual([{ to: 1, why: 'words' }])
  })
})
