/**
 * References as a preacher says them in each language, numbers in words as a
 * recogniser writes them, and what sounds like one and is not: "zwei Verse" is
 * two verses, 이 구절 "this passage" and not verse 9, 下一节 the next verse and
 * not verse 1.
 */
import { describe, expect, it } from 'vitest'
import { formatRef, parseReferences } from '../../src/main/services/bible/parser'
import { referencesInEnglish } from '../../src/main/services/bible/spoken'
import { normaliseForDetection } from '../../src/main/services/transcription/detect'

const heard = (text: string, language: string): string => parseReferences(normaliseForDetection(referencesInEnglish(text, language))).map(formatRef).join(', ')

const SAID: Record<string, Array<[string, string]>> = {
  es: [
    ['Abran sus Biblias en Romanos capítulo ocho versículo veintiocho', 'Romans 8:28'],
    ['Romanos ocho veintiocho', 'Romans 8:28'],
    ['el Salmo veintitrés', 'Psalms 23'],
    ['en Isaías cincuenta y tres, versículo cinco', 'Isaiah 53:5'],
    ['Primera de Corintios trece, del cuatro al siete', '1 Corinthians 13:4-7']
  ],
  pt: [
    ['Abram suas Bíblias em Romanos capítulo oito versículo vinte e oito', 'Romans 8:28'],
    ['o Salmo vinte e três', 'Psalms 23'],
    ['Isaías capítulo cinquenta e três versículo cinco', 'Isaiah 53:5']
  ],
  fr: [
    ['Ouvrons nos Bibles dans Romains chapitre huit verset vingt-huit', 'Romans 8:28'],
    ['le Psaume vingt-trois', 'Psalms 23'],
    ['dans Ésaïe chapitre cinquante-trois verset cinq', 'Isaiah 53:5']
  ],
  de: [
    ['Wir lesen im dritten Kapitel des Johannesevangeliums, Vers sechzehn', 'John 3:16'],
    ['im Römerbrief Kapitel acht Vers achtundzwanzig', 'Romans 8:28'],
    ['Psalm dreiundzwanzig', 'Psalms 23'],
    ['Jesaja dreiundfünfzig Vers fünf', 'Isaiah 53:5'],
    ['im zweiten Korintherbrief, im fünften Kapitel, Vers siebzehn', '2 Corinthians 5:17']
  ],
  it: [
    ['Aprite le vostre Bibbie in Romani capitolo otto versetto ventotto', 'Romans 8:28'],
    ['il Salmo ventitré', 'Psalms 23'],
    ['Isaia capitolo cinquantatré versetto cinque', 'Isaiah 53:5']
  ],
  nl: [
    ['Romeinen hoofdstuk acht vers achtentwintig', 'Romans 8:28'],
    ['Psalm drieëntwintig', 'Psalms 23'],
    ['Jesaja drieënvijftig vers vijf', 'Isaiah 53:5']
  ],
  pl: [
    ['w Ewangelii Jana, w trzecim rozdziale, w szesnastym wersecie', 'John 3:16'],
    ['List do Rzymian, rozdział ósmy, werset dwudziesty ósmy', 'Romans 8:28'],
    ['Psalm dwudziesty trzeci', 'Psalms 23'],
    ['w Księdze Izajasza, rozdział pięćdziesiąty trzeci, werset piąty', 'Isaiah 53:5'],
    ['w Pierwszym Liście do Koryntian, rozdział trzynasty', '1 Corinthians 13'],
    ['Jana 3 rozdział 16 werset', 'John 3:16']
  ],
  ro: [
    ['Evanghelia după Ioan, capitolul trei, versetul șaisprezece', 'John 3:16'],
    ['Romani opt cu douăzeci și opt', 'Romans 8:28'],
    ['Psalmul douăzeci și trei', 'Psalms 23'],
    ['Isaia capitolul cincizeci și trei versetul cinci', 'Isaiah 53:5']
  ],
  ru: [
    ['Откроем Евангелие от Иоанна, третью главу, шестнадцатый стих', 'John 3:16'],
    ['Послание к Римлянам, восьмая глава, двадцать восьмой стих', 'Romans 8:28'],
    ['в книге пророка Исаии, пятьдесят третья глава, пятый стих', 'Isaiah 53:5'],
    ['Первое послание к Коринфянам, тринадцатая глава, с четвертого по седьмой стих', '1 Corinthians 13:4-7'],
    ['Псалом двадцать второй', 'Psalms 22']
  ],
  ko: [
    ['로마서 8장 28절 말씀을 보겠습니다', 'Romans 8:28'],
    ['이사야 53장 5절', 'Isaiah 53:5'],
    ['요한복음 삼장 십육절', 'John 3:16'],
    ['요한복음 3장 16절부터 18절까지', 'John 3:16-18']
  ],
  zh: [
    ['请翻到罗马书八章二十八节', 'Romans 8:28'],
    ['以赛亚书五十三章五节', 'Isaiah 53:5'],
    ['诗篇二十三篇', 'Psalms 23'],
    ['约翰福音第一章第一节', 'John 1:1'],
    ['约翰福音一章一节', 'John 1:1']
  ],
  ja: [
    ['ローマ人への手紙8章28節', 'Romans 8:28'],
    ['イザヤ書53章5節', 'Isaiah 53:5'],
    ['詩篇23篇', 'Psalms 23'],
    ['ヨハネの福音書第1章1節', 'John 1:1']
  ],
  vi: [
    ['Chúng ta mở sách Giăng đoạn ba câu mười sáu', 'John 3:16'],
    ['Rô-ma đoạn tám câu hai mươi tám', 'Romans 8:28'],
    ['Thi Thiên hai mươi ba', 'Psalms 23'],
    ['Ê-sai chương năm mươi ba câu năm', 'Isaiah 53:5'],
    ['Giang 3:16', 'John 3:16']
  ],
  id: [
    ['Roma pasal delapan ayat dua puluh delapan', 'Romans 8:28'],
    ['Mazmur dua puluh tiga', 'Psalms 23'],
    ['Yesaya pasal lima puluh tiga ayat lima', 'Isaiah 53:5']
  ],
  tl: [
    ['Buksan natin ang Juan kabanata tatlo talata labing-anim', 'John 3:16'],
    ['Roma kapitulo otso, bersikulo bente otso', 'Romans 8:28'],
    ["Awit dalawampu't tatlo", 'Psalms 23'],
    ['Isaias kabanata limampu at tatlo talata lima', 'Isaiah 53:5']
  ],
  sw: [
    ['Tufungue Yohana sura ya tatu mstari wa kumi na sita', 'John 3:16'],
    ['Warumi sura ya nane mstari wa ishirini na nane', 'Romans 8:28'],
    ['Zaburi ya ishirini na tatu', 'Psalms 23'],
    ['Isaya sura ya hamsini na tatu mstari wa tano', 'Isaiah 53:5']
  ]
}

/** Sentences with the words for verse, chapter and numbers that name no reference. */
const NOT: Record<string, string[]> = {
  es: ['un versículo que me gusta', 'leí el versículo dos veces', 'tres capítulos', 'este versículo', 'un capítulo de mi vida'],
  pt: ['um versículo que eu amo', 'li o versículo três vezes', 'dois capítulos', 'este versículo'],
  fr: ['un verset que j’aime', 'relisez le verset deux fois', 'trois chapitres', 'ce verset'],
  de: ['das ist ein Vers, der mich bewegt', 'wir lesen zwei Verse', 'drei Kapitel am Tag', 'dieser Vers', 'der erste Vers'],
  it: ['un versetto che amo', 'leggi il versetto due volte', 'tre capitoli', 'questo versetto'],
  nl: ['een vers dat ik mooi vind', 'twee verzen', 'lees het vers drie keer', 'dit vers'],
  pl: ['jeden werset', 'dwa wersety', 'w trzech rozdziałach', 'ten werset', 'przeczytaj werset dwa razy', 'w 3 dni'],
  ro: ['un verset care îmi place', 'două versete', 'citește versetul de două ori', 'acest verset'],
  ru: ['один стих', 'два стиха', 'три главы', 'этот стих', 'прочитайте стих два раза', '3 главы в день', '10 стихов'],
  ko: ['이 구절은 아주 유명한 구절입니다', '성경 구절을 보면', '이 절에서', '이 장에서', '사장님이 오셨습니다', '일절 하지 않습니다', '한 절', '두 장', '이 말씀'],
  zh: ['这一节经文', '有一节经文说', '每一节', '三节经文', '一章一章地读', '一篇文章', '十节课'],
  ja: ['この一節', '聖書の一節', '一章ずつ', 'もう一度'],
  vi: ['một câu hỏi', 'hai câu', 'mục sư giảng ba điểm', 'giảng 3 điểm', 'chúng ta cầu nguyện', 'đọc câu này hai lần'],
  id: ['satu ayat', 'dua ayat', 'baca ayat ini tiga kali', 'ayat ini'],
  tl: ['isang talata', 'dalawang talata', 'ang talatang ito', 'basahin ang talata ng dalawang beses'],
  sw: ['mstari mmoja', 'mistari miwili', 'mstari huu', 'mara mbili']
}

describe('a reference, said', () => {
  for (const [language, lines] of Object.entries(SAID)) {
    it(`is read in ${language}`, () => {
      expect(lines.map(([text]) => [text, heard(text, language)])).toEqual(lines)
    })
  }
})

/** From one verse to another; the last of each is "and" in the languages that say it with a word. */
const RANGES: Record<string, string[]> = {
  es: ['Juan capítulo tres, versículos dieciséis al dieciocho', 'Juan 3, del 16 al 18', 'Juan 3, desde el versículo 16 hasta el 18', 'Juan tres, versículos dieciséis y diecisiete'],
  pt: ['João capítulo três, versículos dezesseis a dezoito', 'João 3, do versículo 16 ao 18', 'João 3, versículos 16 até 18', 'João três, versículos dezesseis e dezessete'],
  fr: ['Jean chapitre trois, versets seize à dix-huit', 'Jean 3, du verset 16 au verset 18', 'Jean 3, versets 16 jusqu’à 18', 'Jean trois, versets seize et dix-sept'],
  de: ['Johannes Kapitel drei, Verse sechzehn bis achtzehn', 'Johannes 3, von Vers 16 bis 18', 'Johannes 3, die Verse 16 bis 18', 'Johannes drei, Verse sechzehn und siebzehn'],
  it: ['Giovanni capitolo tre, versetti sedici a diciotto', 'Giovanni 3, dal versetto 16 al 18', 'Giovanni 3, versetti dal 16 al 18', 'Giovanni tre, versetti sedici e diciassette'],
  nl: ['Johannes hoofdstuk drie, vers zestien tot en met achttien', 'Johannes 3, vers 16 tot 18', 'Johannes 3, van vers 16 tot en met 18', 'Johannes drie, vers zestien en zeventien'],
  pl: ['Ewangelia Jana, rozdział trzeci, wersety od szesnastego do osiemnastego', 'Jana 3, wersety 16 do 18', 'Jana 3, od wersetu 16 do 18', 'Jana trzy, werset szesnasty i siedemnasty'],
  ro: ['Ioan capitolul trei, versetele șaisprezece până la optsprezece', 'Ioan 3, de la versetul 16 la 18', 'Ioan 3, versetele 16 la 18', 'Ioan trei, versetele șaisprezece și șaptesprezece'],
  ru: ['Иоанна, третья глава, стихи с шестнадцатого по восемнадцатый', 'Иоанна 3 глава, с 16 по 18 стих', 'Иоанна 3, стихи 16-18', 'Иоанна третья глава, стихи шестнадцатый и семнадцатый'],
  ko: ['요한복음 3장 16절에서 18절', '요한복음 3장 16절부터 18절', '요한복음 3장 16절에서 18절까지', '요한복음 삼장 십육절부터 십팔절까지'],
  zh: ['约翰福音三章十六到十八节', '约翰福音三章十六节至十八节', '约翰福音第三章第十六节到第十八节', '约翰福音3章16到18节'],
  ja: ['ヨハネの福音書3章16節から18節まで', 'ヨハネの福音書3章16節から18節', 'ヨハネの福音書第三章十六節から十八節まで', 'ヨハネ3章16節～18節'],
  vi: ['Giăng đoạn ba, câu mười sáu đến mười tám', 'Giăng 3, từ câu 16 đến câu 18', 'Giăng chương 3 câu 16 đến 18', 'Giăng đoạn ba câu mười sáu tới câu mười tám'],
  id: ['Yohanes pasal tiga ayat enam belas sampai delapan belas', 'Yohanes 3 ayat 16 hingga 18', 'Yohanes 3, dari ayat 16 sampai 18', 'Yohanes pasal tiga ayat enam belas dan tujuh belas'],
  tl: ['Juan kabanata tatlo, talata labing-anim hanggang labing-walo', 'Juan 3, mula talata 16 hanggang 18', 'Juan 3 talata 16 hanggang 18', 'Juan kabanata tatlo mga talata labing-anim at labimpito'],
  sw: ['Yohana sura ya tatu mstari wa kumi na sita hadi kumi na nane', 'Yohana 3, kuanzia mstari wa 16 hadi 18', 'Yohana 3 mstari wa 16 mpaka 18', 'Yohana sura ya tatu mistari ya kumi na sita na kumi na saba']
}

/** From a verse to the end of its chapter. */
const TO_THE_END: Record<string, string[]> = {
  es: ['Juan 3 versículo 16 hasta el final', 'Juan 3 desde el versículo 16 hasta el final del capítulo'],
  pt: ['João 3 versículo 16 até o fim', 'João 3 do versículo 16 até o final do capítulo'],
  fr: ['Jean 3 verset 16 jusqu’à la fin', 'Jean 3 à partir du verset 16 jusqu’à la fin du chapitre'],
  de: ['Johannes 3 Vers 16 bis zum Ende', 'Johannes 3 ab Vers 16 bis zum Ende des Kapitels'],
  it: ['Giovanni 3 versetto 16 fino alla fine', 'Giovanni 3 dal versetto 16 fino alla fine del capitolo'],
  nl: ['Johannes 3 vers 16 tot het einde', 'Johannes 3 vanaf vers 16 tot het einde van het hoofdstuk'],
  pl: ['Jana 3 werset 16 do końca', 'Jana 3 od wersetu 16 do końca rozdziału'],
  ro: ['Ioan 3 versetul 16 până la sfârșit', 'Ioan 3 de la versetul 16 până la sfârșitul capitolului'],
  ru: ['Иоанна 3 глава 16 стих до конца', 'Иоанна 3 глава с 16 стиха до конца главы'],
  ko: ['요한복음 3장 16절부터 끝까지'],
  zh: ['约翰福音三章十六节到最后', '约翰福音三章十六节到结尾'],
  ja: ['ヨハネの福音書3章16節から最後まで', 'ヨハネの福音書3章16節から終わりまで'],
  vi: ['Giăng 3 câu 16 đến hết', 'Giăng 3 từ câu 16 đến cuối chương'],
  id: ['Yohanes 3 ayat 16 sampai selesai', 'Yohanes 3 ayat 16 sampai akhir pasal'],
  tl: ['Juan 3 talata 16 hanggang dulo', 'Juan 3 mula talata 16 hanggang katapusan'],
  sw: ['Yohana 3 mstari wa 16 hadi mwisho', 'Yohana 3 kuanzia mstari wa 16 hadi mwisho wa sura']
}

describe('several verses, said', () => {
  for (const [language, lines] of Object.entries(RANGES)) {
    it(`are read in ${language}`, () => {
      const and = !['ko', 'zh', 'ja', 'vi'].includes(language)
      expect(lines.map((text) => [text, heard(text, language)])).toEqual(lines.map((text, i) => [text, and && i === 3 ? 'John 3:16-17' : 'John 3:16-18']))
      expect(TO_THE_END[language]!.map((text) => [text, heard(text, language)])).toEqual(TO_THE_END[language]!.map((text) => [text, 'John 3:16-36']))
    })
  }
})

describe('verses counted, or pointed at', () => {
  for (const [language, lines] of Object.entries(NOT)) {
    it(`are not references in ${language}`, () => {
      const turned = lines.filter((text) => /\b(?:verse|chapter) \d/.test(referencesInEnglish(text, language)) || heard(text, language))
      expect(turned.map((text) => [text, referencesInEnglish(text, language)])).toEqual([])
    })
  }
})

describe('the next one', () => {
  it.each([
    ['es', 'siguiente versículo', 'siguiente capítulo', 'siguiente diapositiva', 'versículo anterior'],
    ['pt', 'próximo versículo', 'próximo capítulo', 'próximo slide', 'versículo anterior'],
    ['fr', 'verset suivant', 'chapitre suivant', 'diapositive suivante', 'verset précédent'],
    ['de', 'nächster Vers', 'nächstes Kapitel', 'nächste Folie', 'vorheriger Vers'],
    ['it', 'prossimo versetto', 'prossimo capitolo', 'prossima diapositiva', 'versetto precedente'],
    ['nl', 'volgende vers', 'volgende hoofdstuk', 'volgende dia', 'vorige vers'],
    ['pl', 'następny werset', 'następny rozdział', 'następny slajd', 'poprzedni werset'],
    ['ro', 'versetul următor', 'capitolul următor', 'diapozitivul următor', 'versetul anterior'],
    ['ru', 'следующий стих', 'следующая глава', 'следующий слайд', 'предыдущий стих'],
    ['ko', '다음 절', '다음 장', '다음 슬라이드', '이전 절'],
    ['zh', '下一节', '下一章', '下一张幻灯片', '上一节'],
    ['zh', '下一節', '下一章', '下一張投影片', '上一節'],
    ['ja', '次の節', '次の章', '次のスライド', '前の節'],
    ['vi', 'câu tiếp theo', 'chương tiếp theo', 'slide tiếp theo', 'câu trước'],
    ['id', 'ayat berikutnya', 'pasal berikutnya', 'slide berikutnya', 'ayat sebelumnya'],
    ['tl', 'susunod na talata', 'susunod na kabanata', 'susunod na slide', 'nakaraang talata'],
    ['sw', 'mstari unaofuata', 'sura inayofuata', 'slaidi inayofuata', 'mstari uliopita']
  ])('is asked for in %s', (language, verse, chapter, slide, back) => {
    expect([verse, chapter, slide, back].map((text) => referencesInEnglish(text, language))).toEqual(['next verse', 'next chapter', 'next slide', 'previous verse'])
  })
})

describe('letters with their accents written apart, as a PDF and a Mac file have them', () => {
  it.each([
    ['es', 'Juan capítulo 3 versículo 16'],
    ['fr', 'Jean chapitre 3 verset 16'],
    ['pt', 'João capítulo 3 versículo 16'],
    ['ko', '요한복음 3장 16절'],
    ['ja', 'ヨハネの福音書3章16節'],
    ['vi', 'Giăng đoạn 3 câu 16'],
    ['ru', 'Евангелие от Иоанна 3 глава 16 стих']
  ])('are read in %s', (language, text) => {
    expect(heard(text.normalize('NFD'), language)).toBe('John 3:16')
  })
})
