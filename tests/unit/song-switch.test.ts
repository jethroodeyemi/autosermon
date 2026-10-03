/**
 * When a settled line may switch songs on two word pairs.
 *
 * `SongEntry` asks three fresh pairs of any line that would put a song up, and
 * a worship set moving on to its next song mostly produces two. `switchesSooner`
 * lets two be enough for a switch only: while the sheet sings, the gate hears
 * music, the song up has gone fifteen seconds without a settled line's own new
 * words agreeing, and under forty-five without any line agreeing at all. Each
 * guard is one row here, at its edge.
 */
import { describe, expect, it } from 'vitest'
import {
  ANNOUNCED_MS,
  SONG_ANNOUNCED,
  SWITCH_AFTER_MS,
  SongEntry,
  SongIndex,
  announcedEntry,
  shouldFollow,
  switchesSooner,
  type SongMatch
} from '../../src/main/services/director/songs'
import type { ServiceItem } from '../../src/shared/types'

/** The director's SONG_STALE_MS, which it passes as the cap. */
const SONG_STALE_MS = 45_000

const line = (fresh: number, cover: number, novel = fresh): SongMatch => ({
  itemId: 'next-song',
  slideIndex: 2,
  confidence: 80,
  margin: 30,
  pairs: fresh,
  fresh,
  novel,
  stock: 0,
  cover,
  hits: 4
})

const passing = { worth: true, singing: true, sung: 15_000, since: 15_000, voiced: 0.5, fresh: 2, novel: 2, cover: 0.2 }
type Case = typeof passing
const switches = (c: Case): boolean =>
  switchesSooner(line(c.fresh, c.cover, c.novel), c.worth, c.sung, c.since, SONG_STALE_MS, c.singing, c.voiced)

describe('switching songs on two word pairs', () => {
  it('switches at the edge of every guard', () => {
    expect(switches(passing)).toBe(true)
    expect(switches({ ...passing, sung: 44_999, since: 44_999 })).toBe(true)
  })

  it('hears the choir stop on the new words, while old words still name the song up', () => {
    // s16, 7637 s: One Thing named with two pairs; My God Is a Good God last sung 39 s before, named 3 s before.
    expect(switches({ ...passing, sung: 39_000, since: 3_000 })).toBe(true)
  })

  it.each([
    ['a line under the per-line bar', { worth: false }],
    ['an item the sheet does not sing', { singing: false }],
    ['a song up sung under fifteen seconds ago', { sung: 14_999 }],
    ['a song up gone forty-five seconds, which the model path answers', { sung: 45_000, since: 45_000 }],
    ['a song up sung long ago but agreed with forty-five seconds ago', { sung: 120_000, since: 45_000 }],
    ['the gate under half voiced', { voiced: 0.49 }],
    ['one fresh pair', { fresh: 1, novel: 1 }],
    ['two fresh pairs, one of them a pair the song up holds on another slide, new words naming nothing', { novel: 1 }],
    ['under a fifth of the line in the slide', { cover: 0.19 }]
  ] as Array<[string, Partial<Case>]>)('refuses %s', (_, change) => {
    expect(switches({ ...passing, ...change })).toBe(false)
  })

  it('is the only way in for such a line: the entry bar still refuses it', () => {
    const m = line(2, 0.3)
    expect(new SongEntry().observe(m.itemId, 0, true, m.fresh, m.cover, m.hits)).toBe(false)
    expect(switchesSooner(m, true, SWITCH_AFTER_MS, SWITCH_AFTER_MS, SONG_STALE_MS, true, 0.5)).toBe(true)
  })
})

const song = (id: string, ...slides: string[]): ServiceItem =>
  ({
    id,
    kind: 'song',
    name: id,
    slides: slides.map((text, i) => ({ id: `${id}-${i}`, kind: 'text', layers: [{ id: `${id}-${i}-t`, kind: 'text', text }] }))
  }) as unknown as ServiceItem

// The two songs as the s13 library has them.
const thouArt = song(
  'how-great-thou-art',
  'O Lord my God, when I in awesome wonder\nConsider all the works Thy Hands have made',
  'I see the stars, I hear the rolling thunder\nThy power throughout the universe displayed',
  'Then sings my soul, My Saviour God, to Thee\nHow great Thou art, How great Thou art',
  'Then sings my soul, My Saviour God, to Thee\nHow great Thou art, How great Thou art',
  'When through the woods and forest glades I wander\nAnd hear the birds sing sweetly in the trees',
  'When I look down from lofty mountain grandeur\nAnd see the brook and feel the gentle breeze',
  'When Christ shall come with shout of acclamation\nAnd take me home, what joy shall fill my heart',
  'Then I shall bow in humble adoration\nAnd then proclaim: "My God, how great Thou art!"'
)
const isOurGod = song(
  'how-great-is-our-god',
  'The splendor of a King\nClothed in majesty',
  'Let all the earth rejoice\nAll the earth rejoice',
  'He wraps Himself in light\nAnd darkness tries to hide',
  'And trembles at His voice\nTrembles at His voice',
  'How great is our God',
  'Sing with me\nHow great is our God',
  'And all will see\nHow great, how great is our God',
  'Age to age He stands\nAnd time is in His hands',
  'Beginning and the end\nBeginning and the end',
  'The Godhead Three in One\nFather, Spirit, Son',
  'The Lion and the Lamb\nThe Lion and the Lamb',
  'Name above all names\nWorthy of our praise',
  'My heart will sing\nHow great is our God'
)

// And the rest of the s13 list, in its order: rarity is counted over the whole list.
const moreThanASong = song(
  'i-am-more-than-a-song',
  'I have more than a song\nToday, I brought myself, I am the sacrifice',
  'I have more than a song\nToday, I brought myself, I am Your worship',
  'Receive this living sacrifice\nI am Your worship',
  'Accept this living sacrifice\nI am Your worship',
  'I am Your worship\nI am Your sacrifice',
  'Leave me at the altar\nWith my Father'
)
const neverChange = song('you-will-never-change', 'You will never, ever change\nYou are the Lord, You remain the same')
const worthy = song('you-are-worthy-lord', 'O Lord, You are worthy\nYou are worthy', 'You are worthy', 'To receive all the praise')
const risingSun = song(
  'from-the-rising-of-the-sun',
  'From the rising of the sun\nTo the setting of the same',
  'Your name is to be hallowed\nAh ah Adonai',
  'Ah ah ah ah ah ah\nAh ah Adonai'
)
const tooFaithful = song(
  'too-faithful-to-fail-me',
  'You are who are yesterday, today and forever more\nWhat You say is what You do',
  'You never fail, You never change\nYou are faithful till the end',
  'Faithful God, I worship You\nI worship You',
  'You’re too faithful to fail me\nYou’re too faithful to disappoint me',
  'You’ve proven Yourself in my life and I’ve come to realize\nYou’re too faithful to fail me',
  'You’re too loving to leave me\nYou’re too loving to leave me halfway',
  'What You start You always finish, Lord I’ve come to realize\nThat You’re too loving to leave me',
  'You’re are too committed to leave me\nYou’re too consistent to leave me halfway',
  'What You start You always finish, Lord I’ve come to realize\nYou’re too faithful to fail me',
  'What You start You always finish, Lord I’m here to testify\nYou’re too faithful to fail me'
)

describe('a phrase two songs share', () => {
  const index = new SongIndex([thouArt, moreThanASong, neverChange, isOurGod, worthy, risingSun, tooFaithful])

  it('does not switch from one to the other', () => {
    /*
     * s13, 2 Oct, NVIDIA, 1701 s: How Great Thou Art up on slide 1 since its
     * verse 2 entered at 1657 s; the leader over the band, gate 0.82. "Thou"
     * is one consonant and drops out, so "how great thou God" is the same
     * keys as "how great is our God": two pairs, "how great" and "great God".
     * Slide 1 holds neither, so both were fresh and How Great Is Our God took
     * the screens, then held them through a song off the list until 1929 s.
     */
    const heard =
      "And I'm celebrating. think the soul ends. Let's see the promisor. soul, my sister. liberty. my sustainer, my refuge. of a fortress. How great thou God? Who is God to you? Come on, let him know. Who is he? Who is he?"
    const m = index.match(heard, { itemId: 'how-great-thou-art', slideIndex: 1 })!
    expect(m.itemId).toBe('how-great-is-our-god')
    expect(m.fresh).toBe(2)
    // "How great" is How Great Thou Art's own chorus: only "great God" is new.
    expect(m.novel).toBe(1)
    // And the line's own new words, " God? Who is God to you? ...", carry none of How Great Is Our God.
    const newPairs = index.pairsInSong(' God? Who is God to you? Come on, let him know. Who is he? Who is he?', 'how-great-is-our-god')
    expect(newPairs).toBe(0)
    expect(switchesSooner(m, true, SWITCH_AFTER_MS, 8_000, SONG_STALE_MS, true, 0.82, newPairs)).toBe(false)
  })

  it('takes one shared pair when the newest words are the other song', () => {
    // synth-s04 13:49: "I praise you, I praise you oh Lord" over I Just Want To Praise, whose "praise Lord" is shared.
    const m = { ...line(2, 0.33, 1), itemId: 'i-praise-you' }
    expect(switchesSooner(m, true, SWITCH_AFTER_MS, SWITCH_AFTER_MS, SONG_STALE_MS, true, 1, 0)).toBe(false)
    expect(switchesSooner(m, true, SWITCH_AFTER_MS, SWITCH_AFTER_MS, SONG_STALE_MS, true, 1, 1)).toBe(true)
    // Both pairs the song up's own: the newest words do not help.
    expect(switchesSooner({ ...m, novel: 0 }, true, SWITCH_AFTER_MS, SWITCH_AFTER_MS, SONG_STALE_MS, true, 1, 2)).toBe(false)
  })

  it('still switches on the other song\'s own words', () => {
    const m = index.match('And all will see how great, how great is our God', { itemId: 'how-great-thou-art', slideIndex: 2 })!
    expect(m.itemId).toBe('how-great-is-our-god')
    expect(m.novel).toBeGreaterThanOrEqual(2)
    expect(switchesSooner(m, true, SWITCH_AFTER_MS, SWITCH_AFTER_MS, SONG_STALE_MS, true, 0.8)).toBe(true)
  })

  it('puts a song just announced up over nothing, on two lines of its own', () => {
    // s13, 3438 s, The WORD: the leader hands the choir the song, and sings its first line.
    const said = "Let's be on our feet as we begin to worship our God. Choir, please help us with this song."
    expect(SONG_ANNOUNCED.test(said)).toBe(true)
    const first = index.match(`${said} From the rising Not the To the sanctity of all.`, null)!
    const second = index.match(`${said} From the rising Not the To the sanctity of all. Your name is to be our Lord.`, null)!
    for (const m of [first, second]) expect(m.itemId).toBe('from-the-rising-of-the-sun')
    // One pair: far under the entry bar on its own.
    expect(new SongEntry().observe(second.itemId, 0, true, second.fresh, second.cover, second.hits, 0.73)).toBe(false)
    const before = { itemId: first.itemId, good: shouldFollow(first, false, true) }
    expect(before.good).toBe(true)
    expect(announcedEntry(15_000, false, second, shouldFollow(second, false, true), before)).toBe(true)
    // The gate at 3443 s called 0.55 of the last ten seconds voiced; under half is speech.
    expect(announcedEntry(5_000, false, second, true, before, 0.55)).toBe(true)
    expect(announcedEntry(5_000, false, second, true, before, 0.49)).toBe(false)
    // Not over a song already up, not long after the announcement, not on a line alone, nor a line before naming another song.
    expect(announcedEntry(15_000, true, second, true, before)).toBe(false)
    expect(announcedEntry(ANNOUNCED_MS + 1, false, second, true, before)).toBe(false)
    expect(announcedEntry(15_000, false, second, true, null)).toBe(false)
    expect(announcedEntry(15_000, false, second, true, { itemId: 'how-great-is-our-god', good: true })).toBe(false)
    expect(SONG_ANNOUNCED.test('Let us pray. Father, we thank you for this song in our hearts.')).toBe(false)
  })

  it('counts every pair as novel with nothing up, and for the song up itself', () => {
    const heard = 'And all will see how great, how great is our God'
    const none = index.match(heard, null)!
    expect(none.novel).toBe(none.pairs)
    const own = index.match(heard, { itemId: 'how-great-is-our-god', slideIndex: 5 })!
    expect(own.novel).toBe(own.pairs)
  })
})
