/**
 * The pulpit's own words are not a quotation.
 *
 * A great many verses are made of the words a church says whatever is being
 * preached — God, Lord, Jesus, grace, bless, pray, this morning — so a prayer
 * or a benediction resembles one of them. Over s01 and s02's captions the
 * benediction raised 1 Corinthians 16:23 at 91 and 96, and "listen to what
 * the word of God says here this morning" raised Ezekiel 12:8 at 80.
 */
import { describe, expect, it } from 'vitest'
import { createDetector } from '../../src/main/services/transcription/detect'
import type { Detection } from '../../src/shared/types'

const verse = (ref: string, text: string, percent: number): { verse: unknown; percent: number } => {
  const [book, cv] = [ref.slice(0, ref.lastIndexOf(' ')), ref.slice(ref.lastIndexOf(' ') + 1)]
  const [chapter, v] = cv.split(':').map(Number)
  return { verse: { book, bookIndex: 1, chapter, verse: v, ref, text }, percent }
}

/** A detector whose index answers `hit` for whatever it is asked. */
const detectorAnswering = (hit: { verse: unknown; percent: number }, found: Detection[]) =>
  createDetector(
    {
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
        bible: { parse: () => [], verses: () => [], semantic: async () => [hit] },
        director: { state: () => ({ singingNow: false }) }
      }
    } as unknown as Parameters<typeof createDetector>[0],
    (d) => found.push(d)
  )

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50))

describe('a match told only by the pulpit’s words', () => {
  it('is not offered: the benediction is not 1 Corinthians 16:23', async () => {
    const found: Detection[] = []
    const detector = detectorAnswering(
      verse('1 Corinthians 16:23', 'The grace of our Lord Jesus Christ be with you.', 96),
      found
    )
    detector.reset()
    detector.onFinalLine('may the grace of our Lord Jesus Christ be with us now and forever more amen')
    await settle()
    expect(found.map((d) => d.ref)).toEqual([])
  })

  it('is offered when one word says which verse it is', async () => {
    const found: Detection[] = []
    const detector = detectorAnswering(
      verse('Romans 10:9', 'That if thou shalt confess with thy mouth the Lord Jesus, and shalt believe in thine heart that God hath raised him from the dead, thou shalt be saved.', 90),
      found
    )
    detector.reset()
    detector.onFinalLine('if you confess with your mouth that Jesus is Lord you will be saved')
    await settle()
    expect(found.map((d) => d.ref)).toContain('Romans 10:9')
  })
})
