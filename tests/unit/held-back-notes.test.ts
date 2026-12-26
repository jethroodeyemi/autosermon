/**
 * What survives when a note becomes a slide.
 *
 * The notes engine decides which notes may reach the room on their own; the
 * ones it refuses still sit in the operator's panel with an "Add as slide"
 * button beside them. Filing is allowed — the operator is reading the note when
 * they click, and a mangled line is often worth keeping and fixing. What the
 * slide must not do is arrive in the library looking like every other slide,
 * because the click that sends it up next Sunday is nobody reading it.
 */
import { describe, expect, it } from 'vitest'
import type { AiNote, Slide } from '../../src/shared/types'
import { heldBackLabel, heldBack, noteSlide } from '../../src/renderer/src/lib/heldNotes'

const note = (over: Partial<AiNote> = {}): AiNote => ({
  id: 'n1',
  text: 'His shot. Who not thank this barrier? Who made the It’s possible.',
  type: 'point',
  at: 0,
  starred: false,
  shared: false,
  ...over
})

const slideText = (slide: Slide): string =>
  slide.layers
    .filter((l) => l.kind === 'text')
    .map((l) => (l.kind === 'text' ? l.text : ''))
    .join('\n')

describe('a note filed as a slide', () => {
  it('is named for what the app made of it', () => {
    expect(noteSlide(note({ screenable: false })).title).toBe(heldBackLabel())
  })

  it('is filed unmarked when the app would have screened it itself', () => {
    const written = note({ text: 'Faith answers what circumstances cannot.', screenable: true })
    expect(noteSlide(written).title).toBeUndefined()
  })

  it('is filed rather than blocked, with the wording untouched', () => {
    expect(slideText(noteSlide(note({ screenable: false })))).toContain('Who not thank this barrier')
  })
})

describe('a note from before the app judged them', () => {
  // Absent means yes, so an old session is not retroactively held back.
  it('is not held back', () => {
    expect(heldBack(note())).toBe(false)
    expect(noteSlide(note()).title).toBeUndefined()
  })
})
