/**
 * What the program service is allowed to put on a congregation's screens.
 *
 * The guard used to stop at the envelope — an object with a string `type` —
 * and every renderer downstream reads the payload with no doubt at all. So a
 * card of the right shape and the wrong contents does not degrade, it takes
 * the output out: `{ type: 'slide' }` with no slide reaches `slide.background`
 * in SlideView and throws inside render, and with no error boundary in the
 * projection window React unmounts the tree — that screen paints nothing for
 * the rest of the service, including the next slide and the next verse. A
 * type nobody knows falls through to the message branch and shows black.
 *
 * This is reachable from the LAN API and from a sync peer, i.e. from another
 * machine on the church wi-fi, which is why it is worth a test.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  screen: {
    getAllDisplays: () => [],
    getPrimaryDisplay: () => null,
    on: () => undefined,
    removeListener: () => undefined
  }
}))

const { showable } = await import('../../src/main/services/program')

const slide = {
  id: 's1',
  kind: 'text',
  background: { type: 'solid', value: '#000' },
  layers: [],
  transition: { kind: 'fade', duration: 220 }
}

describe('what the audience display can show', () => {
  it('shows a slide, a verse, a note and a message', () => {
    expect(showable({ type: 'slide', itemId: 'i1', slideIndex: 0, slide })).toBe(true)
    expect(showable({ type: 'scripture', ref: 'John 3:16', translation: 'KJV', verses: [{ text: 'For God' }] })).toBe(true)
    expect(showable({ type: 'note', note: { text: 'He is the vine', type: 'point' } })).toBe(true)
    expect(showable({ type: 'message', text: 'Offering now' })).toBe(true)
  })

  // A slide with no slide is the one that kills the projection window.
  it('refuses a slide card with nothing on it', () => {
    expect(showable({ type: 'slide', itemId: 'i1', slideIndex: 0 })).toBe(false)
    expect(showable({ type: 'slide', itemId: 'i1', slideIndex: 0, slide: null })).toBe(false)
    expect(showable({ type: 'slide', itemId: 'i1', slideIndex: 0, slide: { ...slide, layers: undefined } })).toBe(false)
    expect(showable({ type: 'slide', itemId: 'i1', slideIndex: 0, slide: { ...slide, background: undefined } })).toBe(false)
  })

  it('refuses a scripture card with no verses', () => {
    expect(showable({ type: 'scripture', ref: 'John 3:16', translation: 'KJV', verses: [] })).toBe(false)
    expect(showable({ type: 'scripture', ref: 'John 3:16', translation: 'KJV' })).toBe(false)
  })

  it('refuses a note with no words', () => {
    expect(showable({ type: 'note', note: { type: 'point' } })).toBe(false)
    expect(showable({ type: 'note', note: { text: '   ', type: 'point' } })).toBe(false)
    expect(showable({ type: 'note' })).toBe(false)
  })

  it('refuses a message of spaces, which lights a projector on nothing', () => {
    expect(showable({ type: 'message', text: '   ' })).toBe(false)
    expect(showable({ type: 'message', text: '\n\t' })).toBe(false)
    expect(showable({ type: 'message' })).toBe(false)
  })

  it('refuses a kind no screen has a renderer for', () => {
    expect(showable({ type: 'countdown', text: 'five minutes' })).toBe(false)
    expect(showable({ type: '' })).toBe(false)
  })

  it('refuses what is not a card at all', () => {
    expect(showable(null)).toBe(false)
    expect(showable('slide')).toBe(false)
    expect(showable([])).toBe(false)
  })
})
