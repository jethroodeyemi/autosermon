/**
 * A preacher who says the reference twice.
 *
 * "We can look at Psalm 24 verse 3 to 4. Verse 3 to 4." is one sentence off a
 * recorded service, and saying it again is the most ordinary thing a preacher
 * does — it is him being clearer, for the person still finding the page.
 *
 * It made the app less right. `joinSpokenVerse` runs before the reference is
 * built, so the 4 it saw was the far end of "verse 3 to 4", and it joined that
 * to the "Verse 3" of the repeat. The result canonicalised to "Psalm 24:3-4:3"
 * and the parser could read only Psalm 24:3 out of it — one verse where four
 * were named, on the screens.
 *
 * No recorded service in the corpus contains this exact shape, so nothing here
 * moves the tier-1 count: 918 detections across seventeen runs before and
 * after. It is a correctness fix, and the cost of being wrong about it is a
 * congregation reading half a passage.
 */
import { describe, expect, it } from 'vitest'
import { normaliseForDetection } from '../../src/main/services/transcription/detect'
import { repairHeardBooks } from '../../src/main/services/transcription/books-heard'
import { parseReferences } from '../../src/main/services/bible/parser'

const refs = (said: string): string[] =>
  parseReferences(normaliseForDetection(repairHeardBooks(said))).map(
    (r) => `${r.book} ${r.chapter}:${r.verse ?? 1}${r.endVerse && r.endVerse !== r.verse ? `-${r.endVerse}` : ''}`
  )

describe('a reference given twice', () => {
  it('keeps the range the second reading repeats', () => {
    expect(refs('We can look at Psalm 24 verse 3 to 4. Verse 3 to 4.')).toContain('Psalms 24:3-4')
  })

  it('is the same reference as the one given once', () => {
    expect(refs('Psalm 24 verse 3 to 4')).toContain('Psalms 24:3-4')
  })

  it('survives a third telling', () => {
    expect(refs('Romans 8 verse 1 to 2. Verse 1 to 2. Verse 1 to 2.')).toContain('Romans 8:1-2')
  })
})

/**
 * And the joins this rule exists for, which must all still work: a verse said
 * as its own sentence belongs to the chapter before it.
 */
describe('a verse in the sentence after its chapter', () => {
  it('still joins across the full stop', () => {
    expect(refs('So they use Zechariah chapter four. Verse six, God is telling us here')).toContain('Zechariah 4:6')
  })

  it('still joins "from verse"', () => {
    expect(refs('The passage today. Deuteronomy chapter 6. from verse six to nine')).toContain('Deuteronomy 6:6-9')
  })

  it('still reads a range announced in one breath', () => {
    expect(refs('2 Corinthians chapter 10 from verse 3 to 5')).toContain('2 Corinthians 10:3-5')
  })
})
