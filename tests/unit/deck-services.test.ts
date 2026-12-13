/**
 * Following a sermon's deck on the words of recorded services: the slides of
 * the deck each was preached from, as the importer gives them, and the words
 * as the recogniser heard them over the moment the livestream shows.
 */
import { describe, expect, it } from 'vitest'
import { textSlide } from '../../src/shared/defaults'
import type { ServiceItem } from '../../src/shared/types'
import { DeckFollower, takesFromVerse, VERSE_FIRST_MS, wordsOf, type DeckMove } from '../../src/main/services/director/deck'

/** A deck as the PowerPoint importer gives it: each slide's notes are its words, then any speaker's notes. */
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
      deck.moved(move.to, when)
    }
  }
  return moves
}

const min = (m: number, s: number): number => (m * 60 + s) * 1_000

/* 12 Apr: Humility and Obedience, Pathway to Excellence — its third to sixth slides. */
const APRIL = [
  'Created by His Excellency for His Excellency\nGen 1:31: The man God made was excellent,\nIsaiah 43:7 God created him for His glory,\nThe man radiated Excellence and Glory in the Garden of Eden\nSin of disobedience came, and the excellence was lost',
  'Mission accomplished on Calvary\nNeed for restoration of man’s excellence\nThe guilt and burden of sin must be removed\nChrist came for this purpose – The Lamb of God who takes away the sin of the world!\nHis death on Calvary proved God to be both merciful and just',
  'Divine Restoration through Obedience\nRom. 5:19 Christ’s Obedience restored us to good standing with God.\nHeb. 5:8-9 Jesus obeyed despite suffering became the source of eternal salvation for all',
  'Excellence is a calling of God\nHeb 5:4-5 - A calling by God for those who are obedient\nThe Easter story underscores the depth of God’s love for us\nIsaiah 60:15 I will make you an eternal excellence, A joy of many generations.'
]

describe('a word the recogniser puts right', () => {
  /*
   * 12 Apr, after the prayer: "this message is titled Umili…" settled as
   * "…titled Umili Humility and obedience". The settled paragraph is a word
   * longer, so counting words by their place heard the last one again and
   * never "Humility".
   */
  it('is heard again when the paragraph settles', () => {
    const deck = new DeckFollower(imported('april', APRIL))
    expect(deck.fresh('p6', 'we are praying. Again, as I said, this message is titled Umili')).toBe('praying. Again, message titled Umili')
    expect(deck.fresh('p6', 'we are praying. Again, as I said, this message is titled Umili And obedience pathway to excellence')).toBe(
      'obedience pathway excellence'
    )
    expect(
      deck.fresh('p6', 'we are praying. Again, as I said, this message is titled Umili Humility and obedience, pathway to excellence.')
    ).toBe('Humility')
  })

  it('leaves a paragraph that only grows as it was', () => {
    const deck = new DeckFollower(imported('april', APRIL))
    expect(deck.fresh('p1', 'Today I am gonna talk about humility')).toBe('Today gonna talk about humility')
    expect(deck.fresh('p1', 'Today I am gonna talk about humility and obedience')).toBe('obedience')
    expect(deck.fresh('p1', 'Today I am gonna talk about humility and obedience')).toBe('')
  })
})

describe('going back', () => {
  /*
   * 12 Apr, 43:22-43:50: the fifth slide up, the preacher sums up the third,
   * five minutes after it was left — "we are created by this excellency for
   * his excellency … disobeyed God in the garden of Eden, you and I lost the
   * excellency" — and the operator keeps the fifth up. Going back on words
   * like these took the deck to the third slide on three recorded services
   * while the operator stayed where the sermon was.
   */
  it('does not go back to a slide left minutes ago because the sermon looks back on it', () => {
    const deck = new DeckFollower(imported('april', APRIL))
    deck.sync(0, min(36, 30))
    deck.sync(1, min(38, 30))
    deck.sync(2, min(43, 22))
    const recap =
      'So there was a divine restoration through obedience. Jesus Christ through a beautiful Obedience restores you and I back to his excellence because we are created by this excellency for his excellency. ' +
      "So that's why I said today obedience is key. Jesus actually showed Sure, the pathway to being the To be the excellent man that God created. " +
      "Roma chapter chapter five verse nineteen For as by one's man disobedience many were misinham disobeyed God in the garden of Eden you and I lost the excellency"
    expect(preach(deck, recap, min(43, 23))).toEqual([])
  })

  // A wrong move is still put right: the slide it left was up a moment ago.
  it('goes back to a slide that was up lately when its words are preached', () => {
    const deck = new DeckFollower(imported('april', APRIL))
    deck.sync(0, min(36, 30))
    deck.moved(1, min(37, 0))
    const third =
      'God created him for his glory. The man God made was excellent, he radiated excellence and glory in the garden of Eden, ' +
      'and then the sin of disobedience came, and the excellence was lost.'
    expect(preach(deck, third, min(37, 20))).toEqual([{ to: 0, why: 'words' }])
  })
})

/* 8 Nov: The Fourth Man in the Fire — its seventh to ninth slides, each with the speaker's notes the deck put under it, less its pictures' file paths. */
const NOVEMBER = [
  'Outline 2 Focus\nGetting His Help\nGod’s help is released through faith, obedience, and surrender.\nPoint 1: Activated by Uncompromising Faith\nThey boldly declared God was able to deliver them — and even if not, they would not bow. Radical faith moved heaven.\nHebrews 11:6 • Mark 11:24\nPoint 2: Obtained through Radical Obedience\nGod’s help is tied to obeying His word. They refused idols whatever the cost, and He wrapped them in protection.\nIsaiah 1:19 • Acts 5:29\nPoint 3: Released through Complete Surrender\nThey surrendered their lives to God (“but if not…”). When we stop saving ourselves, His supernatural help takes over.\nProverbs 3:5-6 • Luke 22:42' +
    '\n\nFinding Him, Point 1: Found in the Place of Complete Separation. The manuscript describes the Hebrew men’s refusal to adopt Babylon’s standards or worship the king’s idol. Connect their public stand with a heart committed to God. Supporting KJV Scripture from source, 2 Corinthians 6:17: Wherefore come out from among them, and be ye separate, saith the Lord, and touch not the unclean thing; and I will receive you. Joshua 24:15 ends with the resolve that the speaker’s household will serve the Lord. Transition: separation may bring pressure, and God’s presence remains available in that trial.' +
    '\nSource: Msg Nov 8 - The Fourth Man in the Fire.docx, Message Nov 8, 2026, supplied by the user.\nVisual: AI-generated Christian-themed artistic illustration.',
  'REMAINING CONNECTED\nFocus on\nHis presence\n“Thou wilt keep him in perfect\npeace, whose mind is stayed\non thee: because he trusteth\nin thee.”\nIsaiah 26:3 (KJV)\nOur attention rests on Jesus\nwhile the trial continues.' +
    '\n\nRemaining Connected, Point 1: Keeping Your Focus on His Presence. The manuscript draws attention to the men walking in the furnace and uses this as an application about fellowship with Christ during trouble. Keep the distinction between the biblical observation and the sermon’s application. Isaiah 26:3 promises perfect peace to the person whose mind remains on God because that person trusts Him. Hebrews 12:2 directs believers to look to Jesus, the author and finisher of faith. Invite listeners to identify what currently captures their attention and to bring that concern to Christ.' +
    '\nSource: Msg Nov 8 - The Fourth Man in the Fire.docx, Message Nov 8, 2026, supplied by the user.\nVisual: AI-generated Christian-themed artistic illustration.',
  'Point 1: Focus on His Presence, Not the Heat\nPoint 2: Maintain a Confession of Praise\nPoint 3: Endure to the End with Patience\nThey were walking in the fire, fellowshiping with the Son of God. Look to Jesus, not your problems.\nThe fire burned only their ropes. Offer a sacrifice of praise, which binds you closer to Him.\nThey waited until the king called them out. Endure the process until God opens the door.\nIsaiah 26:3 • Hebrews 12:2\nHebrews 13:15 • Psalm 34:1\nJames 1:4 • Matthew 24:13\nOutline 3 Focus – Remaining Connected to Him\nEven in the fire, we stay connected through presence, praise, and patience.' +
    '\n\nGetting His Help, Point 1: Uncompromising Faith. The manuscript recounts the Hebrew men’s confidence that God could deliver them, together with their resolve that even if He did not, they would not bow. Emphasize trust in God’s ability without making loyalty conditional on the desired outcome. Hebrews 11:6 in the source calls believers to believe that God is and that He rewards those who diligently seek Him. Mark 11:24 connects prayer with believing. Transition: faith takes visible form through obedience.' +
    '\nSource: Msg Nov 8 - The Fourth Man in the Fire.docx, Message Nov 8, 2026, supplied by the user.'
]

describe("a slide's speaker notes", () => {
  /*
   * 8 Nov, 51:39-52:25: the seventh slide's first point preached, in its own
   * words, as the recogniser handed them over. The ninth slide's notes are
   * the seventh's manuscript, and every slide's notes end with where the deck
   * came from, "The Fourth Man in the Fire". Counted as the slides' own
   * words, the ninth's led the seventh by enough once "fourth man" was said
   * to move the deck on, to the eighth, while the operator kept the seventh
   * up for five more minutes.
   */
  it('count for less than what the slide shows', () => {
    const deck = new DeckFollower(imported('november', NOVEMBER))
    deck.sync(0, min(51, 23))
    const heard: Array<[number, number, string]> = [
      [51, 39, 'faith... Must uncompromising'],
      [51, 43, 'activated uncompromising fate faith.'],
      [51, 48, 'dead Hebrew boys threatened told Nebuchadnezzar.'],
      [51, 50, 'Recognize boldly God able deliver'],
      [51, 54, "Nebraska Even didn't even didn't."],
      [51, 57, 'still bow'],
      [52, 0, 'Compromising faith Uncompromising'],
      [52, 3, 'Somebody Hello, Bible says without faith impossible please God'],
      [52, 9, 'Hebrews Mark chapter. verse mark chapter verse'],
      [52, 14, 'Bible says therefore say whatsoever things desire'],
      [52, 18, 'pray believe receive'],
      [52, 23, 'get help mechanics getting help'],
      [52, 25, 'fourth man']
    ]
    expect(heard.flatMap(([m, s, words]) => deck.hear(words, min(m, s)) ?? [])).toEqual([])
  })
})

/* 6 May: A New Heart and New Desires — its seventh to tenth slides. The eighth and ninth are SmartArt under one title. */
const MAY = [
  'New Heart Learns to Live Dependently\nEzekiel 36:27 “I will put My Spirit within you and cause you to walk in My statutes.”\nGod doesn’t just give a new heart; He indwells and sustains the life it produces.\nScriptures\nRomans 8:10–11\nThe Spirit gives ongoing life and power to believers.\n2 Corinthians 3:5–6\nOur sufficiency comes from God, through the Spirit—not ourselves.\nDrive-It-Home Emphasis\nThe Christian life is not “God helping me do better,” but God living life through me. Galatians 2: 19 - 20',
  'Paul’s Journey to a New Heart and New Desires',
  'Paul’s Journey to a New Heart and New Desires',
  'Key Summary Statements\nThe heart is the source of life\nGod gives a new heart by grace\nNew hearts have new desires\nDelight sustains transformation\nThe Spirit empowers daily living\nFIX YOUR EYES ON\nJESUS'
]

describe('two slides that say the same', () => {
  /*
   * 6 May, 59:00-59:22, eleven minutes into the eighth slide: the summary's
   * words lead, and the follower went on as far as the next slide, the
   * ninth — the same title over another diagram — three minutes before the
   * operator did. Nothing said can tell the two apart.
   */
  it('does not go on to the twin of the slide up because a later slide leads', () => {
    const deck = new DeckFollower(imported('may', MAY))
    deck.sync(0, min(44, 6))
    deck.sync(1, min(48, 22))
    const words =
      "It doesn't matter about it. about him anymore It's about what brings glory to God. And until. that new heart is in place. The desire that will continue to flow will not be consistent. " +
      'With the things of God. It is that new heart that translates to that new desire. Trusting the Lord is speaking to somebody tonight in the mighty name of Jesus. ' +
      'And the last point that I made earlier. And we can reflect that in life of Paul. That became poor. Is that yeah now you be the the new heart now begins to live dependent On God it is sustained by fellow'
    expect(preach(deck, words, min(58, 53))).toEqual([])
  })
})

/* 19 Jul: Christ Our Solid Foundation — its fourth and fifth slides. */
const JULY = [
  'Let’s Examine The Materials\n1. Wood, Hay & Stubble\n1 Corinthians 3:12-13\nCommon, cheap, and quick to gather – and they burn quickly.\nLiving for temporary gains – Philippians 3:19; 1 Timothy 6:5\nBuilding a reputation without building character – Matthew 23:27-28\nActivity without intimacy – Isaiah 29:13\nBuilding with hypocrisy and emotions',
  '2. Gold, Silver & Precious Stones\nText: 1 Corinthians 3:12-13\nRefined, costly, and able to pass through intense heat without being destroyed.\nSound doctrine and Spirit-produced character – Psalm 12:6; Galatians 5:22-23\nGod builds with precious stones – Isaiah 28:16; Revelation 21:19-21\nThese survive the fire - 1 Corinthians 3:14'
]
const TIMOTHY_6_5 =
  'Perverse disputings of men of corrupt minds, and destitute of the truth, supposing that gain is godliness: from such withdraw thyself.'

describe('back on the slide after a verse', () => {
  /*
   * 50:59: 1 Timothy 6:5 read and put up over the fourth slide, which cites
   * it. 51:11: "That's a weak foundation to build with. What does it also
   * mean to build wood and… reputation without character" — the fourth
   * slide's words again, and the operator had it back up at 51:10.
   */
  it('is the slide up being preached again, in words that are not the verse', () => {
    const deck = new DeckFollower(imported('july', JULY))
    deck.sync(0, min(50, 4))
    const verse = wordsOf(TIMOTHY_6_5)
    deck.hear('Answer to prayers, the goodness of God. They seek. They see gain as godliness, according to 1 Timothy 6, verse 5.', min(51, 2))
    expect(deck.backOnSlide(min(51, 2), verse)).toBe(false)
    deck.hear("That's a weak foundation to build with. What does it also mean to build wood and stop.", min(51, 9))
    deck.hear('Reputation without character', min(51, 11))
    expect(deck.backOnSlide(min(51, 11), verse)).toBe(true)
  })

  /*
   * 6 May, 52:24: 2 Corinthians 4:6 read over the eighth slide, "Paul's
   * Journey to a New Heart and New Desires", and explained in the verse's own
   * word: "…that can cause that new heart, so that the desires now become
   * automatically transformed". The operator kept the verse up until the
   * next point began, "In Saul's journey… to a new heart and a new desire",
   * and had the slide back at 53:14; counting the verse's "hearts" as the
   * slide's, the app had it back at 52:52, with the verse still being
   * explained.
   */
  it('is not the verse being explained in its own words', () => {
    const deck = new DeckFollower(imported('may', MAY))
    deck.sync(0, min(44, 6))
    deck.sync(1, min(48, 22))
    const verse = wordsOf(
      'For God, who commanded the light to shine out of darkness, hath shined in our hearts, to give the light of the knowledge of the glory of God in the face of Jesus Christ.'
    )
    // The deck stays on the eighth slide throughout: whether the preacher is back on it is the question.
    const heard = (text: string, at: number): boolean => {
      expect(preach(deck, text, at)).toEqual([])
      return deck.backOnSlide(at + Math.ceil(text.split(/\s+/).length / 4) * 1_000, verse)
    }
    expect(
      heard(
        '2 Corinthians chapter 4, verse 6. It said, For God who commanded the light to shine out of darkness. Who has shown in our hearts to give the light of the knowledge of the glory of God in? the face of Jesus Christ. ' +
          'It takes divine intervention. It is the intervention. Of God that can cause that regenerated heart that can cause that new heart so that the desires now become automatically transformed, not mechanically anymore.',
        min(52, 31)
      )
    ).toBe(false)
    expect(
      heard(
        'The heart becomes generated in the image of God, the desire The desires that come out of it are things. Are things that are consistent with the word of God? of God. Praise the Lord. ' +
          "Point number three. In Saul's journey from Being Saul to becoming Paul, from that old heart to a new heart and a new desire.",
        min(53, 0)
      )
    ).toBe(true)
  })
})

describe('a verse the app put up over the deck', () => {
  it('gives way at once to a slide asked for or quoting the verse being read', () => {
    expect(takesFromVerse('next', 0)).toBe(true)
    expect(takesFromVerse('goto', 1_000)).toBe(true)
    expect(takesFromVerse('verse', 1_000)).toBe(true)
  })

  it('gives way to the slide being preached once it has been up long enough to read', () => {
    expect(takesFromVerse('words', VERSE_FIRST_MS - 1_000)).toBe(false)
    expect(takesFromVerse('words', VERSE_FIRST_MS)).toBe(true)
  })
})
