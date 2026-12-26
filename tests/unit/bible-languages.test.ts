import { describe, expect, it } from 'vitest'
import { BOOKS } from '../../src/main/services/bible/books'
import { NAMED_LANGUAGES, namedLanguage, namesIn, languageOfBooks, localName } from '../../src/main/services/bible/names'
import { formatRef, parseReferences, parseTypedReference } from '../../src/main/services/bible/parser'
import { referencesInEnglish, withoutJoins } from '../../src/main/services/bible/spoken'
import { normaliseForDetection } from '../../src/main/services/transcription/detect'
import { shownRef } from '../../src/shared/book-name'

const heard = (text: string, language: string): string[] =>
  parseReferences(normaliseForDetection(referencesInEnglish(text, language))).map(formatRef)

describe('book names', () => {
  it.each(NAMED_LANGUAGES.map((l) => [l]))('%s has 66, none twice', (language) => {
    const names = namesIn(language)
    expect(names).toHaveLength(66)
    const all = names.flat().map((n) => n.replace('+', '').toLowerCase())
    expect(new Set(all).size).toBe(all.length)
  })

  it('knows a language however a Bible file writes it', () => {
    for (const code of ['es', 'ES', 'es-419', 'spa', 'Spanish', 'Español']) expect(namedLanguage(code)).toBe('es')
    expect(namedLanguage('zh-TW')).toBe('zh-hant')
    expect(namedLanguage('en')).toBeNull()
    expect(namedLanguage('yo')).toBeNull()
    expect(languageOfBooks('zh', '起初，神創造天地')).toBe('zh-hant')
    expect(languageOfBooks('zh', '起初，神创造天地')).toBe('zh')
  })

  it('shows a reference in the translation’s language', () => {
    const juan = { book: 'John', localBook: localName('es', 43) }
    expect(shownRef('John 3:16', juan)).toBe('Juan 3:16')
    expect(shownRef('John 3:16-18', [juan])).toBe('Juan 3:16-18')
    expect(shownRef('John 3:16', { book: 'John' })).toBe('John 3:16')
  })
})

describe('every book, typed and heard, in every language', () => {
  it.each(NAMED_LANGUAGES.map((l) => [l]))('%s', (language) => {
    const wrong: string[] = []
    namesIn(language).forEach((forms, i) => {
      const book = BOOKS[i]!
      const want = book.chapters === 1 ? `${book.name} 2` : `${book.name} 1:2`
      for (const form of forms.map((name) => name.replace('+', ''))) {
        const typed = parseTypedReference(`${form} 1:2`).map(formatRef)
        if (typed.join() !== want) wrong.push(`typed ${form}: ${typed.join()} not ${want}`)
        const said = heard(`${form} 1:2`, language)
        if (said.join() !== want) wrong.push(`heard ${form}: ${said.join()} not ${want}`)
      }
    })
    expect(wrong).toEqual([])
  })
})

describe('references as they are said', () => {
  it.each([
    ['es', 'Vamos a Juan capítulo tres, versículo dieciséis, porque de tal manera', 'John 3:16'],
    ['es', 'abran sus Biblias en Juan 3:16', 'John 3:16'],
    ['es', 'San Juan 3, 16', 'John 3:16'],
    ['es', 'la primera carta a los Corintios capítulo 13 versículos 4 al 7', '1 Corinthians 13:4-7'],
    ['es', 'Primera de Juan 4:8', '1 John 4:8'],
    ['es', 'Salmo ciento diecinueve versículo ciento cinco', 'Psalms 119:105'],
    ['es', 'el versículo 16 del capítulo 3 de Juan', 'John 3:16'],
    ['es', 'en el capítulo 8 de Romanos', 'Romans 8'],
    ['es', 'Apocalipsis, en el capítulo 21, versículos del 1 al 4', 'Revelation 21:1-4'],
    ['es', 'Juan 3:16, 1 Juan 4:8', 'John 3:16,1 John 4:8'],
    ['es', 'Juan tres dieciséis', 'John 3:16'],
    ['pt', 'João capítulo três versículo dezesseis', 'John 3:16'],
    ['pt', 'Salmo 23, versículos 1 a 3', 'Psalms 23:1-3'],
    ['pt', 'primeira carta de Pedro capítulo 5 versículo 7', '1 Peter 5:7'],
    ['fr', 'Jean chapitre trois verset seize', 'John 3:16'],
    ['fr', 'Première épître aux Corinthiens, chapitre 13, versets 4 à 7', '1 Corinthians 13:4-7'],
    ['fr', 'Psaume quatre-vingt-onze verset un', 'Psalms 91:1'],
    ['de', 'Johannes 3,16', 'John 3:16'],
    ['de', 'Johannes Kapitel drei Vers sechzehn', 'John 3:16'],
    ['de', 'im ersten Korintherbrief, Kapitel 13, Verse 4 bis 7', '1 Corinthians 13:4-7'],
    ['de', '1. Mose 1,1', 'Genesis 1:1'],
    ['de', 'Psalm dreiundzwanzig Vers vier', 'Psalms 23:4'],
    ['it', 'Giovanni capitolo tre versetto sedici', 'John 3:16'],
    ['it', 'Salmo ventitré versetti 1 e 2', 'Psalms 23:1-2'],
    ['nl', 'Johannes hoofdstuk drie vers zestien', 'John 3:16'],
    ['nl', 'Psalm 91 vers 1 tot 4', 'Psalms 91:1-4'],
    ['id', 'Yohanes pasal tiga ayat enam belas', 'John 3:16'],
    ['id', 'Satu Korintus pasal 13 ayat 4 sampai 7', '1 Corinthians 13:4-7'],
    ['ko', '요한복음 3장 16절 말씀입니다', 'John 3:16'],
    ['ko', '시편 23편 1절에서 3절까지', 'Psalms 23:1-3'],
    ['zh', '请大家翻到约翰福音三章十六节，神爱世人', 'John 3:16'],
    ['zh', '約翰福音第3章第16節', 'John 3:16'],
    ['zh', '诗篇一百一十九篇一百零五节', 'Psalms 119:105'],
    ['ja', 'ヨハネの福音書3章16節', 'John 3:16'],
    ['ru', 'Евангелие от Иоанна 3 глава 16 стих', 'John 3:16'],
    ['ru', 'Иоанна, глава 3, стих 16', 'John 3:16'],
    ['pl', 'Ewangelia Jana, rozdział 3, werset 16', 'John 3:16'],
    ['ro', 'Ioan capitolul 3 versetul 16', 'John 3:16'],
    ['vi', 'Giăng đoạn 3 câu 16', 'John 3:16'],
    ['tl', 'Juan kabanata 3 talata 16', 'John 3:16'],
    ['sw', 'Yohana sura ya 3 mstari wa 16', 'John 3:16']
  ])('%s: %s', (language, text, want) => {
    expect(heard(text, language).join()).toBe(want)
  })

  it.each([
    ['es', 'Juan dos veces negó, y Marcos también'],
    ['es', 'Juan estaba bautizando en el desierto'],
    ['es', 'a las 3 de la tarde, el 24 de diciembre'],
    ['fr', 'le 3 mars, nous serons 12 dans la salle'],
    ['it', 'da 3 anni, la 4 volta'],
    ['de', 'am 3. Mai um 10 Uhr, das kostet 5 Mark'],
    ['pt', 'de 10 a 12 pessoas, no dia 5'],
    ['nl', 'de 3 kinderen, na 10 jaar'],
    ['id', 'pada jam 3 sore, ada 5 orang']
  ])('%s, nothing in: %s', (language, text) => {
    expect(heard(text, language)).toEqual([])
    expect(withoutJoins(referencesInEnglish(text, language))).toBe(text)
  })

  it('reads a verse and "next verse" with no book', () => {
    expect(referencesInEnglish('leamos el versículo diecisiete', 'es')).toBe('leamos el verse 17')
    expect(referencesInEnglish('siguiente versículo', 'es')).toBe('next verse')
    expect(referencesInEnglish('다음 절', 'ko')).toBe('next verse')
    expect(referencesInEnglish('siguiente diapositiva', 'es')).toBe('next slide')
    expect(referencesInEnglish('Diapositive précédente', 'fr')).toBe('previous slide')
    expect(referencesInEnglish('下一页', 'zh')).toBe('next slide')
  })

  it('leaves English alone', () => {
    const text = 'Turn to John chapter 3 verse 16, le 3'
    expect(referencesInEnglish(text, 'en')).toBe(text)
    expect(referencesInEnglish(text, 'en-GB')).toBe(text)
  })
})
