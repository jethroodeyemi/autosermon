/**
 * A testimony is not a song because it says "praise God".
 *
 * s01, 2 Oct, NVIDIA engine, in the testimonies after the sheet had left
 * worship. At 50:19 a testimony closed "Can we give God some praise for
 * healing in the house? Hallelujah. Praise God. Praise God." and the church's
 * praise medley "Thank You Lord" went up over nothing on its slide 9, "...to
 * give You praise oh God You are good": three pairs, every one of them two of
 * the pulpit's words. At 60:45 "So I just want to thank God", the gate hearing
 * speech in The WORD, the model named the same medley and the line's "just
 * want" and "want thank" bore it out. At 120:39 a birthday prayer's "And we
 * just want to say thank you" entered I've Come Back To Say.
 *
 * `pulpitOnly` keeps a line of the pulpit's words alone from entering a song
 * outside an item that sings, and `modelHeard` takes a model's answer there
 * only while the gate heard music. A testimony giver who sings is still read:
 * "I Will Not Be Silent" at 47:29, in the same part of the service.
 */
import { describe, expect, it } from 'vitest'
import { SongEntry, SongIndex, modelHeard, pulpitOnly, shouldFollow } from '../../src/main/services/director/songs'
import type { ServiceItem } from '../../src/shared/types'

const song = (id: string, ...slides: string[]): ServiceItem =>
  ({
    id,
    kind: 'song',
    name: id,
    slides: slides.map((text, i) => ({ id: `${id}-${i}`, kind: 'text', layers: [{ id: `${id}-${i}-t`, kind: 'text', text }] }))
  }) as unknown as ServiceItem

// The first twelve slides of the medley as the s01 playlist had it.
const thankYouLord = song(
  'thank-you-lord',
  "THANK YOU, LORD\nI come before You today\nAnd there's just one thing that I want to say Thank you, Lord\nThank you, Lord",
  'For all you’ve given to me\nFor all the blessings that I cannot see Thank you, Lord\nThank you, Lord',
  'With a grateful heart With a song of praise With an outstretched arm I will bless your name (X2)',
  'Thank you, Lord\nI just wanna thank you, Lord Thank you, Lord\nI just wanna thank you, Lord Thank you, Lord',
  'For all you’ve done in my life\nYou took my darkness and gave me your light Thank you, Lord\nI just want to thank you Lord',
  'With a grateful heart With a song of praise With an outstretched arm I will bless your name (X2)',
  'Thank you, Lord\nI just wanna thank you, Lord Thank you, Lord\nI just wanna thank you, Lord Thank you, Lord',
  'TOO MANY REASONS',
  'I’ve got too many reasons to give You praise oh God You are good\nToo many reasons to give You praise oh God You are good\n(x2)',
  'I’ve got plenty plenty reasons to give You praise oh God You are good\nToo many reasons to give You praise oh God You are good',
  'PRAISE HIM\nPraise the Lord (Praise the Lord) Praise the Lord (Praise the Lord) Praise His holy name (Praise Him)\nPraise His holy name (Praise the Lord) X2',
  'PRAISE THE LORD\nPraise the Lord\nOh, my soul (c’mon) Praise the Lord\nOh, my soul (hey)'
)
const notSilent = song(
  'i-will-not-be-silent',
  'You Lord, You are worthy\nAnd no one can worship You for me',
  'For all the things You’ve done for me\nAnd no one can worship You for me',
  'Here’s my worship\nAll of my worship',
  'Receive my worship\nAll of my worship',
  'And I will not be silent\nI will always worship You',
  'As long as I am breathing\nI will always worship You',
  'You Lord, You are worthy'
)

describe('the pulpit’s own words', () => {
  const index = new SongIndex([thankYouLord, notSilent])

  it('enter nothing from a testimony outside an item that sings', () => {
    // 50:19, "Our Family Specials": the director's half minute of settled lines, nothing up, the gate at 0.64.
    const heard =
      "for you, how much more me? If they won't give you stone instead of bread, how much more me? So, I just want to encourage someone today. " +
      "I'm praise the Lord. Can we give God some praise for healing in the house? Hallelujah. Praise God. Praise God."
    const m = index.match(heard, null)!
    expect(m.itemId).toBe('thank-you-lord')
    // Over the entry bar on its own,
    expect(new SongEntry().observe(m.itemId, 0, shouldFollow(m, false, true), m.fresh, m.cover, m.hits, 0.64)).toBe(true)
    // on pairs that are all the pulpit's.
    expect(m.stock).toBe(m.pairs)
    expect(pulpitOnly(m)).toBe(true)
  })

  it('still read a testimony giver who sings', () => {
    // 47:29, the same part of the service: "As long as I am breathing, I will always worship You".
    const heard = 'Lord, I will. know. I will. always That the Lord is the Lord. warmer the glory. long as I am. breathing through. I will live. alone. always worship.'
    const m = index.match(heard, null)!
    expect(m.itemId).toBe('i-will-not-be-silent')
    expect(m.pairs).toBeGreaterThanOrEqual(3)
    expect(m.stock).toBe(0)
    expect(pulpitOnly(m)).toBe(false)
  })

  it('nor from a prayer’s “we just want to say thank you”', () => {
    // 120:39, the closing item: a birthday prayer, the gate at 0.36, and the second file of the s01 medley.
    const comeBack = song(
      'come-back-to-say',
      'You get the glory\nYou get the praise',
      'You take the honor\nI just want to say, thank You',
      'I’ve come back to say, thank You\nThank You Lord, thank You'
    )
    const heard =
      'Let’s just say a quick prayer for our friends and family here. Father, we thank you. We thank you because in this month you decided to bless the earth, ' +
      'to bless the world with. children made in your image. They’re standing here today. And we just want to say thank you.'
    const m = new SongIndex([thankYouLord, notSilent, comeBack]).match(heard, null)!
    expect(m.itemId).toBe('come-back-to-say')
    expect(new SongEntry().observe(m.itemId, 0, shouldFollow(m, false, true), m.fresh, m.cover, m.hits, 0.36)).toBe(true)
    expect(pulpitOnly(m)).toBe(true)
  })

  it('count a pair as the pulpit’s only when both of its words are', () => {
    // "Long as I am breathing" is nobody's formula.
    const m = index.match('As long as I am breathing I will always worship you', null)!
    expect(m.itemId).toBe('i-will-not-be-silent')
    expect(m.stock).toBe(0)
    // "Praise the Lord, oh my soul": "Lord soul" is the song's own.
    const praise = index.match('Praise the Lord, oh my soul. Praise the Lord, oh my soul.', null)!
    expect(praise.itemId).toBe('thank-you-lord')
    expect(praise.stock).toBeGreaterThan(0)
    expect(pulpitOnly(praise)).toBe(false)
  })
})

describe('a song the model names', () => {
  it('is taken outside an item that sings only while the gate heard music', () => {
    // 60:45, The WORD: the gate called 0.09 of the last ten seconds voiced.
    expect(modelHeard(true, 0.09, false)).toBe(false)
    expect(modelHeard(true, 0.49, false)).toBe(false)
    expect(modelHeard(true, 0.5, false)).toBe(true)
  })

  it('as before inside one, or with no gate reporting', () => {
    expect(modelHeard(true, 0, true)).toBe(true)
    expect(modelHeard(false, 0, false)).toBe(true)
  })
})
