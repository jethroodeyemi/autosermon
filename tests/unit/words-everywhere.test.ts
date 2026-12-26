/**
 * How long a text is and which name is which, where a word is not a run of
 * the letters a to z with a space either side: a Chinese prayer point is not
 * one word, two Russian ones are not both empty.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { calledAs, mayBecome, setHeardLanguage } from '../../src/main/services/bible/spoken'
import { ReadAlong } from '../../src/main/services/bible/read-along'
import { readPoints, samePoint } from '../../src/main/services/director/prayer'
import { asSentence, readNotes } from '../../src/main/services/transcription/notes'
import { toSrt } from '../../src/main/services/transcription/sessions'
import { roleOf } from '../../src/shared/text-slots'
import { nameWords, wordCount } from '../../src/shared/words'

afterEach(() => setHeardLanguage('en'))

describe('how many words', () => {
  it('counts by spaces where there are any', () => {
    expect(wordCount('')).toBe(0)
    expect(wordCount('  For God so loved the world ')).toBe(6)
    expect(wordCount('Porque de tal manera amó Dios')).toBe(6)
    expect(wordCount('Ибо так возлюбил Бог мир')).toBe(5)
  })
  it('counts what Chinese, Japanese and Korean say of as many', () => {
    expect(wordCount('神爱世人，甚至将他的独生子赐给他们')).toBeCloseTo(9.6)
    expect(wordCount('神は、そのひとり子を賜わったほどに')).toBeGreaterThan(5)
    expect(wordCount('하나님이 세상을 이처럼 사랑하사')).toBeCloseTo(5.2)
  })
  it('takes a name’s words in any alphabet', () => {
    expect(nameWords('The Easter Service')).toEqual(['the', 'easter', 'service'])
    expect(nameWords('Пасхальная служба')).toEqual(['пасхальная', 'служба'])
    expect(nameWords('부활절 예배')).toEqual(['부활절', '예배'])
    expect(nameWords('复活节崇拜')).toContain('复活')
  })
})

describe('prayer points', () => {
  it('are kept in every script', () => {
    const points = ['为我们的教会祷告', '私たちの教会のために祈りましょう', '우리 교회를 위해 기도합시다', 'Помолимся за нашу церковь']
    expect(readPoints({ points })).toEqual(points)
  })
  it('are not put up twice', () => {
    expect(samePoint('Помолимся за исцеление больных', 'Помолимся за исцеление всех больных')).toBe(true)
    expect(samePoint('Помолимся за исцеление больных', 'Поблагодарим Бога за этот год')).toBe(false)
    expect(samePoint('우리 교회를 위해 기도합시다', '우리 교회를 위해 함께 기도합시다')).toBe(true)
    expect(samePoint('为病人得医治祷告', '为所有病人得医治祷告')).toBe(true)
    expect(samePoint('为病人得医治祷告', '感谢神这一年的恩典')).toBe(false)
  })
})

describe('sermon notes', () => {
  const read = (text: string, transcript = ''): { text: string; type: string; screenable: boolean } | undefined => readNotes({ notes: [{ text, type: 'point' }] }, transcript)[0]
  it('end with the stop their script writes', () => {
    expect(asSentence('forgiveness comes first')).toBe('Forgiveness comes first.')
    expect(asSentence('神爱世人')).toBe('神爱世人。')
    expect(asSentence('神は愛です。')).toBe('神は愛です。')
    expect(asSentence('하나님은 사랑이십니다')).toBe('하나님은 사랑이십니다.')
  })
  it('lose a label in any language', () => {
    expect(read('Punto: El perdón va primero.')?.text).toBe('El perdón va primero.')
    expect(read('要点：神爱世人。')?.text).toBe('神爱世人。')
    expect(read('Применение: Прощайте друг друга.')?.text).toBe('Прощайте друг друга.')
  })
  it('are held off the wall when cut out of the transcript', () => {
    expect(read('神爱世人甚至将他的独生子赐给他们。', '他说神爱世人甚至将他的独生子赐给他们，叫一切信他的')?.screenable).toBe(false)
    expect(read('神的爱是白白的恩典。', '神的爱你知道是白白给我们的恩典')?.screenable).toBe(true)
  })
  it('may end on a verb alone where the verb is a clause', () => {
    setHeardLanguage('ko')
    expect(read('하나님은 우리를 사랑하시며, 구원하십니다.')?.screenable).toBe(true)
    setHeardLanguage('en')
    expect(read('We removed the condition of this land. Say,')?.screenable).toBe(false)
  })
})

describe('a number that may still grow', () => {
  it.each([
    ['de', 'Johannes 3 Vers zwei', 22],
    ['de', 'Vers acht', 18],
    ['nl', 'vers vijf', 15],
    ['pt', 'versículo vinte', 21],
    ['fr', 'verset vingt', 21],
    ['ru', 'стих двадцать', 21],
    ['es', 'versículo dos', null],
    ['es', 'versículo treinta y uno', null],
    ['ko', '요한복음 3장 1', 0],
    ['ko', '요한복음 3장 16절', null],
    ['zh', '约翰福音三章十', 0],
    ['ja', '3章16節', null]
  ])('%s: %s', (language, text, least) => {
    setHeardLanguage(language as string)
    expect(mayBecome(text as string)).toBe(least)
  })
  it('is left to English’s own rule in English', () => expect(mayBecome('verse four')).toBeUndefined())
})

describe('the next verse called by its number', () => {
  // Romanos 4:17-19, Reina-Valera 1909.
  const verses = [
    { verse: 17, text: 'Como está escrito: Que por padre de muchas gentes te he puesto, delante de Dios, al cual creyó; el cual da vida á los muertos, y llama las cosas que no son, como las que son.' },
    { verse: 18, text: 'El creyó en esperanza contra esperanza, para venir á ser padre de muchas gentes, conforme á lo que le había sido dicho: Así será tu simiente.' },
    { verse: 19, text: 'Y no se enflaqueció en la fe, ni consideró su cuerpo ya muerto, siendo ya de casi cien años, ni la matriz muerta de Sara.' }
  ]
  const heard = (text: string): number | null => {
    const follower = new ReadAlong(verses, { first: 17, last: 19 }, 17)
    follower.hear('p1', 'Como está escrito, que por padre de muchas gentes te he puesto', true, 1000)
    return follower.hear('p2', text, true, 3000)?.verse ?? null
  }
  it('is heard in the service’s language', () => {
    setHeardLanguage('es')
    expect(heard('Sí, dieciocho. Leamos juntos')).toBe(18)
    expect(heard('Dieciocho.')).toBe(18)
    expect(heard('dieciocho personas vinieron.')).toBeNull()
    expect(calledAs(18)?.number).toContain('dieciocho')
  })
})

it('times a subtitle by what is said, not by spaces', () => {
  const session = { id: 's', startedAt: 0, endedAt: null, title: '', detections: [], notes: [], lines: [{ id: 'a', t: 0, text: '神爱世人，甚至将他的独生子赐给他们，叫一切信他的不至灭亡，反得永生', final: true }] }
  const end = /--> 00:00:(\d\d)/.exec(toSrt(session as never))?.[1]
  expect(Number(end)).toBeGreaterThan(5)
})

it('knows a theme’s boxes named in another language', () => {
  for (const name of ['Título', 'Titre', 'Überschrift', 'Tytuł', 'Заголовок', '제목', '标题', 'タイトル', 'Tiêu đề', 'puntos-título']) expect(roleOf(name), name).toBe('title')
  for (const name of ['Subtítulo', 'Sous-titre', 'Подзаголовок', '부제', '副标题']) expect(roleOf(name), name).toBe('subtitle')
  for (const name of ['Referencia', 'Référence', 'Ссылка', '출처', '出处']) expect(roleOf(name), name).toBe('reference')
  for (const name of ['Texto', 'Letra', 'Текст', '가사', '歌词', 'Lời bài hát']) expect(roleOf(name), name).toBe('text')
})
