/**
 * References as people type them and as slides print them, in each language:
 * the book shortened the way that language's Bibles shorten it, numbered with
 * a figure, a Roman numeral or an ordinal, and begun and left for the app to
 * finish. English is read as it always was.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BOOKS } from '../../src/main/services/bible/books'
import { NAMED_LANGUAGES, namesIn, shortNamesIn } from '../../src/main/services/bible/names'
import { formatRef, parseReferences, parseTypedReference, searchedReferences, writtenReferences } from '../../src/main/services/bible/parser'
import { setHeardLanguage, typedReadings } from '../../src/main/services/bible/spoken'
import { setLanguage } from '../../src/shared/i18n'

const inLanguage = (language: string): void => {
  setLanguage(language === 'zh-hant' ? 'zh' : (language as 'es'), {})
  setHeardLanguage(language)
}
const typed = (text: string): string => parseTypedReference(text).map(formatRef).join(', ')
const written = (text: string): string => writtenReferences(text).map(formatRef).join(', ')
const searched = (text: string): string => searchedReferences(text).map(formatRef).join(', ')

afterEach(() => {
  setLanguage('en', {})
  setHeardLanguage('en')
})

/** Books whose short form, or its start, another book of the same language has too, and which that is. */
const SHARED: Record<string, string[]> = {}

describe('every book by its short form', () => {
  it.each(NAMED_LANGUAGES.map((l) => [l]))('%s has 66', (language) => {
    expect(shortNamesIn(language)).toHaveLength(66)
    const seen = new Map<string, number>()
    const twice: string[] = []
    shortNamesIn(language).forEach((forms, i) => {
      for (const form of forms) {
        if (seen.has(form) && seen.get(form) !== i) twice.push(form)
        seen.set(form, i)
      }
    })
    expect(twice).toEqual(SHARED[language] ?? [])
  })

  it.each(NAMED_LANGUAGES.map((l) => [l]))('%s, typed and written', (language) => {
    inLanguage(language)
    const wrong: string[] = []
    shortNamesIn(language).forEach((forms, i) => {
      const book = BOOKS[i]!
      const want = book.chapters === 1 ? `${book.name} 2` : `${book.name} 1:2`
      for (const form of forms) {
        for (const text of [`${form} 1:2`, `${form.replace(/^(\d) /, '$1')}1:2`, `${form}. 1,2`]) {
          if (typed(text) !== want) wrong.push(`typed ${text}: ${typed(text)}, not ${want}`)
        }
        for (const text of [`${form} 1:2`, `(${form} 1:2)`, `— ${form}. 1:2`]) {
          if (written(text) !== want) wrong.push(`written ${text}: ${written(text)}, not ${want}`)
        }
      }
    })
    expect(wrong).toEqual([])
  })

  it.each(NAMED_LANGUAGES.map((l) => [l]))('%s, the whole name searched for', (language) => {
    inLanguage(language)
    const wrong: string[] = []
    namesIn(language).forEach((forms, i) => {
      const book = BOOKS[i]!
      const want = book.chapters === 1 ? `${book.name} 2` : `${book.name} 1:2`
      for (const form of forms) if (searched(`${form.replace('+', '')} 1:2`) !== want) wrong.push(`${form}: ${searched(`${form} 1:2`)}, not ${want}`)
    })
    expect(wrong).toEqual([])
  })
})

describe('as people type them', () => {
  it.each([
    ['es', 'Jn 3:16', 'John 3:16'],
    ['es', 'jn 3 16', 'John 3:16'],
    ['es', 'Jn cap. 3 v. 16', 'John 3:16'],
    ['es', '1ª Juan 4:8', '1 John 4:8'],
    ['es', 'I Juan 4:8', '1 John 4:8'],
    ['es', '1Co 13', '1 Corinthians 13'],
    ['es', 'II Timoteo 3, 16', '2 Timothy 3:16'],
    ['es', 'Sal 23', 'Psalms 23'],
    ['es', 'Rom 8:28', 'Romans 8:28'],
    ['es', 'Ez 37', 'Ezekiel 37'],
    ['es', 'John 3:16', 'John 3:16'],
    ['es', 'Acts 2:1', 'Acts 2:1'],
    ['es', 'la segunda de Timoteo 3:16', '2 Timothy 3:16'],
    ['es', 'Salmo ciento diecinueve versículo ciento cinco', 'Psalms 119:105'],
    ['pt', 'Jo 3:16', 'John 3:16'],
    ['pt', 'Jó 3:16', 'Job 3:16'],
    ['pt', '1 Jo 4:8', '1 John 4:8'],
    ['pt', 'Jn 3:16', 'John 3:16'],
    ['pt', 'Sl 91', 'Psalms 91'],
    ['fr', 'Jn 3.16', 'John 3:16'],
    ['fr', '1 Co 13.4-7', '1 Corinthians 13:4-7'],
    ['fr', '1re Jean 4.8', '1 John 4:8'],
    ['fr', 'Es 53.5', 'Isaiah 53:5'],
    ['de', 'Joh 3,16', 'John 3:16'],
    ['de', '1. Mose 1,1', 'Genesis 1:1'],
    ['de', '5 Mo 6,4', 'Deuteronomy 6:4'],
    ['de', '1. Kor 13,4-7', '1 Corinthians 13:4-7'],
    ['de', 'Röm 8,28', 'Romans 8:28'],
    ['de', 'Rom 8,28', 'Romans 8:28'],
    ['it', 'Gv 3,16', 'John 3:16'],
    ['it', '1 Re 3,5', '1 Kings 3:5'],
    ['it', 'Sal 23', 'Psalms 23'],
    ['nl', 'Joh. 3:16', 'John 3:16'],
    ['nl', '1 Kor. 13', '1 Corinthians 13'],
    ['nl', 'Op 21:4', 'Revelation 21:4'],
    ['pl', 'J 3,16', 'John 3:16'],
    ['pl', 'Jan 3,16', 'John 3:16'],
    ['pl', '1 Kor 13,4-7', '1 Corinthians 13:4-7'],
    ['pl', 'Łk 2,11', 'Luke 2:11'],
    ['pl', 'Lk 2,11', 'Luke 2:11'],
    ['ro', 'In 3:16', 'John 3:16'],
    ['ro', 'Ps 23', 'Psalms 23'],
    ['ro', '1 Cor 13:4', '1 Corinthians 13:4'],
    ['ru', 'Ин 3:16', 'John 3:16'],
    ['ru', 'Ин. 3:16', 'John 3:16'],
    ['ru', '1-е Коринфянам 13:4', '1 Corinthians 13:4'],
    ['ru', '1 Кор 13:4-7', '1 Corinthians 13:4-7'],
    ['ru', 'Пс 22', 'Psalms 22'],
    ['ru', '4 Цар 5:1', '2 Kings 5:1'],
    ['ko', '요 3:16', 'John 3:16'],
    ['ko', '요3:16', 'John 3:16'],
    ['ko', '요한 3:16', 'John 3:16'],
    ['ko', '고전 13장 4절', '1 Corinthians 13:4'],
    ['ko', '시 23편', 'Psalms 23'],
    ['zh', '约3:16', 'John 3:16'],
    ['zh', '約 3:16', 'John 3:16'],
    ['zh', '约翰福音3：16', 'John 3:16'],
    ['zh', '林前13:4-7', '1 Corinthians 13:4-7'],
    ['zh', '诗23', 'Psalms 23'],
    ['ja', 'ヨハネ3:16', 'John 3:16'],
    ['ja', 'ヨハ 3:16', 'John 3:16'],
    ['ja', '1コリ13:4', '1 Corinthians 13:4'],
    ['ja', '詩篇23篇', 'Psalms 23'],
    ['vi', 'Gi 3:16', 'John 3:16'],
    ['vi', 'Giang 3:16', 'John 3:16'],
    ['vi', 'Thi 23', 'Psalms 23'],
    ['id', 'Yoh 3:16', 'John 3:16'],
    ['id', 'Mzm 23', 'Psalms 23'],
    ['tl', 'Jn 3:16', 'John 3:16'],
    ['tl', 'Awit 23', 'Psalms 23'],
    ['sw', 'Yn 3:16', 'John 3:16'],
    ['sw', 'Zab 23', 'Psalms 23']
  ])('%s: %s', (language, text, want) => {
    inLanguage(language)
    expect(typed(text)).toBe(want)
  })

  it('is English as before in an English app', () => {
    for (const [text, want] of [['ez 3', 'Ezra 3'], ['jn 3:16', 'John 3:16'], ['1 jo 4:8', '1 John 4:8'], ['Songs 2', 'Song of Solomon 2'], ['Juan 3:16', 'John 3:16'], ['Johannes 3,16', 'John 3:16'], ['is 40:31', 'Isaiah 40:31']] as const) expect(typed(text)).toBe(want)
    expect(searched('John 3:16')).toBe('John 3:16')
    expect(searched('the 12 disciples')).toBe('')
  })

  it('reads the sermon’s language in an English app, after English', () => {
    setHeardLanguage('es')
    expect(typed('Fil 4:13')).toBe('Philippians 4:13')
    expect(typed('Ap 21:4')).toBe('Revelation 21:4')
    expect(typed('John 3:16')).toBe('John 3:16')
    expect(searched('Juan 3:16')).toBe('John 3:16')
  })
})

describe('as slides print them', () => {
  it.each([
    ['es', 'Porque de tal manera amó Dios al mundo (Jn 3:16)', 'John 3:16'],
    ['es', 'II Timoteo 3:16\nI Pedro 5:7', '2 Timothy 3:16, 1 Peter 5:7'],
    ['es', 'JN 3:16 · MT 5:3-5', 'John 3:16, Matthew 5:3-5'],
    ['fr', 'Car Dieu a tant aimé le monde. Jn 3.16', 'John 3:16'],
    ['de', 'Also hat Gott die Welt geliebt (Joh 3,16)', 'John 3:16'],
    ['de', 'vgl. Röm 8,28; 1. Kor 13,4-7', 'Romans 8:28, 1 Corinthians 13:4-7'],
    ['it', 'Gv 3,16', 'John 3:16'],
    ['pl', 'Albowiem tak Bóg umiłował świat (J 3,16)', 'John 3:16'],
    ['ru', 'Ибо так возлюбил Бог мир (Ин. 3:16)', 'John 3:16'],
    ['ko', '하나님이 세상을 이처럼 사랑하사 (요 3:16)', 'John 3:16'],
    ['ko', '롬8:28, 고전 13:4-7', 'Romans 8:28, 1 Corinthians 13:4-7'],
    ['zh', '神爱世人（约3:16）', 'John 3:16'],
    ['zh', '参太5:3', 'Matthew 5:3'],
    ['ja', '神は世を愛された（ヨハ3:16）', 'John 3:16'],
    ['sw', 'Kwa maana Mungu aliupenda ulimwengu (Yn 3:16)', 'John 3:16']
  ])('%s: %s', (language, text, want) => {
    inLanguage(language)
    expect(written(text)).toBe(want)
  })

  it.each([
    ['de', 'Am 3.12. um 18 Uhr'],
    ['de', 'Mi 19:30 Bibelstunde'],
    ['de', 'Am 24.12. feiern wir'],
    ['it', 'Gio 20:30 prove del coro'],
    ['es', 'Es 3 veces santo'],
    ['fr', 'Le 3.12 à 10 h'],
    ['zh', '雅各的3个儿子'],
    ['ko', '오전 11:00 예배'],
    ['pl', 'O 10:30 nabożeństwo']
  ])('%s, nothing in: %s', (language, text) => {
    inLanguage(language)
    expect(writtenReferences(text).filter((r) => !r.pastTheEnd).map(formatRef)).toEqual([])
  })
})

describe('a search of only words', () => {
  beforeEach(() => inLanguage('es'))
  it.each([['los 12 apóstoles'], ['fe esperanza y amor'], ['40 días en el desierto'], ['el 3 día']])('%s is not a reference', (text) => {
    expect(searched(text)).toBe('')
  })
  it('gives nothing where nothing is read', () => {
    expect(typedReadings('fe esperanza', 'es')).toEqual([])
    expect(parseReferences('Juan 3:16')).toEqual([])
  })
})
