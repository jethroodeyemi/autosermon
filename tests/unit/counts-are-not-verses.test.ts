/**
 * A number that counts something is no chapter and no verse: "in Acts 2, 3,000
 * people were saved" is Acts 2 and never Acts 2:3, in any language.
 *
 * Preachers tell a story by its chapter and go straight on to how many there
 * were, and until 26 Dec the count went up as the verse. A chapter named alone
 * is held for the operator (Detection.chapterOpening), so what is asked here is
 * what reaches the screens: nothing, or the one verse really said.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { detectionsOf } from './detector-harness'
import { parseReferences } from '../../src/main/services/bible/parser'
import { formatRef, normaliseForDetection } from '../../src/main/services/transcription/detect'
import { heardInEnglish, setHeardLanguage } from '../../src/main/services/bible/spoken'
import { plainStops, spaced } from '../../src/shared/words'

afterEach(() => setHeardLanguage('en'))

/** What `line` puts up, and the chapter it leaves with the operator. */
const heard = (line: string, language = 'en'): { up: string[]; held: string[] } => {
  setHeardLanguage(language)
  const text = spaced(plainStops(heardInEnglish(line)))
  const found = detectionsOf((d, wait) => {
    d.onProvisionalLine(text)
    wait(1500)
    d.onFinalLine(text)
    wait(6000)
  })
  return { up: found.filter((d) => !d.chapterOpening).map((d) => d.ref), held: found.filter((d) => d.chapterOpening).map((d) => d.ref) }
}

describe('how many there were, after the chapter', () => {
  it.each([
    ['In Acts 2, 3,000 people were saved in one day.', 'Acts 2:1'],
    ['In Acts chapter 2, 3,000 souls were added to the church.', 'Acts 2:1'],
    ['In Acts chapter two three thousand souls were added.', 'Acts 2:1'],
    ['In Acts 4, 5,000 men believed.', 'Acts 4:1'],
    ['In John 6 5,000 people were fed.', 'John 6:1'],
    ['In Judges chapter 7 three hundred men went with Gideon.', 'Judges 7:1'],
    ['In Luke 17, ten lepers were healed.', 'Luke 17:1'],
    ['In Luke 17, 10 lepers were healed.', 'Luke 17:1'],
    ['In Mark chapter 2, 4 men carried him.', 'Mark 2:1'],
    ['In Exodus 7, 10 plagues came upon Egypt.', 'Exodus 7:1'],
    ['In Numbers chapter 13, twelve spies were sent.', 'Numbers 13:1'],
    ['In John 2, six water jars stood there.', 'John 2:1'],
    ['In Matthew 25, 5 were wise and five were foolish.', 'Matthew 25:1'],
    ['In Luke 15, one sheep was lost.', 'Luke 15:1'],
    ['In John 5, 38 years the man had been lying there.', 'John 5:1'],
    ['In Romans 12, 3 things I want you to see.', 'Romans 12:1']
  ])('is no verse: %s', (line, chapter) => {
    expect(heard(line)).toEqual({ up: [], held: [chapter] })
  })

  it.each([
    ['Luke 17:10 says so', 'Luke 17:10'],
    ['Luke 17 verse 10 people love', 'Luke 17:10'],
    ['John 3 16 for God so loved the world', 'John 3:16'],
    ['Colossians 3, 18 wives submit yourselves', 'Colossians 3:18'],
    ['Ephesians 6, 1 children obey your parents', 'Ephesians 6:1'],
    ["Luke 21, 26 Men's hearts failing them for fear", 'Luke 21:26'],
    ['Acts 2, 29 men and brethren let me freely speak', 'Acts 2:29'],
    ['John 3 16 more than any other verse', 'John 3:16'],
    ['Psalm one hundred and nineteen, one hundred and five', 'Psalms 119:105'],
    ['Psalm 119, 97,105', 'Psalms 119:97, Psalms 119:105'],
    ['Psalm twenty three people love', 'Psalms 23']
  ])('is still the verse: %s', (line, refs) => {
    expect(parseReferences(normaliseForDetection(line)).map((r) => formatRef(r).replace(/:1-\d+$/, '')).join(', ')).toBe(refs)
  })
})

describe('ordinary numbers after a word that is a book too', () => {
  it.each([
    'On March 23 we have a meeting.',
    'We start at about 2:30.',
    'The ticket costs 25 euros.',
    'Would 8:30 be convenient for you?',
    'I turn 45 this year.',
    'He runs 10 kilometers every morning.',
    'Only 10 percent came back.',
    'Prayer is a job 24/7.',
    'My job 9 to 5 keeps me busy.',
    'Look at the numbers 1, 2 and 4 on the sheet.',
    'I saw John 5 minutes ago.',
    'Daniel is 5 years old.',
    'In Acts three thousand people were saved.'
  ])('is nothing: %s', (line) => {
    expect(heard(line)).toEqual({ up: [], held: [] })
  })
})

describe('what is said right after a verse', () => {
  it.each([
    'Look at John 3:16 and three things I want to show you.',
    'Look at John 3:16 and two of them walked away.',
    'Look at John 3:16 and four great reasons to believe.'
  ])('is no second verse: %s', (line) => {
    expect(heard(line).up).toEqual(['John 3:16'])
  })

  it('is one where the verse is named', () => {
    expect(parseReferences('John 3:16 and 17 says').map(formatRef).join(', ')).toBe('John 3:16-17')
    expect(parseReferences('John 3:16 and 18 of the same chapter').map(formatRef).join(', ')).toBe('John 3:16, John 3:18')
  })
})

/** For each language: counts after a chapter, with the chapter; then a verse and a count joined by "and". */
const COUNTS: Record<string, { after: Array<[string, string]>; and: string[] }> = {
  es: {
    after: [['En Hechos 2, 3.000 personas fueron salvas', 'Acts 2:1'], ['En Lucas 17, 10 leprosos fueron sanados', 'Luke 17:1'], ['En Mateo 25, diez vírgenes tomaron sus lámparas', 'Matthew 25:1'], ['En Juan 5, 38 años llevaba enfermo', 'John 5:1']],
    and: ['Juan 3:16 y tres cosas quiero decirles', 'Juan 3:16 y dos de ellos iban en el camino']
  },
  pt: {
    after: [['Em Atos 2, 3.000 pessoas foram salvas', 'Acts 2:1'], ['Em Lucas 17, 10 leprosos foram curados', 'Luke 17:1'], ['Em João 2, 6 talhas de água', 'John 2:1'], ['Em João 5, 38 anos estava enfermo', 'John 5:1']],
    and: ['João 3:16 e três coisas quero dizer', 'João 3:16 e dois deles iam pelo caminho']
  },
  fr: {
    after: [['Dans Actes 2, 3 000 personnes furent sauvées', 'Acts 2:1'], ['Dans Luc 17, 10 lépreux furent guéris', 'Luke 17:1'], ['Dans Jean 2, 6 jarres étaient là', 'John 2:1'], ['Dans Jean 5, 38 ans il était malade', 'John 5:1']],
    and: ['Jean 3:16 et trois choses que je veux dire', 'Jean 3:16 et deux d’entre eux étaient en chemin']
  },
  de: {
    after: [['In Apostelgeschichte 2, 3.000 Menschen wurden gerettet', 'Acts 2:1'], ['In Lukas 17, 10 Aussätzige wurden geheilt', 'Luke 17:1'], ['In Johannes 2, 6 Wasserkrüge standen dort', 'John 2:1'], ['In Johannes 5, 38 Jahre lag er krank', 'John 5:1']],
    and: ['Johannes 3,16 und drei Dinge möchte ich sagen', 'Johannes 3,16 und zwei von ihnen waren unterwegs']
  },
  it: {
    after: [['In Atti 2, 3.000 persone furono salvate', 'Acts 2:1'], ['In Luca 17, 10 lebbrosi furono guariti', 'Luke 17:1'], ['In Giovanni 2, 6 giare di acqua', 'John 2:1'], ['In Giovanni 5, 38 anni era malato', 'John 5:1']],
    and: ['Giovanni 3:16 e tre cose voglio dire', 'Giovanni 3:16 e due di loro erano in cammino']
  },
  nl: {
    after: [['In Handelingen 2, 3.000 mensen werden gered', 'Acts 2:1'], ['In Lucas 17, 10 melaatsen werden genezen', 'Luke 17:1'], ['In Johannes 2, 6 watervaten stonden daar', 'John 2:1'], ['In Johannes 5, 38 jaar was hij ziek', 'John 5:1']],
    and: ['Johannes 3:16 en drie dingen wil ik zeggen', 'Johannes 3:16 en twee van hen waren onderweg']
  },
  pl: {
    after: [['W Dziejach Apostolskich 2, 3 000 ludzi zostało zbawionych', 'Acts 2:1'], ['W Łukasza 17, 10 trędowatych zostało uzdrowionych', 'Luke 17:1'], ['W Jana 2, 6 stągwi stało', 'John 2:1'], ['W Jana 5, 38 lat chorował', 'John 5:1']],
    and: ['Jana 3:16 i trzy rzeczy chcę powiedzieć', 'Jana 3:16 i dwóch z nich szło drogą']
  },
  ro: {
    after: [['În Fapte 2, 3.000 de oameni au fost mântuiți', 'Acts 2:1'], ['În Luca 17, 10 leproși au fost vindecați', 'Luke 17:1'], ['În Ioan 2, 6 vase de piatră', 'John 2:1'], ['În Ioan 5, 38 de ani era bolnav', 'John 5:1']],
    and: ['Ioan 3:16 și trei lucruri vreau să spun', 'Ioan 3:16 și doi dintre ei erau pe drum']
  },
  ru: {
    after: [['В Деяниях 2, 3 000 человек спаслись', 'Acts 2:1'], ['В Луки 17, 10 прокажённых исцелились', 'Luke 17:1'], ['В Иоанна 2, 6 водоносов стояло', 'John 2:1'], ['В Иоанна 5, 38 лет он был болен', 'John 5:1']],
    and: ['Иоанна 3:16 и три вещи я хочу сказать', 'Иоанна 3:16 и двое из них шли по дороге']
  },
  ko: {
    after: [['사도행전 2장에서 3000명이 구원받았습니다', 'Acts 2:1'], ['누가복음 17장에 10명의 나병환자가 나옵니다', 'Luke 17:1'], ['요한복음 2장 6개의 돌항아리', 'John 2:1'], ['요한복음 5장 38년 된 병자', 'John 5:1']],
    and: ['요한복음 3장 16절 그리고 세 가지를 말씀드리겠습니다']
  },
  zh: {
    after: [['使徒行传2章3000人得救', 'Acts 2:1'], ['路加福音17章10个麻风病人得医治', 'Luke 17:1'], ['约翰福音2章6口石缸', 'John 2:1'], ['约翰福音5章38年的病人', 'John 5:1']],
    and: ['约翰福音三章十六节和三件事我想说']
  },
  ja: {
    after: [['使徒行伝2章で3000人が救われました', 'Acts 2:1'], ['ルカ17章で10人のらい病人が癒されました', 'Luke 17:1'], ['ヨハネ2章に6つの水がめ', 'John 2:1'], ['ヨハネ5章38年の病人', 'John 5:1']],
    and: ['ヨハネ3章16節と三つのことを話したい']
  },
  vi: {
    after: [['Trong Công vụ 2, 3.000 người được cứu', 'Acts 2:1'], ['Trong Lu-ca 17, 10 người phung được chữa lành', 'Luke 17:1'], ['Trong Giăng 2, 6 ché đá', 'John 2:1'], ['Trong Giăng 5, 38 năm bị bệnh', 'John 5:1']],
    and: ['Giăng 3:16 và ba điều tôi muốn nói', 'Giăng 3:16 và hai người trong họ']
  },
  id: {
    after: [['Dalam Kisah Para Rasul 2, 3.000 orang diselamatkan', 'Acts 2:1'], ['Dalam Lukas 17, 10 orang kusta disembuhkan', 'Luke 17:1'], ['Dalam Yohanes 2, 6 tempayan', 'John 2:1'], ['Dalam Yohanes 5, 38 tahun dia sakit', 'John 5:1']],
    and: ['Yohanes 3:16 dan tiga hal ingin saya katakan', 'Yohanes 3:16 dan dua dari mereka']
  },
  tl: {
    after: [['Sa Mga Gawa 2, 3,000 tao ang naligtas', 'Acts 2:1'], ['Sa Lucas 17, 10 ketongin ang gumaling', 'Luke 17:1'], ['Sa Juan 2, 6 na tapayan', 'John 2:1'], ['Sa Juan 5, 38 taon siyang may sakit', 'John 5:1']],
    and: ['Juan 3:16 at tatlong bagay ang gusto kong sabihin', 'Juan 3:16 at dalawa sa kanila']
  },
  sw: {
    after: [['Katika Matendo 2, watu 3,000 waliokolewa', 'Acts 2:1'], ['Katika Luka 17, wakoma 10 waliponywa', 'Luke 17:1'], ['Katika Yohana 5, miaka 38 alikuwa mgonjwa', 'John 5:1']],
    and: ['Yohana 3:16 na mambo matatu nataka kusema', 'Yohana 3:16 na wawili wao']
  }
}

describe('in every language', () => {
  for (const [language, { after, and }] of Object.entries(COUNTS)) {
    it(`a count is no verse in ${language}`, () => {
      expect(after.map(([line]) => [line, heard(line, language)])).toEqual(after.map(([line, chapter]) => [line, { up: [], held: [chapter] }]))
      expect(and.map((line) => [line, heard(line, language).up])).toEqual(and.map((line) => [line, ['John 3:16']]))
    })
  }
})
