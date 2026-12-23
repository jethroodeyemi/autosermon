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

describe('slidesFromText with Lines per slide', () => {
  it('cuts lyrics with no blank lines into slides of that many lines', () => {
    const slides = slidesFromText('one\ntwo\nthree\nfour\nfive', 2)
    expect(slides.map(words)).toEqual(['one\ntwo', 'three\nfour', 'five'])
  })

  it('starts a new slide at a blank line, so a slide never runs into the next block', () => {
    const slides = slidesFromText('one\ntwo\nthree\n\nfour\nfive', 2)
    expect(slides.map(words)).toEqual(['one\ntwo', 'three', 'four\nfive'])
  })

  it('reads a section name on its own line as a new section with no blank line before it', () => {
    const slides = slidesFromText(
      ['[Verse 1]', 'Amazing grace, how sweet the sound', 'That saved a wretch like me', 'I once was lost', 'Chorus:', 'My chains are gone', 'I have been set free'].join('\n'),
      2
    )
    expect(slides.map((s) => s.group)).toEqual(['Verse 1', 'Verse 1', 'Chorus'])
    expect(slides.map(words)).toEqual([
      'Amazing grace, how sweet the sound\nThat saved a wretch like me',
      'I once was lost',
      'My chains are gone\nI have been set free'
    ])
  })

  it('keeps text with no labels as plain slides, and treats 0 or nothing as No limit', () => {
    expect(slidesFromText('Choir practice\nis on Thursday\nat seven', 1).map(words)).toEqual(['Choir practice', 'is on Thursday', 'at seven'])
    expect(slidesFromText('a\nb\nc', 0).map(words)).toEqual(['a\nb\nc'])
    expect(slidesFromText('a\nb\nc').map(words)).toEqual(['a\nb\nc'])
  })

  it('keeps Windows line ends and stray spaces out of the slides', () => {
    expect(slidesFromText('  one  \r\ntwo\r\n\r\nthree', 3).map(words)).toEqual(['one\ntwo', 'three'])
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
