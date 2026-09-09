/**
 * What may not go on a wall in front of a congregation.
 *
 * The prompt asks the model for a written sentence, forbids copying a run of
 * words out of the transcript, and tells it to leave out anything too garbled
 * to state. On a clean transcript it obliges. On this church's it does not:
 * where the recogniser mangles the speech the model quotes the mangling
 * faithfully, and a real service put these on the projection —
 *
 *   "His shot. Who not thank this barrier? Who made the It's possible."
 *   "Okay, he don't have it. Okay? He said, \."
 *   "Church, last week we removed the condition of this land. Say, \."
 *
 * — which is worse than an empty screen, and was reached through a rule the
 * prompt already stated. So it is enforced here instead of asked for.
 */
import { describe, expect, it } from 'vitest'
import { readNotes } from '../../src/main/services/transcription/notes'

/** The notes that may go on the screens without an operator. */
const notes = (texts: string[], transcript = ''): string[] =>
  readNotes({ notes: texts.map((text) => ({ text, type: 'point' })) }, transcript)
    .filter((n) => n.screenable)
    .map((n) => n.text)

/** Every note, screenable or not, as the operator's panel receives them. */
const kept = (texts: string[], transcript = ''): string[] =>
  readNotes({ notes: texts.map((text) => ({ text, type: 'point' })) }, transcript).map((n) => n.text)

describe('a note cut out of the transcript', () => {
  const said =
    'okay he don t have it okay he said that his shot who not thank this barrier who made the it s possible'

  it('is not shown', () => {
    expect(notes(['His shot. Who not thank this barrier? Who made the It’s possible.'], said)).toEqual([])
  })

  it('is shown when it was written rather than cut', () => {
    expect(notes(['Faith answers what circumstances cannot.'], said)).toEqual([
      'Faith answers what circumstances cannot.'
    ])
  })

  /*
   * A phrase the preacher and the note both use is not a lift; six words in a
   * row is. Below that bar a written sentence and the sermon it came from are
   * expected to share words.
   */
  it('allows a short phrase in common', () => {
    expect(notes(['He said that faith moves God to act.'], said)).toEqual([
      'He said that faith moves God to act.'
    ])
  })

  it('has nothing to compare against when the transcript is not given', () => {
    expect(notes(['His shot. Who not thank this barrier? Who made the It’s possible.'])).toHaveLength(1)
  })

  /*
   * Dropping these outright was tried first and took a whole Bible study's
   * notes with it: 193 asked for, none shown, and none in the panel either.
   * The operator reads the transcript anyway and can tell a fragment from a
   * thought; a congregation only gets the wall.
   */
  it('still reaches the operator', () => {
    expect(kept(['His shot. Who not thank this barrier? Who made the It’s possible.'], said)).toHaveLength(1)
    expect(kept(['Okay, he don’t have it. Okay? He said,'])).toHaveLength(1)
  })
})

describe('a note that stops mid-thought', () => {
  it('is not shown', () => {
    expect(notes(['Okay, he don’t have it. Okay? He said,'])).toEqual([])
    expect(notes(['Church, last week we removed the condition of this land. Say,'])).toEqual([])
  })

  it('does not catch a short whole sentence', () => {
    expect(notes(['Rejoice.'])).toEqual(['Rejoice.'])
    expect(notes(['Trust God.'])).toEqual(['Trust God.'])
  })

  it('does not catch a sentence that merely has a comma in it', () => {
    expect(notes(['Before reconciliation comes forgiveness, and it costs something.'])).toEqual([
      'Before reconciliation comes forgiveness, and it costs something.'
    ])
  })
})

describe('a backslash', () => {
  /*
   * They arrive when a model escapes a quotation mark it then fails to close,
   * and they reach the screen exactly as written.
   */
  it('never reaches the screen', () => {
    expect(notes(['God is faithful to \\"his own\\" word.'])[0]).toBe('God is faithful to "his own" word.')
  })

  it('does not on its own make a note into a sentence', () => {
    expect(notes(['Lord in heaven has said, \\'])).toEqual([])
  })
})
