/**
 * Pasted text into slides, with a song's section labels read as groups.
 *
 * New song and Quick import both go through the no-template splitter, so a
 * song pasted with "[Chorus]" on its own line has to come out with a Chorus
 * group — the section keys and the song follower go by it — and sermon notes
 * with no labels have to come out exactly as they always did.
 */
import { describe, expect, it } from 'vitest'
import type { Slide } from '../../src/shared/types'
import { sectionChunks, slidesFromText } from '../../src/main/services/importers'

const words = (slide: Slide): string =>
  slide.layers.map((l) => (l.kind === 'text' ? l.text : '')).join('\n')

describe('slidesFromText', () => {
  it('reads bracketed, colon and bare labels as groups and leaves them off the slides', () => {
    const slides = slidesFromText(
      [
        '[Verse 1]',
        'Amazing grace, how sweet the sound',
        'That saved a wretch like me',
        '',
        'I once was lost, but now am found',
        '',
        'Chorus:',
        'My chains are gone',
        '',
        'Bridge',
        'The earth shall soon dissolve like snow'
      ].join('\n')
    )
    expect(slides.map((s) => s.group)).toEqual(['Verse 1', 'Verse 1', 'Chorus', 'Bridge'])
    expect(words(slides[0])).toBe('Amazing grace, how sweet the sound\nThat saved a wretch like me')
    expect(slides.map(words).join('\n')).not.toMatch(/\[Verse 1\]|Chorus:/)
  })

  it('leaves text with no section labels exactly as it was', () => {
    const slides = slidesFromText('Announcements:\nChoir practice is on Thursday\n\nFirst verse line\n\nSecond verse line')
    expect(slides.map((s) => s.group)).toEqual([undefined, undefined, undefined])
    expect(words(slides[0])).toBe('Announcements:\nChoir practice is on Thursday')
    expect(words(slides[2])).toBe('Second verse line')
  })
})

describe('sectionChunks', () => {
  it('takes a label on its own paragraph as the group of what follows', () => {
    expect(sectionChunks(['[Chorus]', 'He is Lord', 'He is risen'])).toEqual([
      { text: 'He is Lord', group: 'Chorus' },
      { text: 'He is risen', group: 'Chorus' }
    ])
  })
})
