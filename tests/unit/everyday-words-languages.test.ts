/**
 * What is said every Sunday in each language and is no reference: the time the
 * meeting starts, a price, a date, a decimal, "and" before a book's name.
 *
 * The detector was written for English, and until 26 Dec it read the other
 * languages' own words as English ones: "a las 7:00" put up Amos 7:1, "o 8:30"
 * Mark 8:30, "ora 5:00" Esther 5:1, "alle 2:30" Daniel 2:30 and "um 2:30 Uhr"
 * 1 Chronicles 2:30.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { detectionsOf } from './detector-harness'
import { heardInEnglish, setHeardLanguage } from '../../src/main/services/bible/spoken'
import { plainStops, spaced } from '../../src/shared/words'

afterEach(() => setHeardLanguage('en'))

const heard = (line: string, language: string): string[] => {
  setHeardLanguage(language)
  const text = spaced(plainStops(heardInEnglish(line)))
  return detectionsOf((d, wait) => {
    d.onProvisionalLine(text)
    wait(1500)
    d.onFinalLine(text)
    wait(6000)
  }).map((d) => d.ref)
}

const NOTHING: Record<string, string[]> = {
  es: ['La reunión empieza a las 7:00.', 'El culto es a las 10:30 de la mañana.', 'Son las 3 y cuarto.', 'El 24 de diciembre nos reunimos.', 'Cuesta 12,50 euros.', 'Vivo en el número 39 de esta calle.', 'Somos 120 personas hoy.', 'Tenés 5 minutos.', 'En el siglo V hubo una guerra.', 'Los números 1, 3 y 5 ganaron.'],
  pt: ['A reunião começa às 7:00.', 'O culto é às 10:30 da manhã.', 'No dia 24 de dezembro nos reunimos.', 'Custa 12,50 reais.', 'Moro no número 39 desta rua.', 'Somos 120 pessoas hoje.', 'Você tem 5 minutos.', 'No século V houve uma guerra.'],
  fr: ['La réunion commence à 7:00.', 'Le culte est à 10:30 du matin.', 'Le 24 décembre nous nous réunissons.', 'Cela coûte 12,50 euros.', "J'habite au numéro 39 de cette rue.", 'Nous sommes 120 personnes aujourd’hui.', 'Vous avez 5 minutes.', 'Le 3 mars nous partons.', 'Au Ve siècle il y eut une guerre.'],
  de: ['Die Versammlung beginnt um 2:30 Uhr.', 'Der Gottesdienst ist um 10:30 Uhr.', 'Am 24. Dezember treffen wir uns.', 'Das kostet 12,50 Euro.', 'Ich wohne in der Nummer 39.', 'Wir sind heute 120 Leute.', 'Ihr habt 5 Minuten.', 'Im Jahre 9 v. Chr. war Krieg.', 'Es waren 7 Tage.', 'Der Job 3 Tage die Woche ist gut.', 'Es kostete 5 Mark 50.', 'Die Luke 3 war offen.'],
  it: ['La riunione comincia alle 2:30.', 'Il culto è alle 10:30 del mattino.', 'Il 24 dicembre ci riuniamo.', 'Costa 12,50 euro.', 'Abito al numero 39 di questa via.', 'Oggi siamo 120 persone.', 'Avete 5 minuti.', 'Andiamo verso il 21 secolo.'],
  nl: ['De samenkomst begint om 7:00.', 'De dienst is om 10:30 uur.', 'Op 24 december komen we samen.', 'Het kost 12,50 euro.', 'Ik woon op nummer 39.', 'We zijn vandaag met 120 mensen.', 'Jullie hebben 5 minuten.', 'Om 3 uur gaan we naar huis.'],
  pl: ['Spotkanie zaczyna się o 8:30.', 'Nabożeństwo jest o 10:30 rano.', 'Spotykamy się 24 grudnia.', 'To kosztuje 12,50 złotych.', 'Mieszkam pod numerem 39.', 'Jest nas dzisiaj 120 osób.', 'Macie 5 minut.', 'Ta księga ma 3 części.', 'Ten 5 dzień był dobry.'],
  ro: ['Adunarea începe la ora 5:00.', 'Serviciul este la 10:30 dimineața.', 'Pe 24 decembrie ne întâlnim.', 'Costă 12,50 lei.', 'Locuiesc la numărul 39.', 'Suntem astăzi 120 de persoane.', 'Aveți 5 minute.'],
  ru: ['Собрание начинается в 7:00.', 'Служение в 10:30 утра.', '24 декабря мы собираемся.', 'Это стоит 12,50 рублей.', 'Я живу в доме номер 39.', 'Нас сегодня 120 человек.', 'У вас 5 минут.'],
  ko: ['모임은 7:00에 시작합니다.', '예배는 오전 10시 30분입니다.', '12월 24일에 모입니다.', '오늘 120명이 모였습니다.', '5분 남았습니다.', '이 구절을 보십시오.'],
  zh: ['聚会7:00开始。', '礼拜在上午10点30分。', '12月24日我们聚会。', '今天有120个人。', '你们还有5分钟。', '今天有3节英语课。'],
  ja: ['集会は7:00に始まります。', '礼拝は午前10時30分です。', '12月24日に集まります。', '今日は120人います。', 'あと5分です。'],
  vi: ['Buổi nhóm bắt đầu lúc 7:00.', 'Lễ thờ phượng lúc 10:30 sáng.', 'Ngày 24 tháng 12 chúng ta nhóm lại.', 'Hôm nay có 120 người.', 'Anh em có 5 phút.', 'Tôi ở số nhà 39.'],
  id: ['Ibadah mulai pukul 7:00.', 'Kebaktian pada pukul 10:30 pagi.', 'Tanggal 24 Desember kita berkumpul.', 'Harganya 12,50 dolar.', 'Hari ini ada 120 orang.', 'Kalian punya 5 menit.', 'Saya tinggal di nomor 39.'],
  tl: ['Magsisimula ang pulong nang 7:00.', 'Ang pagsamba ay sa 10:30 ng umaga.', 'Sa Disyembre 24 tayo magtitipon.', 'May 120 tao ngayon.', 'May 5 minuto kayo.', 'Nakatira ako sa numero 39.'],
  sw: ['Mkutano unaanza saa 7:00.', 'Ibada ni saa 10:30 asubuhi.', 'Tarehe 24 Desemba tutakutana.', 'Leo tuko watu 120.', 'Mna dakika 5.', 'Kuna mistari sita kwenye wimbo huu.']
}

describe('the time, a price, a date', () => {
  for (const [language, lines] of Object.entries(NOTHING)) {
    it(`are no reference in ${language}`, () => {
      expect(lines.map((line) => [line, heard(line, language)])).toEqual(lines.map((line) => [line, []]))
    })
  }
})

/** A people with a book, and the year it happened; and a psalm of David, which is no Psalm 1. */
const YEARS: Record<string, string[]> = {
  en: ['The Romans in 146 BC took the city.', 'Romans 146 BC', 'It was the Romans 146 years later.', 'Isaiah 700 BC', 'A psalm of David.'],
  es: ['Los romanos en 146 a.C. tomaron la ciudad.', 'Los romanos en 146 tomaron la ciudad.', 'Un salmo de David.'],
  pt: ['Os romanos em 146 a.C. tomaram a cidade.', 'Os romanos em 146 tomaram a cidade.', 'Um salmo de Davi.'],
  fr: ['Les Romains 146 av. J.-C.', 'Les Romains dans 146 villes.', 'Un psaume de David.'],
  de: ['Die Römer 146 v. Chr. nahmen die Stadt.', 'Die Römer in 146 Städten.', 'Ein Psalm Davids.', 'Ein Psalm.'],
  it: ['I Romani nel 146 a.C. presero la città.', 'I Romani nel 146 presero la città.', 'Un salmo di Davide.'],
  nl: ['De Romeinen in 146 v.Chr. namen de stad in.', 'De Romeinen in 146 namen de stad in.', 'Een psalm van David.'],
  pl: ['Do Rzymian w 146 r. p.n.e. przyszli posłowie.', 'Jeden psalm Dawida.'],
  ro: ['Romani 146 î.Hr.', 'Un psalm al lui David.'],
  ru: ['К римлянам в 146 году до н. э. пришли послы.', 'Римлянам 146 до н. э.', 'Один псалом Давида.'],
  vi: ['Rô-ma 146 trước Công nguyên', 'Một thi thiên của Đa-vít.'],
  id: ['Roma 146 SM', 'Satu mazmur Daud.'],
  tl: ['Mga Taga-Roma 146 BC', 'Isang awit ni David.'],
  sw: ['Warumi 146 KK', 'Zaburi ya Daudi.']
}

describe('the year something happened, and a psalm by David', () => {
  for (const [language, lines] of Object.entries(YEARS)) {
    it(`are no reference in ${language}`, () => {
      expect(lines.map((line) => [line, heard(line, language)])).toEqual(lines.map((line) => [line, []]))
    })
  }
})

describe('"and" before a book', () => {
  it.each([
    ['pl', 'Mateusza 5:3 i Jana 3:16', 'John 3:16'],
    ['ro', 'Matei 5:3 și Ioan 3:16', 'John 3:16'],
    ['it', 'Leggiamo i Romani 8:28', 'Romans 8:28'],
    ['pl', 'I Jana 3:16', 'John 3:16'],
    ['pl', 'Czytamy I Jana 4:8', '1 John 4:8'],
    ['pl', 'I List Jana 4:8', '1 John 4:8'],
    ['es', 'I Juan 4:8', '1 John 4:8']
  ])('is not its number in %s: %s', (language, line, ref) => {
    expect(heard(line, language)).toContain(ref)
    expect(heard(line, language)).toHaveLength(line.includes('5:3') ? 2 : 1)
  })
})

describe('a name another language writes as English does', () => {
  it('is the book with its chapter, and not the word for chapter read as Genesis', () => {
    expect(heard('Yohanes pasal 3 ayat 16', 'id')).toEqual(['John 3:16'])
    expect(heard('Kita baca pasal 3', 'id')).toEqual([])
  })

  it('is nobody’s age', () => {
    expect(heard('Daniel tiene 5 años', 'es')).toEqual([])
    expect(heard('Daniel ist 5 Jahre alt', 'de')).toEqual([])
    expect(heard('Daniel a 5 ans', 'fr')).toEqual([])
  })
})
