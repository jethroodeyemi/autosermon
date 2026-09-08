/**
 * Whisper's runaway, which a short window provokes and which must not be
 * treated as a transcript.
 *
 * Given a fragment with no clear ending the model can emit the same clause
 * over and over until it hits the token limit. It looks like speech, so it
 * reaches the operator's screen, the director's vote on what part of the
 * service this is, and — since a settled paragraph is scanned for scripture —
 * the verse detector as well.
 */
import { describe, expect, it } from 'vitest'
import { isRepetitionLoop } from '../../src/main/services/transcription/modes'

describe('the runaway guard', () => {
  it('catches a long clause repeated back to back', () => {
    /*
     * Taken from a real sermon window, which came back as nine copies of a
     * fourteen-word clause with the last one trailing off differently. The
     * old guard looked at eight words anchored to the end of the line and
     * missed both, and a hundred and fifty invented words went through.
     */
    const clause = 'basically telling us, church, that all that you have acquired in the world is'
    const heard = `Neil. And that analogy of the rich man is ${clause} ${clause} ${clause} ${clause} ${clause} actually telling us, church, that all that you have acquired in the world is there.`
    expect(isRepetitionLoop(heard)).toBe(true)
  })

  it('still catches the short one at the end of the line', () => {
    const heard =
      'the Lord God almighty who was and is and which is to come and which is to come and which is to come and which is to come and which is to come'
    expect(isRepetitionLoop(heard)).toBe(true)
  })

  it('leaves a preacher who says a line three times alone', () => {
    const heard =
      'He is able. He is able. He is able. That is what the scripture says about the God that we serve this morning, church.'
    expect(isRepetitionLoop(heard)).toBe(false)
  })

  it('leaves a whole paragraph of ordinary preaching alone', () => {
    const heard =
      'And the context behind that is in that particular time there was an actual gate called the eye of the needle, a narrow gate that allowed people to enter into Jerusalem, and the camel had to unload its goods in order to pass through it.'
    expect(isRepetitionLoop(heard)).toBe(false)
  })

  it('leaves a short line alone however much it repeats', () => {
    // Not enough words to tell a chorus from a failure, so it is not judged.
    expect(isRepetitionLoop('hallelujah hallelujah hallelujah hallelujah')).toBe(false)
  })
})
