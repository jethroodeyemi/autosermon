/**
 * References as preachers in other languages really said them, and as the
 * recogniser wrote them.
 *
 * Twelve minutes of a sermon in each language were played through the engine
 * (26 Dec) and every reference in them read by hand. These are the ways of
 * giving one that the app missed, or took for another: a numbered book with a
 * plain number ("deux Corinthiens"), a name heard without its plural, a number
 * run into one word, a tone heard wrong, a psalm spoken of as "the psalm".
 */
import { afterAll, describe, expect, it } from 'vitest'
import { detectionsOf } from './detector-harness'
import { heardInEnglish, setHeardLanguage } from '../../src/main/services/bible/spoken'
import { plainStops, spaced } from '../../src/shared/words'

afterAll(() => setHeardLanguage('en'))

/** What a few sentences raise, each settled four seconds after the one before; a chapter alone marked as held. */
const raised = (language: string, ...said: string[]): string[] => {
  setHeardLanguage(language)
  const read = said.map((text) => spaced(plainStops(heardInEnglish(text))))
  return [
    ...new Set(
      detectionsOf((d, wait) => {
        for (const text of read) {
          d.onProvisionalLine(text)
          wait(900)
          d.onFinalLine(text)
          wait(3100)
        }
      }).map((d) => (d.chapterOpening ? `${d.ref.replace(/:1$/, '')} held` : d.ref))
    )
  ]
}

const SAID: Array<[string, string, string[]]> = [
  // A numbered book with its number said plainly, before a chapter.
  ['fr', 'On va lire deux Corinthiens, chapitre quatre verset sept', ['2 Corinthians 4:7']],
  ['fr', 'dans un Jean chapitre quatre, verset huit', ['1 John 4:8']],
  ['it', 'leggiamo due Re capitolo cinque, versetto uno', ['2 Kings 5:1']],
  ['es', 'vamos a dos Corintios capítulo cinco versículo diecisiete', ['2 Corinthians 5:17']],
  ['de', 'wir lesen zwei Korinther Kapitel fünf Vers siebzehn', ['2 Corinthians 5:17']],
  // And the same words when they are only a number.
  ['fr', 'il y avait un Jean dans notre église', []],
  ['es', 'dos reyes se levantaron contra él', []],
  // Without the plural, which French never sounds.
  ['fr', 'Romain chapitre neuf', ['Romans 9 held']],
  ['fr', 'acte chapitre trois verset douze', ['Acts 3:12']],
  ['es', 'Romano capítulo ocho versículo uno', ['Romans 8:1']],
  ['pt', 'Romano capítulo oito versículo um', ['Romans 8:1']],
  // The chapter in words with no word for it, after a book that is nobody's name.
  ['fr', 'Actes trois nous dit', ['Acts 3 held']],
  ['it', 'Romani otto dice', ['Romans 8 held']],
  ['ru', 'Римлянам восемь говорит', ['Romans 8 held']],
  ['es', 'Juan tres amigos', []],
  ['de', 'Johannes drei Freunde', []],
  // Numbers run into one word, or shortened.
  ['nl', 'als je Psalm honderdnegendertig goed leest', ['Psalms 139 held']],
  ['vi', 'gia cơ đoạn một câu hai mốt', ['James 1:21']],
  ['vi', 'chấm ngôn đoạn mười tám câu thứ hai mươi mốt', ['Proverbs 18:21']],
  ['vi', 'chúng ta chấm câu cho đúng', []],
  // Ranges said as "from the fourth to the seventh".
  ['ru', 'Первое послание к Коринфянам, тринадцатая глава, с четвертого по седьмой стих', ['1 Corinthians 13:4-7']],
  ['pl', 'Ewangelia Jana, rozdział trzeci, wersety od szesnastego do osiemnastego', ['John 3:16-18']],
  ['ru', 'Иоанна третья глава, второй по счету', ['John 3 held']],
  // Written as another word that sounds the same.
  ['zh', '马太福音第五章第三道第六节', ['Matthew 5:3-6']],
  ['zh', '约翰福音三章，道成了肉身', ['John 3 held']],
  ['ko', '열한기하 일장 팔절에 보면', ['2 Kings 1:8']],
  ['ko', '열한 사람이 모였습니다', []]
]

describe('a reference as it was preached', () => {
  it.each(SAID)('%s: %s', (language, text, wanted) => {
    expect(raised(language, text)).toEqual(wanted)
  })

  it('takes a verse of "the psalm" for the one being read', () => {
    expect(raised('nl', 'Als je Psalm 139 goed leest, dan staat David er dubbel in.', 'In de eerste helft van de psalm kom je dat tegen. Bijvoorbeeld in vers 6.')).toEqual(['Psalms 139 held', 'Psalms 139:6'])
    expect(raised('de', 'Wir lesen heute Psalm 139.', 'In der ersten Hälfte dieses Psalms, ja, der Psalm sagt es in Vers 6.')).toContain('Psalms 139:6')
    expect(raised('en', 'Turn with me to Psalm 139.', 'You see it in the first half of the psalm, for example in verse 6.')).toEqual(['Psalms 139 held', 'Psalms 139:6'])
    // Not for one whose number was not heard, nor while another book is.
    expect(raised('en', 'Turn with me to Psalm 139.', 'And Psalm, verse 4.')).toEqual(['Psalms 139 held'])
    expect(raised('en', 'Turn with me to Romans chapter 8.', 'As the psalm says in verse 6.')).toEqual(['Romans 8 held'])
  })
})
