/**
 * A verse that shares one word of its own with what was said, and the rest
 * only stock phrases, is not a quotation of it.
 *
 * Two from the 2 October batch, both put on the screens past the auto-live
 * bar. On s08 NVIDIA settled "…we are assigned one longer with the word of the
 * Lord. That says, Touch" with the quotation cut after its first word, and
 * Jeremiah 21:11 ("And touching the house of the king of Judah, say, Hear ye
 * the word of the LORD") scored 85: "word", "Lord" and "say" are the pulpit's,
 * and "touch" was all it had of its own. The words that followed were Psalm
 * 105:15 almost verbatim. On s12 "We look at one, if God permits, we will
 * probably check at the second one" put up Hebrews 6:3 ("And this will we do,
 * if God permit") on "permit" alone.
 *
 * Each stand-in index answers only where its verse's own words are, as the
 * real one does.
 */
import { describe, expect, it } from 'vitest'
import { createDetector } from '../../src/main/services/transcription/detect'
import type { Detection } from '../../src/shared/types'

type Hit = { verse: { book: string; bookIndex: number; chapter: number; verse: number; ref: string; text: string }; score: number }

const hit = (ref: string, text: string, score: number): Hit => {
  const at = ref.lastIndexOf(' ')
  const [chapter, verse] = ref.slice(at + 1).split(':').map(Number)
  return { verse: { book: ref.slice(0, at), bookIndex: 1, chapter, verse, ref, text }, score }
}

const detectorWith = (answer: (query: string) => Hit[], found: Detection[]): ReturnType<typeof createDetector> =>
  createDetector(
    {
      settings: () => ({
        bible: {
          defaultTranslation: 'KJV',
          paraphrase: { enabled: true, strict: true, mode: 'offline', threshold: 75, minChunkWords: 6, maxChunkWords: 0, priorChunks: 3 },
          general: { addDetectedToHistory: false }
        }
      }),
      emit: () => undefined,
      toast: () => undefined,
      services: {
        bible: { parse: () => [], verses: () => [], semantic: async (query: string) => answer(query) },
        director: { state: () => ({ singingNow: false }) }
      }
    } as unknown as Parameters<typeof createDetector>[0],
    (d) => found.push(d)
  )

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50))

const offered = async (line: string, answer: (query: string) => Hit[]): Promise<string[]> => {
  const found: Detection[] = []
  const detector = detectorWith(answer, found)
  detector.reset()
  detector.onFinalLine(line)
  await settle()
  return found.map((d) => d.ref)
}

describe('a verse told by one word of its own and stock phrases', () => {
  it('is not offered: the word of the Lord and "touch" are not Jeremiah 21:11', async () => {
    const jeremiah = hit('Jeremiah 21:11', 'And touching the house of the king of Judah, say, Hear ye the word of the LORD;', 87)
    const refs = await offered('Strategically with small spears and bows. We are assigned one longer with the word of the Lord. That says, Touch', (q) =>
      /touch/i.test(q) && /word of the lord/i.test(q) ? [jeremiah, hit('Jeremiah 18:5', 'Then the word of the LORD came to me, saying,', 75)] : []
    )
    expect(refs).toEqual([])
  })

  it('is not offered: "if God permits" is not Hebrews 6:3', async () => {
    const hebrews = hit('Hebrews 6:3', 'And this will we do, if God permit.', 86)
    const refs = await offered('We look at one, if God permits, we will probably check at the second one.', (q) =>
      /permit/i.test(q) ? [hebrews, hit('1 Corinthians 16:7', 'For I will not see you now by the way; but I trust to tarry a while with you, if the Lord permit.', 67)] : []
    )
    expect(refs).toEqual([])
  })
})

describe('a prayer in the words of a verse', () => {
  /*
   * s01, 2 October: the closing prayer "send forth your light. Let your belt.
   * A light in my life. Let your light" put Genesis 1:3 up at 85 on "let" and
   * "light" — the only two words the verse has that are not the pulpit's, so
   * any sentence holding both held the whole of it.
   */
  const genesis = hit('Genesis 1:3', 'And God said, Let there be light: and there was light.', 85)

  it('is not offered: "let your light" is not Genesis 1:3', async () => {
    const refs = await offered('revive me, spirit. Spiritual soul and body send forth your light. Let your belt. A light in my life. Let your light.', (q) =>
      /light/i.test(q) ? [genesis] : []
    )
    expect(refs).toEqual([])
  })

  it('is offered when the verse is said in its words', async () => {
    for (const line of [
      'In the beginning, when everything was dark, God said let there be light, and there was light.',
      // As the engines heard it: s12 on 2 October, the GPU s12 runs, s16.
      'Then the Spirit of God moved. And God said, Let ye be light, and the Bible.',
      'Then the spirit of God moved. God said, "Let the other light." And the Bible says there',
      'And the default nature of the earth shot forth, which is darkness. But God said let Fear belight now. light does not negotiate.'
    ]) {
      expect(await offered(line, (q) => (/light/i.test(q) ? [genesis] : [])), line).toEqual(['Genesis 1:3'])
    }
  })
})

describe('a quotation with one word of its own', () => {
  const psalm = hit('Psalms 23:1', 'The LORD is my shepherd; I shall not want.', 86)

  it('is offered when the verse is said as it is written: "the Lord is my shepherd"', async () => {
    const refs = await offered('you just, you are walking, you just remember the Lord is my shepherd.', (q) => (/shepherd/i.test(q) ? [psalm] : []))
    expect(refs).toEqual(['Psalms 23:1'])
  })

  it('is offered in the King James’s forms said as English: "we have the mind of Christ"', async () => {
    const corinthians = hit('1 Corinthians 2:16', 'For who hath known the mind of the Lord, that he may instruct him? but we have the mind of Christ.', 80)
    const refs = await offered('the Bible says so that we have the mind of Christ.', (q) => (/mind of christ/i.test(q) ? [corinthians] : []))
    expect(refs).toEqual(['1 Corinthians 2:16'])
  })

  it('is not offered on a run of stock words that does not hold its word', async () => {
    const jeremiah = hit('Jeremiah 21:11', 'And touching the house of the king of Judah, say, Hear ye the word of the LORD;', 87)
    expect(await offered('We are assigned one longer with the word of the Lord. That says, Touch', (q) => (/touch/i.test(q) ? [jeremiah] : []))).toEqual([])
  })
})

describe('a verse said word for word', () => {
  /* s12, 2 October: the index ranked James 2:12 over the verse being quoted. */
  it('outranks one that only shares its vocabulary: James 1:25 over James 2:12', async () => {
    const found: Detection[] = []
    const detector = detectorWith(
      (q) =>
        /law of liberty/i.test(q)
          ? [
              hit('James 2:12', 'So speak ye, and so do, as they that shall be judged by the law of liberty.', 75),
              hit('Galatians 5:13', 'For, brethren, ye have been called unto liberty; only use not liberty for an occasion to the flesh, but by love serve one another.', 74),
              hit('James 1:25', 'But whoso looketh into the perfect law of liberty, and continueth therein, he being not a forgetful hearer, but a doer of the work, this man shall be blessed in his deed.', 69)
            ]
          : [],
      found
    )
    detector.reset()
    detector.onFinalLine('the man that looks into the perfect law of liberty and sees.')
    await settle()
    expect(found.map((d) => [d.ref, d.confidence])).toEqual([['James 1:25', 90]])
  })

  it('scores as the quotation it is: "Remember now your Creator in the days of your youth"', async () => {
    const found: Detection[] = []
    const detector = detectorWith(
      (q) =>
        /creator/i.test(q)
          ? [
              hit('Ecclesiastes 12:1', 'Remember now thy Creator in the days of thy youth, while the evil days come not, nor the years draw nigh, when thou shalt say, I have no pleasure in them;', 79),
              hit('Isaiah 43:15', 'I am the LORD, your Holy One, the creator of Israel, your King.', 71)
            ]
          : [],
      found
    )
    detector.reset()
    detector.onFinalLine('So the lesson here is maximize the time you have now. Because The preacher said, Remember now your Creator. In the days of your youth, when the When the days of evil has not come.')
    await settle()
    expect(found.map((d) => [d.ref, d.confidence])).toEqual([['Ecclesiastes 12:1', 90]])
  })
})

describe('a citation after its own quotation', () => {
  /*
   * s14, 2 October: the announcements quoted Proverbs 11:30 and then named
   * it. The quotation raised it under the auto-live bar, and the citation
   * eight seconds later was thrown away as its echo.
   */
  it('is raised, though the quotation raised the verse a moment before', async () => {
    const found: Detection[] = []
    const proverbs = hit('Proverbs 11:30', 'The fruit of the righteous is a tree of life; and he that winneth souls is wise.', 80)
    const detector = createDetector(
      {
        settings: () => ({
          bible: {
            defaultTranslation: 'KJV',
            paraphrase: { enabled: true, strict: true, mode: 'offline', threshold: 75, minChunkWords: 6, maxChunkWords: 0, priorChunks: 3 },
            general: { addDetectedToHistory: false }
          }
        }),
        emit: () => undefined,
        toast: () => undefined,
        services: {
          bible: {
            parse: (text: string) => (/Proverbs 11:30/.test(text) ? [{ book: 'Proverbs', bookIndex: 20, chapter: 11, verse: 30 }] : []),
            verses: () => [proverbs.verse],
            semantic: async (q: string) => (/righteous/i.test(q) ? [proverbs] : [])
          },
          director: { state: () => ({ singingNow: false }) }
        }
      } as unknown as Parameters<typeof createDetector>[0],
      (d) => found.push(d)
    )
    detector.reset()
    detector.onFinalLine('So winning a mission at the heart of our calling. The fruit of the righteous is a tree of life.')
    await settle()
    detector.onFinalLine('and he that winneth souls is wise. Proverbs 11:30, be an incurable soul winner.')
    await settle()
    expect(found.map((d) => [d.ref, d.kind])).toEqual([
      ['Proverbs 11:30', 'paraphrase'],
      ['Proverbs 11:30', 'direct']
    ])
  })
})

describe('a quotation', () => {
  it('is offered on two words of its own: "my help comes from the Lord"', async () => {
    const psalm = hit('Psalms 121:2', 'My help cometh from the LORD, which made heaven and earth.', 90)
    const refs = await offered('the God that we need is readily available. My help comes from the Lord.', (q) => (/help comes/i.test(q) ? [psalm] : []))
    expect(refs).toEqual(['Psalms 121:2'])
  })

  it('is offered when the verse is said near enough whole', async () => {
    const romans = hit('Romans 10:9', 'That if thou shalt confess with thy mouth the Lord Jesus, and shalt believe in thine heart that God hath raised him from the dead, thou shalt be saved.', 90)
    const refs = await offered('if you confess with your mouth that Jesus is Lord you will be saved', (q) => (/confess/i.test(q) ? [romans] : []))
    expect(refs).toEqual(['Romans 10:9'])
  })
})
