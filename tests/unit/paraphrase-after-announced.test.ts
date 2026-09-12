/**
 * The paraphrase pass, after the paragraph that named the passage has left.
 *
 * Tier 2 is skipped while the window holds an announced reference, but the
 * window is three paragraphs and the reading goes on. On two GPU runs of s14,
 * "Matthew 17:20 ... nothing will be impossible for you" came round again once
 * the announcing paragraph had gone, and Luke 1:37 went up at 86 while Matthew
 * was being read. A verse is now dropped when every word it shares with the
 * words heard is also the announced passage's; one that adds words of its own,
 * or belongs to the announced passage, is kept.
 *
 * Each stand-in index finds its verse only in words that verse shares, as the
 * real one does: an index that offered Luke 1:37 for "move from here to there"
 * would be testing something no service produces.
 */
import { describe, expect, it } from 'vitest'
import { createDetector } from '../../src/main/services/transcription/detect'
import type { Detection } from '../../src/shared/types'

type Hit = { verse: { book: string; bookIndex: number; chapter: number; verse: number; ref: string; text: string }; percent: number }
type Announced = { ref: { book: string; bookIndex: number; chapter: number; verse: number; endVerse?: number }; verses: Array<{ ref: string; text: string }> }

const hit = (book: string, bookIndex: number, chapter: number, verse: number, text: string, percent: number): Hit => ({
  verse: { book, bookIndex, chapter, verse, ref: `${book} ${chapter}:${verse}`, text },
  percent
})

/** A detector whose tier 1 finds `announced` in any line naming it, and whose index answers `answer`. */
const detectorWith = (
  announced: Announced,
  naming: string,
  answer: (query: string) => Hit[],
  found: Detection[]
): ReturnType<typeof createDetector> =>
  createDetector(
    {
      settings: () => ({
        bible: {
          defaultTranslation: 'KJV',
          paraphrase: { enabled: true, strict: false, mode: 'offline', threshold: 60, minChunkWords: 3, maxChunkWords: 0, priorChunks: 0 },
          general: { addDetectedToHistory: false }
        }
      }),
      emit: () => undefined,
      toast: () => undefined,
      services: {
        bible: {
          parse: (text: string) => (text.includes(naming) ? [announced.ref] : []),
          verses: () => announced.verses,
          semantic: async (query: string) => answer(query)
        },
        director: { state: () => ({ singingNow: false }) }
      }
    } as unknown as Parameters<typeof createDetector>[0],
    (d) => found.push(d)
  )

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50))

const MATTHEW_17_20: Announced = {
  ref: { book: 'Matthew', bookIndex: 39, chapter: 17, verse: 20 },
  verses: [
    {
      ref: 'Matthew 17:20',
      text: 'And Jesus said unto them, Because of your unbelief: for verily I say unto you, If ye have faith as a grain of mustard seed, ye shall say unto this mountain, Remove hence to yonder place; and it shall remove; and nothing shall be impossible unto you.'
    }
  ]
}
const LUKE_1_37 = hit('Luke', 41, 1, 37, 'For with God nothing shall be impossible.', 86)
const LUKE_18_27 = hit('Luke', 41, 18, 27, 'And he said, The things which are impossible with men are possible with God.', 80)
/** Luke 1:37 is found wherever its two words are. */
const lukeIndex = (query: string): Hit[] => (/nothing.*impossible/i.test(query) ? [LUKE_1_37, LUKE_18_27] : [])

describe('a verse that only restates the passage being read', () => {
  it('is not offered once the paragraph that named the passage has gone', async () => {
    const found: Detection[] = []
    const detector = detectorWith(MATTHEW_17_20, 'Matthew 17', lukeIndex, found)
    detector.reset()
    detector.onFinalLine('In the NIV version Matthew 17:20 because you have so little faith')
    await settle()
    // The window has moved on: only the reading is left in it.
    detector.onFinalLine('say to this mountain move from here to there and it will move nothing will be impossible for you')
    await settle()
    expect(found.map((d) => d.ref)).toContain('Matthew 17:20')
    expect(found.map((d) => d.ref), 'the reading of Matthew was offered as another verse').not.toContain('Luke 1:37')
  })

  /*
   * The chunk is cut from paragraphs joined together, and on the GPU run of
   * s14 of 11 September it caught the end of the sentence before the reading:
   * "a God from here to there and it will move. Nothing will be impossible".
   * Luke 1:37 has "God" and Matthew 17:20 has not, so the verse looked like
   * more than the reading, and went up at 88.
   */
  it('is not offered when a name of God from the next sentence is caught in the words', async () => {
    const found: Detection[] = []
    const detector = detectorWith(MATTHEW_17_20, 'Matthew 17', lukeIndex, found)
    detector.reset()
    detector.onFinalLine('In the NIV version Matthew 17:20 because you have so little faith')
    await settle()
    detector.onFinalLine('know that we have a God from here to there and it will move nothing will be impossible for you')
    await settle()
    expect(found.map((d) => d.ref), 'a name of God made the reading look like another verse').not.toContain('Luke 1:37')
  })

  it('is not offered when a name of God is all it shares with the words', async () => {
    const found: Detection[] = []
    const exodus: Announced = {
      ref: { book: 'Exodus', bookIndex: 1, chapter: 23, verse: 25 },
      verses: [{ ref: 'Exodus 23:25', text: 'And ye shall serve the LORD your God, and he shall bless thy bread, and thy water; and I will take sickness away from the midst of thee.' }]
    }
    const numbers = hit('Numbers', 3, 15, 41, 'I am the LORD your God, which brought you out of the land of Egypt, to be your God: I am the LORD your God.', 86)
    const index = (query: string): Hit[] => (/lord your god/i.test(query) ? [numbers, hit('Deuteronomy', 4, 6, 13, 'Thou shalt fear the LORD thy God', 70)] : [])
    const detector = detectorWith(exodus, 'Exodus 23', index, found)
    detector.reset()
    detector.onFinalLine('Exodus 23 verse 25 says so you shall serve')
    await settle()
    detector.onFinalLine('so you shall serve the Lord your God and he will bless your bread')
    await settle()
    expect(found.map((d) => d.ref)).not.toContain('Numbers 15:41')
  })

  it('is still offered when nothing was announced', async () => {
    const found: Detection[] = []
    const detector = detectorWith(MATTHEW_17_20, 'no reference here', lukeIndex, found)
    detector.reset()
    detector.onFinalLine('say to this mountain move from here to there and it will move nothing will be impossible for you')
    await settle()
    expect(found.map((d) => d.ref)).toContain('Luke 1:37')
  })
})

describe('a verse the reading goes on to', () => {
  it('is kept when it is one of an announced range', async () => {
    const found: Detection[] = []
    const range: Announced = {
      ref: { book: '2 Kings', bookIndex: 11, chapter: 7, verse: 1, endVerse: 4 },
      verses: [
        { ref: '2 Kings 7:1', text: 'Then Elisha said, Hear ye the word of the LORD; To morrow about this time shall a measure of fine flour be sold for a shekel' },
        { ref: '2 Kings 7:2', text: 'Then a lord on whose hand the king leaned answered the man of God' },
        { ref: '2 Kings 7:3', text: 'And there were four leprous men at the entering in of the gate: and they said one to another, Why sit we here until we die?' },
        { ref: '2 Kings 7:4', text: 'If we say, We will enter into the city, then the famine is in the city, and we shall die there' }
      ]
    }
    const verse3 = hit('2 Kings', 11, 7, 3, range.verses[2].text, 89)
    const index = (query: string): Hit[] => (/leprous/i.test(query) ? [verse3, hit('Job', 17, 2, 13, 'So they sat down with him', 70)] : [])
    const detector = detectorWith(range, '2 Kings 7', index, found)
    detector.reset()
    detector.onFinalLine('Turn with me to 2 Kings 7 verses 1 to 4')
    await settle()
    detector.onFinalLine('four leprous men at the entering of the gate and they said one to another why sit we here until we die')
    await settle()
    expect(found.map((d) => d.ref)).toContain('2 Kings 7:3')
  })

  it('is kept when its words go beyond the announced verse', async () => {
    const found: Detection[] = []
    const john: Announced = {
      ref: { book: 'John', bookIndex: 42, chapter: 6, verse: 53 },
      verses: [{ ref: 'John 6:53', text: 'Then Jesus said unto them, Verily, verily, I say unto you, Except ye eat the flesh of the Son of man, and drink his blood, ye have no life in you.' }]
    }
    const next = hit('John', 42, 6, 54, 'Whoso eateth my flesh, and drinketh my blood, hath eternal life; and I will raise him up at the last day.', 88)
    const index = (query: string): Hit[] => (/eternal/i.test(query) ? [next, hit('Leviticus', 2, 17, 14, 'For it is the life of all flesh', 75)] : [])
    const detector = detectorWith(john, 'John 6', index, found)
    detector.reset()
    detector.onFinalLine('John 6 verse 53 except you eat the flesh of the Son of man')
    await settle()
    detector.onFinalLine('whoever eats my flesh and drinks my blood has eternal life and I will raise him up at the last day')
    await settle()
    expect(found.map((d) => d.ref)).toContain('John 6:54')
  })
})
