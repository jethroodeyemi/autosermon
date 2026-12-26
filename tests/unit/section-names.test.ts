import { describe, expect, it } from 'vitest'
import { canonicalGroup, slidesFromText } from '../../src/main/services/importers'
import { sectionInEnglish } from '../../src/shared/section-names'

describe('song sections named in other languages', () => {
  it.each([
    ['[Coro]', 'Chorus'], ['Estrofa 2:', 'Verse 2'], ['(Verso 1)', 'Verse 1'], ['Refrão', 'Chorus'], ['[Pont]', 'Bridge'], ['Strophe 3', 'Verse 3'],
    ['Припев:', 'Chorus'], ['Куплет 1', 'Verse 1'], ['1절', 'Verse 1'], ['[후렴]', 'Chorus'], ['【副歌】', 'Chorus'], ['サビ', 'Chorus'],
    ['Điệp khúc:', 'Chorus'], ['[Reff]', 'Chorus'], ['Kiitikio', 'Chorus'], ['[Chorus]', 'Chorus'], ['V2', 'Verse 2']
  ])('%s is %s', (label, group) => expect(canonicalGroup(label.replace(/^\((.*)\)$/, '[$1]'))).toBe(group))

  it('leaves a sung line alone', () => {
    for (const line of ['Puente', 'Final', 'Santo, santo, santo', 'Gloria a Dios', 'Kết', 'Amen']) expect(sectionInEnglish(line)).toBe(line)
  })

  it('groups pasted lyrics', () => {
    const slides = slidesFromText('Estrofa 1:\nuna línea\n\nCoro\notra línea\n\n[Puente]\nla última')
    expect(slides.map((s) => s.group)).toEqual(['Verse 1', 'Chorus', 'Bridge'])
  })
})
