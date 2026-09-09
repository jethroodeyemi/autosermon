/**
 * A note is written, not cut out of the transcript.
 *
 * The operator's report was that projected points read as verbatim fragments
 * rather than sentences, and the cause was the wording that shipped: "prefer
 * the speaker's own wording" is an instruction to lift a run of words out of a
 * transcript that arrives mid-sentence with the recogniser's mistakes still in
 * it. Asked over twelve recorded services, the old wording lifted 30 of 42
 * notes verbatim and the new one 4 of 42 — measured by
 * `tests/asr/notes-phrasing.mjs`, which needs a model and a recording and so
 * cannot run here.
 *
 * What can be pinned down here is that the instruction is actually in the
 * prompt, that a church which never touched its guidance is moved onto the new
 * one, and that a label the model writes into the text is taken off before it
 * reaches a screen.
 */
import { describe, expect, it } from 'vitest'
import { defaultSettings } from '../../src/shared/defaults'
import { migrateSettings } from '../../src/main/services/settings'
import { asSentence, readNotes } from '../../src/main/services/transcription/notes'

describe('the guidance a church starts with', () => {
  const guidance = defaultSettings().bible.aiNotes.guidance

  it('asks for a sentence', () => {
    expect(guidance.toLowerCase()).toContain('complete sentence')
  })

  it('no longer asks for the speaker’s own wording', () => {
    expect(guidance.toLowerCase()).not.toContain('own wording')
    expect(guidance.toLowerCase()).not.toContain('quotable')
  })
})

describe('a settings file written before that', () => {
  const OLD =
    'Capture concise, quotable notes as the sermon unfolds. Prefer the speaker’s own wording. ' +
    'One idea per note, at most 18 words. Skip filler, greetings and repetition.'

  it('is moved onto the new guidance', () => {
    const data = migrateSettings({ version: 1, bible: { aiNotes: { guidance: OLD } } })
    const bible = data.bible as { aiNotes: { guidance: string } }
    expect(bible.aiNotes.guidance).toBe(defaultSettings().bible.aiNotes.guidance)
  })

  it('keeps guidance a church wrote for itself', () => {
    const mine = 'Only capture the three points. Nothing else.'
    const data = migrateSettings({ version: 1, bible: { aiNotes: { guidance: mine } } })
    const bible = data.bible as { aiNotes: { guidance: string } }
    expect(bible.aiNotes.guidance, 'a church’s own wording was overwritten').toBe(mine)
  })

  it('leaves a file that has already been through it alone', () => {
    const data = migrateSettings({ version: 2, bible: { aiNotes: { guidance: OLD } } })
    const bible = data.bible as { aiNotes: { guidance: string } }
    expect(bible.aiNotes.guidance).toBe(OLD)
  })
})

describe('a label the model wrote into the note', () => {
  it('is taken off before it reaches a screen', () => {
    const got = readNotes({
      notes: [
        { text: 'Point: Forgiveness must come before reconciliation.', type: 'point' },
        { text: 'Application: We must forgive and release anger.', type: 'application' },
        { text: 'Key point - God does not change.', type: 'point' }
      ]
    })
    expect(got.map((n) => n.text)).toEqual([
      'Forgiveness must come before reconciliation.',
      'We must forgive and release anger.',
      'God does not change.'
    ])
  })

  it('leaves a sentence that merely starts with one of those words', () => {
    // "Point" is a word a preacher uses; only a label with its colon goes.
    const got = readNotes({ notes: [{ text: 'Points of law do not save anyone.', type: 'point' }] })
    expect(got[0].text).toBe('Points of law do not save anyone.')
  })

  it('keeps the type it was given, whatever the text said', () => {
    const got = readNotes({ notes: [{ text: 'Point: he is risen.', type: 'quote' }] })
    expect(got[0]).toMatchObject({ text: 'He is risen.', type: 'quote' })
  })
})

describe('a note as a sentence', () => {
  it.each([
    ['forgiveness precedes reconciliation', 'Forgiveness precedes reconciliation.'],
    ['God does not change', 'God does not change.'],
    ['He is risen.', 'He is risen.'],
    ['is he really risen?', 'Is he really risen?'],
    ['what a God!', 'What a God!'],
    ['"not by might, nor by power"', '"Not by might, nor by power".'],
    ['the sky is the starting point…', 'The sky is the starting point…'],
    ['  he is faithful  ', 'He is faithful.'],
    ['He said “go.”', 'He said “go.”'],
    ['God is with you (Isaiah 41)', 'God is with you (Isaiah 41).']
  ])('%s', (raw, want) => {
    expect(asSentence(raw)).toBe(want)
  })

  it('is nothing when there was nothing', () => {
    expect(asSentence('   ')).toBe('')
  })

  it('shapes what reaches the operator, label and all', () => {
    const got = readNotes({ notes: [{ text: 'point: forgiveness precedes reconciliation', type: 'point' }] })
    expect(got[0].text).toBe('Forgiveness precedes reconciliation.')
  })
})
