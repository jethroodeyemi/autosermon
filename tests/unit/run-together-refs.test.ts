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

  /*
   * 14 Jun (verse audit, 8 Dec night): "The book of Hebrews 14. Fourteen uh
   * four four four sixteen says, Let us therefore come" was Hebrews 4:14 and
   * 4:16, a four lost. Fourteen is one word said, not a one and a four.
   */
  it('leaves ten to nineteen whole', () => {
    expect(normaliseForDetection('The book of Hebrews 14.')).not.toContain('1:4')
    expect(normaliseForDetection('in Philippians 11 he says')).not.toContain('1:1')
    // A chapter and verse a digit each is still cut.
    expect(normaliseForDetection('The book of Philippians 46.')).toContain('Philippians 4:6')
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

describe('a reading given verses first', () => {
  /*
   * "I want us to read from 39-44 John 11" is how the passage a whole sermon
   * was built on was announced, and John 11 went up at its first verse.
   */
  it('reads the verses said before the book', () => {
    expect(normaliseForDetection('I want us to read from 39-44 John 11')).toContain('John 11:39-44')
    expect(normaliseForDetection('read from 39 to 44 John 11 and see')).toContain('John 11:39-44')
    expect(normaliseForDetection('16 to 18, Hebrews 11, and then')).toContain('Hebrews 11:16-18')
  })

  it('leaves the spoken-word form alone, for now', () => {
    /*
     * Number words become digits only once a book name has been seen, so a
     * range said entirely in words before the book is still words when this
     * runs. The recogniser writes "39-44" in practice — that is what the
     * captions of this service hold — so this is a gap rather than a failure,
     * and it is written down rather than quietly assumed away.
     */
    expect(normaliseForDetection('from thirty nine to forty four John eleven')).toContain('John 11')
  })

  it('leaves numbers alone when there is no book in them', () => {
    const said = 'we grew from 10 to 15 people 20 years ago'
    expect(normaliseForDetection(said)).toBe(said)
  })

  it('refuses a range the chapter does not have', () => {
    // Jude has one chapter and 25 verses; 39-44 is not in it.
    const said = 'from 39 to 44 Jude 1'
    expect(normaliseForDetection(said)).toBe(said)
  })

  it('refuses a book that has no such chapter', () => {
    const said = 'from 2 to 3 Jude 9'
    expect(normaliseForDetection(said)).toBe(said)
  })
})

/**
 * The little words a passage is announced with.
 *
 * "From verse three to five" is the ordinary way to give a range aloud —
 * eight of them across four recorded services, and a teaching service where
 * the whole hour is passages. These did not fail quietly: the book and
 * chapter still parsed, so the whole chapter reached the screens in place of
 * the verses asked for.
 */
describe('a passage announced the way people announce one', () => {
  it.each([
    // The normaliser rewrites the grammar; the parser is what turns
    // "Second Corinthians" into 2 Corinthians, so the words stay here.
    ['Second Corinthians chapter 10 from verse 3 to 5', 'Second Corinthians 10:3-5'],
    ['Deuteronomy chapter 6 from verse 6 to 9', 'Deuteronomy 6:6-9'],
    ['in Luke chapter 17 from verse 11 to 19', 'Luke 17:11-19'],
    ['turn to Romans 8 from verse 28 to 30', 'Romans 8:28-30'],
    ['let us go to Psalms 115 and verse 1', 'Psalms 115:1'],
    ['Isaiah 55 and verse 11', 'Isaiah 55:11'],
    ['the book of Ephesians chapter 6 and verse 12', 'Ephesians 6:12'],
    ['Genesis chapter 1 from verse 1 to 3', 'Genesis 1:1-3']
  ])('%s', (line, want) => {
    expect(normaliseForDetection(line)).toContain(want)
  })

  it('leaves a chapter nobody gave a verse for alone', () => {
    expect(normaliseForDetection('we read the whole of Psalm 119')).toContain('Psalm 119')
    expect(normaliseForDetection('turn to Genesis 50')).toContain('Genesis 50')
  })
})
