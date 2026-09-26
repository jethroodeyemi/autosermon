/**
 * The paraphrase pass, while the choir is singing.
 *
 * Tier 2 asks which verse a sentence resembles. A worship lyric is the case it
 * cannot refuse — the words are scriptural because the song was written out of
 * scripture — and a worship set is eighteen minutes of them with nothing read
 * aloud at all. Measured on one recording: Luke 1:50 offered for "your mercy
 * endureth forever", Joshua 23:15 and Proverbs 4:2 for "you are good", over
 * and over. On another, Isaiah 38:4 reached the screens the same way.
 */
import { describe, expect, it } from 'vitest'
import { createDetector } from '../../src/main/services/transcription/detect'
import type { Detection } from '../../src/shared/types'

const contextSinging = (
  singingNow: boolean,
  semantic: () => Promise<Array<{ verse: unknown; percent: number }>>
): Parameters<typeof createDetector>[0] =>
  ({
    settings: () => ({
      bible: {
        defaultTranslation: 'KJV',
        paraphrase: {
          enabled: true,
          strict: false,
          mode: 'offline',
          threshold: 60,
          minChunkWords: 3,
          maxChunkWords: 0,
          priorChunks: 0
        },
        general: { addDetectedToHistory: false }
      }
    }),
    emit: () => undefined,
    toast: () => undefined,
    services: {
      bible: { parse: () => [], verses: () => [], semantic },
      director: { state: () => ({ singingNow }) }
    }
  }) as unknown as Parameters<typeof createDetector>[0]

/** A semantic index that always finds something, so only the guard decides. */
const alwaysMatches = async (): Promise<Array<{ verse: unknown; percent: number }>> => [
  {
    verse: {
      book: 'Luke',
      bookIndex: 42,
      chapter: 1,
      verse: 50,
      ref: 'Luke 1:50',
      text: 'And his mercy is on them that fear him from generation to generation.'
    },
    percent: 88
  },
  {
    verse: {
      book: 'Joshua',
      bookIndex: 6,
      chapter: 23,
      verse: 15,
      ref: 'Joshua 23:15',
      text: 'all good things are come upon you'
    },
    percent: 61
  }
]

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50))

describe('paraphrase matching over singing', () => {
  const lyric =
    'Lord you are good and your mercy endureth forever, generation to generation, we worship you, hallelujah'

  it('offers nothing while the room is singing', async () => {
    const found: Detection[] = []
    const detector = createDetector(contextSinging(true, alwaysMatches), (d) => found.push(d))
    detector.reset()
    detector.onFinalLine(lyric)
    await settle()
    expect(found.map((d) => d.ref), 'a worship lyric was read as scripture').toHaveLength(0)
  })

  it('still offers one when nobody is singing', async () => {
    const found: Detection[] = []
    const detector = createDetector(contextSinging(false, alwaysMatches), (d) => found.push(d))
    detector.reset()
    detector.onFinalLine(lyric)
    await settle()
    expect(found.map((d) => d.ref)).toContain('Luke 1:50')
  })

  /*
   * And after it stops, for as long as the words are still in the window.
   *
   * Tier 2 does not match the sentence that has just arrived; it matches the
   * last ninety seconds of them. So asking whether the room is singing NOW
   * asks about the wrong words — a lyric heard a minute ago is still in the
   * window the pass runs over, and on a recorded service that put "Psalms
   * 47:6" and "Psalms 138:1" on the screens while the choir sang "how great
   * is our God", forty and sixty seconds after the app had stopped following
   * the song. The truth for that morning has no psalm anywhere near.
   */
  it('offers nothing for as long as the singing is still in the window', async () => {
    const found: Detection[] = []
    let singing = true
    const ctx = contextSinging(true, alwaysMatches)
    ;(ctx.services as { director: { state: () => { singingNow: boolean } } }).director = {
      state: () => ({ singingNow: singing })
    }
    const detector = createDetector(ctx, (d) => found.push(d))
    detector.reset()
    detector.onFinalLine(lyric)
    await settle()

    // The choir stops, and the next thing heard is more of the same lyric.
    singing = false
    detector.onFinalLine(lyric)
    await settle()
    expect(found.map((d) => d.ref), 'a lyric still in the window was read as scripture').toHaveLength(0)
  })

  /*
   * A service that never sang is not held back for a minute and a half.
   */
  it('offers one straight away when the room has not been singing at all', async () => {
    const found: Detection[] = []
    const detector = createDetector(contextSinging(false, alwaysMatches), (d) => found.push(d))
    detector.reset()
    // Words the stub's verse shares, so it is told by more than the pulpit's own.
    detector.onFinalLine('his mercy is on them that fear him from generation to generation')
    await settle()
    expect(found.map((d) => d.ref)).toContain('Luke 1:50')
  })
})

/**
 * And over a line where the speaker said which passage he is reading.
 *
 * On a recorded service the preacher said "Isaiah 59 verse 1", tier 1 got it
 * exactly, and the paraphrase pass offered Isaiah 38:4 out of the same
 * sentence. It reached the screens, because the duplicate guard only ever
 * compared references to each other and those two were not the same reference.
 */
describe('paraphrase matching over an announced reference', () => {
  const withParser = (
    parse: (text: string) => unknown[],
    verses: () => unknown[]
  ): Parameters<typeof createDetector>[0] =>
    ({
      settings: () => ({
        bible: {
          defaultTranslation: 'KJV',
          paraphrase: {
            enabled: true,
            strict: false,
            mode: 'offline',
            threshold: 60,
            minChunkWords: 3,
            maxChunkWords: 0,
            priorChunks: 0
          },
          general: { addDetectedToHistory: false }
        }
      }),
      emit: () => undefined,
      toast: () => undefined,
      services: {
        bible: { parse, verses, semantic: alwaysMatches },
        director: { state: () => ({ singingNow: false }) }
      }
    }) as unknown as Parameters<typeof createDetector>[0]

  it('adds nothing of its own', async () => {
    const found: Detection[] = []
    const detector = createDetector(
      withParser(
        () => [{ book: 'Isaiah', bookIndex: 23, chapter: 59, verse: 1 }],
        () => [{ ref: 'Isaiah 59:1', text: 'Behold, the LORD hand is not shortened, that it cannot save' }]
      ),
      (d) => found.push(d)
    )
    detector.reset()
    detector.onFinalLine('Turn with me to Isaiah 59 verse 1, and the Lord shall hear from heaven')
    await settle()
    expect(found.map((d) => d.ref)).toContain('Isaiah 59:1')
    expect(found.map((d) => d.ref), 'a second, different verse was guessed from the announced one').not.toContain(
      'Luke 1:50'
    )
  })

  it('still guesses where nothing was announced', async () => {
    const found: Detection[] = []
    const detector = createDetector(
      withParser(
        () => [],
        () => []
      ),
      (d) => found.push(d)
    )
    detector.reset()
    detector.onFinalLine('and his mercy is upon those who fear him, from one generation to the next')
    await settle()
    expect(found.map((d) => d.ref)).toContain('Luke 1:50')
  })
})
