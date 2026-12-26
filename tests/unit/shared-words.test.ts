/** Words compared in every alphabet, with English exactly as it was (shared/words.ts). */
import { afterAll, describe, expect, it } from 'vitest'
import { simplified } from '../../src/shared/chinese'
import { shownRef } from '../../src/shared/book-name'
import { folded, letters, paired, plainStops, plainWords, spaced, unspaced } from '../../src/shared/words'
import { comparable } from '../../src/main/services/transcription/detect'
import { lyricKeys } from '../../src/main/services/director/songs'
import { readingWords } from '../../src/main/services/bible/read-along'
import { tokensOf } from '../../src/main/services/bible/search'
import { setHeardLanguage } from '../../src/main/services/bible/spoken'
import { languageOfText } from '../../src/main/services/bible/names'
import { resolveBookCell, rowsFromLines } from '../../src/main/services/bible/import'
import { BOOKS } from '../../src/main/services/bible/books'
import { NAMED_LANGUAGES, namesIn } from '../../src/main/services/bible/names'
import { withoutRepeat, streamed } from '../../src/main/services/transcription/nvidia/worker'
import { verseSlide } from '../../src/shared/verse-slide'
import { NVIDIA_MULTILINGUAL, nvidiaHears } from '../../src/main/services/transcription/nvidia/install'
import { SERVICE_LANGUAGES } from '../../src/shared/languages'

afterAll(() => setHeardLanguage('en'))

describe('words', () => {
  it('keeps English as it was', () => {
    expect(folded("The LORD's")).toBe("the lord's")
    expect(letters("God’s")).toBe('gods')
    expect(comparable('loveth')).toBe('lov')
    expect(plainWords('Way Maker (Live)')).toEqual(['way', 'maker', 'live'])
    expect(tokensOf('I will be').map((t) => t.word)).toEqual(['i', 'will', 'be'])
  })
  it('keeps the letters of other alphabets', () => {
    expect(letters('corazón')).toBe('corazon')
    expect(tokensOf('El corazón de Dios').map((t) => t.word)).toEqual(['el', 'corazon', 'de', 'dios'])
    expect(tokensOf('возлюбил Бог').map((t) => t.word)).toEqual(['возлюбил', 'бог'])
    expect(letters('사랑하사')).toBe('사랑하사')
    expect(comparable('하나님이')).toBe(comparable('하나님을'))
  })
  it('reads Chinese and Japanese two characters at a time', () => {
    expect(spaced('神爱世人')).toBe('神 爱 世 人')
    expect(unspaced(spaced('神爱世人，甚至将他的独生子'))).toBe('神爱世人，甚至将他的独生子')
    expect(paired(['神', '爱', '世'])).toEqual(['神爱', '爱世', '世'])
    // A sentence's end is where any other language has it, and no pair is made across it.
    expect(spaced('神爱世人。请看')).toBe('神 爱 世 人。 请 看')
    expect(spaced(plainStops('神爱世人。请看'))).toBe('神 爱 世 人. 请 看')
    expect(paired(['世', '人.', '请', '看'])).toEqual(['世人', '人.', '请看', '看'])
    expect(tokensOf('イエスは言われた')[0]!.word).toBe('イエス')
    // Spaces a Bible puts round names do not part the words.
    expect(tokensOf('把兒女 獻').map((t) => t.word)).toEqual(tokensOf('把儿女献').map((t) => t.word))
    expect(simplified('約翰福音')).toBe('约翰福音')
  })
  it('leaves out the words in every sentence of the service’s language', () => {
    setHeardLanguage('es')
    expect(comparable('porque')).toBe('')
    expect(comparable('veintiocho')).toBe('')
    expect(comparable('unigénito')).not.toBe('')
    expect(lyricKeys('Santo es el Señor')).toHaveLength(2)
    expect(readingWords('En el principio creó Dios')).toContain('principio')
    setHeardLanguage('en')
    expect(comparable('porque')).not.toBe('')
  })
})

describe('a Bible in another language', () => {
  it('is told by its words when its file does not say', () => {
    expect(languageOfText('Porque de tal manera amó Dios al mundo, que ha dado a su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.')).toBe('es')
    expect(languageOfText('For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish.')).toBe('en')
    expect(languageOfText('神爱世人，甚至将他的独生子赐给他们，叫一切信他的，不至灭亡，反得永生。因为神差他的儿子降世，不是要定世人的罪，乃是要叫世人因他得救。信他的人，不被定罪。')).toBe('zh')
  })
  it('is imported by its own book names', () => {
    const wrong: string[] = []
    for (const language of NAMED_LANGUAGES) namesIn(language).forEach((forms, i) => { if (resolveBookCell(forms[0]!) !== i + 1) wrong.push(`${language} ${forms[0]} → ${BOOKS[resolveBookCell(forms[0]!) - 1]?.name}`) })
    expect(wrong).toEqual([])
    expect(rowsFromLines('Génesis 1:1 En el principio creó Dios')).toEqual([{ b: 1, c: 1, v: 1, t: 'En el principio creó Dios' }])
    expect(rowsFromLines('요한복음 3:16 하나님이 세상을')).toHaveLength(1)
  })
  it('names its books on every screen', () => {
    const verse = { ref: 'John 3:16', bookIndex: 43, book: 'John', localBook: 'Juan', chapter: 3, verse: 16, text: 'Porque de tal manera', translation: 'RV1960' }
    expect(shownRef('John 3:16-17', [verse])).toBe('Juan 3:16-17')
    expect(shownRef('John 3:16', [{ book: 'John' }])).toBe('John 3:16')
    const slide = verseSlide({ type: 'scripture', verses: [verse], ref: 'John 3:16', translation: 'RV1960' }, { id: 't', name: 't', layers: [] } as never)
    expect(JSON.stringify(slide.layers)).toContain('Juan 3:16')
    expect(slide.scripture?.ref).toBe('John 3:16')
  })
})

describe('the multilingual speech pair', () => {
  it('hears most of the languages a service can be in', () => {
    expect(SERVICE_LANGUAGES.map((l) => l.value).filter((v) => !nvidiaHears(NVIDIA_MULTILINGUAL, v.split('-')[0]!))).toEqual(['id', 'tl', 'sw'])
  })
  it('puts the spaces back between Korean words', () => {
    expect(streamed({ text: '하나님이세상을', tokens: [' ', '하나', '님이', ' ', '세상을'] })).toBe('하나님이 세상을')
    expect(streamed({ text: ' hola a todos', tokens: ['x'] })).toBe('hola a todos')
    expect(withoutRepeat('в начале', 'начале было')).toBe('было')
  })
})
