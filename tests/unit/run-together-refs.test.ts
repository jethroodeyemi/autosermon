/**
 * References the recogniser wrote without the colon.
 *
 * Every line here is verbatim from a service replay, and none of them reached
 * the screens: "Luke 181" names no chapter Luke has, so the reference was
 * dropped in silence.
 */
import { describe, expect, it } from 'vitest'
import { normaliseForDetection } from '../../src/main/services/transcription/detect'

describe('a reference written without its colon', () => {
  it.each([
    ['Luke 181 says, "Then he spoke a parable to them', 'Luke 18:1'],
    ['To remember Philippians 419, God will provide all your needs', 'Philippians 4:19'],
    ['Romans 828 says all things work together', 'Romans 8:28'],
    ['open your bibles to Mark 1030', 'Mark 10:30'],
    ['it is written in Psalm 231', 'Psalm 23:1']
  ])('%s', (line, want) => {
    expect(normaliseForDetection(line)).toContain(want)
  })

  it.each([
    ['turn with me to Psalm 119', 'Psalm 119'],
    ['the whole of Genesis 50', 'Genesis 50'],
    ['we read Luke 18', 'Luke 18'],
    ['Philippians 4:19 tells us', 'Philippians 4:19'],
    ['in Isaiah 41 the Lord says', 'Isaiah 41']
  ])('leaves %s alone', (line, want) => {
    expect(normaliseForDetection(line)).toContain(want)
  })

  it('leaves a number two real chapters could claim', () => {
    // Matthew 1:11 and Matthew 11:1 both exist; guessing would put the wrong
    // passage on the screens, so it stays a number.
    expect(normaliseForDetection('Matthew 111')).toBe('Matthew 111')
  })
})

describe('the marks a recogniser puts between chapter and verse', () => {
  it.each([
    ['Hebrews 13/8, the Bible says Jesus Christ the same yesterday', 'Hebrews 13:8'],
    ['But we will go first to Matthew 17, 20. It says, if you have faith', 'Matthew 17:20'],
    ['we took the theme from Zechariah chapter 4, 6 to 9', 'Zechariah 4:6'],
    ['I will be going to Mark 11, 23 to 24', 'Mark 11:23'],
    ['and the 14th verse he said therefore awake you who sleep', 'verse 14']
  ])('%s', (line, want) => {
    expect(normaliseForDetection(line)).toContain(want)
  })

  it('leaves a list of chapters as a list of chapters', () => {
    // Psalm 23 stops at verse 6, so "23, 24" cannot be a chapter and verse.
    expect(normaliseForDetection('we sang from Psalm 23, 24 and 25')).not.toContain('23:24')
  })

  it('leaves an ordinary comma between numbers alone', () => {
    expect(normaliseForDetection('there were 17, 20 people in the room')).toContain('17, 20')
  })
})
