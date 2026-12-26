/**
 * A reference said from the small end, "the third chapter of John", "verse 7
 * of Psalm 78", and the gospels by their full names, "the Gospel according to
 * John", as each language says them (26 Dec: "o evangelho segundo João,
 * capítulo 3, versículo 16" was 2 John 1:3, and most of the rest were nothing).
 * A chapter alone is marked "held": it is listed and never sent on its own.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { heardInEnglish, setHeardLanguage } from '../../src/main/services/bible/spoken'
import { plainStops, spaced } from '../../src/shared/words'
import { detectionsOf } from './detector-harness'

const SAID: Record<string, Array<[said: string, ref: string]>> = {
  en: [
    ['chapter 3 of John', 'John 3 held'],
    ['chapter three of the book of John', 'John 3 held'],
    ['the third chapter of John', 'John 3 held'],
    ['in the third chapter of John, verse sixteen', 'John 3:16'],
    ['in the third chapter of the Gospel of John, verse 16', 'John 3:16'],
    ['in the third chapter of the Gospel according to Saint John', 'John 3 held'],
    ["in John's Gospel chapter three verse sixteen", 'John 3:16'],
    ["in John's gospel, chapter 3, verse 16", 'John 3:16'],
    ["chapter 3 verse 16 of John's gospel", 'John 3:16'],
    ['chapter 3 verse 16 of John', 'John 3:16'],
    ['verse 7 of chapter 3 of John', 'John 3:7'],
    ['verse 14 of the fifth chapter of Matthew', 'Matthew 5:14'],
    ['the sixteenth verse of the third chapter of John', 'John 3:16'],
    ['verses 28 to 30 of the eighth chapter of Romans', 'Romans 8:28-30'],
    ['verse 5 of chapter 53 of the prophet Isaiah', 'Isaiah 53:5'],
    ['the fifty third chapter of the book of the prophet Isaiah', 'Isaiah 53 held'],
    ['chapter 13 of first Corinthians', '1 Corinthians 13 held'],
    ["chapter 13 of Paul's first letter to the Corinthians", '1 Corinthians 13 held'],
    ['chapter 8 of the letter to the Romans', 'Romans 8 held'],
    ['the 23rd Psalm', 'Psalms 23 held'],
    ['the twenty-third Psalm, verse four', 'Psalms 23:4'],
    ['verse 4 of the 23rd Psalm', 'Psalms 23:4'],
    ['verse seven of Psalm seventy eight', 'Psalms 78:7']
  ],
  es: [
    ['¿Qué más dice? Versículo siete del salmo setenta y ocho', 'Psalms 78:7'],
    ['los versículos 7 al 9 del Salmo 78', 'Psalms 78:7-9'],
    ['el versículo 28 de Romanos 8', 'Romans 8:28'],
    ['el tercer capítulo de Juan', 'John 3 held'],
    ['en el tercer capítulo del evangelio según San Juan, versículo 16', 'John 3:16'],
    ['el versículo 16 del tercer capítulo de Juan', 'John 3:16'],
    ['el capítulo quinto de Mateo, versículo catorce', 'Matthew 5:14'],
    ['el evangelio según San Juan, capítulo 3, versículo 16', 'John 3:16'],
    ['capítulo 3, versículo 16, del evangelio de Juan', 'John 3:16'],
    ['capítulo 53 del profeta Isaías', 'Isaiah 53 held'],
    ['capítulo 20 del libro del Éxodo', 'Exodus 20 held'],
    ['el capítulo 8 de la carta a los Romanos', 'Romans 8 held'],
    ['el capítulo 13 de la primera carta de Pablo a los Corintios', '1 Corinthians 13 held'],
    ['el decimotercer capítulo de Marcos', 'Mark 13 held'],
    ['el 3er capítulo de Juan', 'John 3 held'],
    ['segunda de Samuel capítulo 7', '2 Samuel 7 held']
  ],
  pt: [
    ['versículo sete do salmo setenta e oito', 'Psalms 78:7'],
    ['o versículo 28 de Romanos 8', 'Romans 8:28'],
    ['o terceiro capítulo de João', 'John 3 held'],
    ['no terceiro capítulo do evangelho de João, versículo 16', 'John 3:16'],
    ['no evangelho segundo João, capítulo 3, versículo 16', 'John 3:16'],
    ['no evangelho segundo São João, capítulo três, versículo dezesseis', 'John 3:16'],
    ['o evangelho de Jesus Cristo segundo João 3:16', 'John 3:16'],
    ['segundo João, capítulo 3, versículo 16', 'John 3:16'],
    ['capítulo 3 do evangelho segundo João', 'John 3 held'],
    ['no evangelho segundo Mateus, capítulo 5, versículo 14', 'Matthew 5:14'],
    ['segunda João, versículo 3', '2 John 1:3'],
    ['segundo João versículo 3', '2 John 1:3'],
    ['capítulo quinto de Mateus, versículo quatorze', 'Matthew 5:14'],
    ['capítulo 53 do profeta Isaías', 'Isaiah 53 held'],
    ['capítulo 8 da carta aos Romanos', 'Romans 8 held'],
    ['segundo Samuel capítulo 7', '2 Samuel 7 held']
  ],
  fr: [
    ['verset sept du psaume soixante-dix-huit', 'Psalms 78:7'],
    ['le verset 28 de Romains 8', 'Romans 8:28'],
    ['le troisième chapitre de Jean', 'John 3 held'],
    ["au troisième chapitre de l'évangile selon saint Jean, verset 16", 'John 3:16'],
    ['le verset 16 du troisième chapitre de Jean', 'John 3:16'],
    ["le chapitre 3 de l'évangile de Jean", 'John 3 held'],
    ["l'évangile selon Jean, chapitre 3, verset 16", 'John 3:16'],
    ["chapitre 53 d'Ésaïe", 'Isaiah 53 held'],
    ["le verset 5 du chapitre 53 d'Ésaïe", 'Isaiah 53:5'],
    ["chapitre 20 du livre de l'Exode", 'Exodus 20 held'],
    ["au chapitre 8 de l'épître aux Romains", 'Romans 8 held'],
    ['le chapitre 13 de la première épître aux Corinthiens', '1 Corinthians 13 held'],
    ['le 23e psaume', 'Psalms 23 held'],
    ['le vingt-troisième psaume, verset 4', 'Psalms 23:4'],
    ['le verset 4 du 23e psaume', 'Psalms 23:4'],
    ['le 5e chapitre de Matthieu', 'Matthew 5 held']
  ],
  de: [
    ['Vers sieben von Psalm achtundsiebzig', 'Psalms 78:7'],
    ['Vers 7 aus Psalm 78', 'Psalms 78:7'],
    ['Vers 28 aus Römer 8', 'Romans 8:28'],
    ['im 23. Psalm', 'Psalms 23 held'],
    ['der dreiundzwanzigste Psalm, Vers 4', 'Psalms 23:4'],
    ['Vers 4 aus dem 23. Psalm', 'Psalms 23:4'],
    ['Vers 14 aus dem 5. Kapitel bei Matthäus', 'Matthew 5:14'],
    ['das 53. Kapitel des Propheten Jesaja', 'Isaiah 53 held'],
    ['im dritten Kapitel des Johannesevangeliums, Vers 16', 'John 3:16'],
    ['im Evangelium nach Johannes, Kapitel 3, Vers 16', 'John 3:16'],
    ['im achten Kapitel des Römerbriefes', 'Romans 8 held'],
    ['Kapitel 13 im ersten Korintherbrief', '1 Corinthians 13 held'],
    ['im 20. Kapitel des zweiten Buches Mose', 'Exodus 20 held']
  ],
  it: [
    ['versetto sette del salmo settantotto', 'Psalms 78:7'],
    ['il versetto 28 di Romani 8', 'Romans 8:28'],
    ['il terzo capitolo di Giovanni', 'John 3 held'],
    ['nel vangelo secondo Giovanni, capitolo 3, versetto 16', 'John 3:16'],
    ['al capitolo 3 del vangelo secondo Giovanni', 'John 3 held'],
    ['nel vangelo secondo Matteo, capitolo 5, versetto 14', 'Matthew 5:14'],
    ['seconda Giovanni, versetto 3', '2 John 1:3'],
    ['capitolo 53 del profeta Isaia', 'Isaiah 53 held'],
    ["capitolo 20 dell'Esodo", 'Exodus 20 held'],
    ['capitolo 8 della lettera ai Romani', 'Romans 8 held'],
    ['il quinto capitolo di Matteo, versetto 14', 'Matthew 5:14'],
    ['il ventitreesimo salmo', 'Psalms 23 held'],
    ['il versetto 16 del terzo capitolo di Giovanni', 'John 3:16']
  ],
  nl: [
    ['vers zeven van psalm achtenzeventig', 'Psalms 78:7'],
    ['vers 28 uit Romeinen 8', 'Romans 8:28'],
    ['het derde hoofdstuk van Johannes', 'John 3 held'],
    ['in het derde hoofdstuk van het evangelie van Johannes, vers 16', 'John 3:16'],
    ['de drieëntwintigste psalm', 'Psalms 23 held'],
    ['de 23e psalm, vers 4', 'Psalms 23:4'],
    ['hoofdstuk 53 van de profeet Jesaja', 'Isaiah 53 held'],
    ['het 5e hoofdstuk van Mattheüs', 'Matthew 5 held'],
    ['hoofdstuk 3 van het evangelie naar Johannes', 'John 3 held'],
    ['hoofdstuk 8 van de brief aan de Romeinen', 'Romans 8 held'],
    ['het dertiende hoofdstuk van de eerste brief aan de Korinthiërs', '1 Corinthians 13 held'],
    ['het evangelie volgens Johannes, hoofdstuk 3, vers 16', 'John 3:16']
  ],
  pl: [
    ['werset 7 Psalmu 78', 'Psalms 78:7'],
    ['werset siódmy psalmu siedemdziesiątego ósmego', 'Psalms 78:7'],
    ['werset 16 z Jana 3', 'John 3:16'],
    ['trzeci rozdział Ewangelii Jana', 'John 3 held'],
    ['w trzecim rozdziale Ewangelii według świętego Jana, werset 16', 'John 3:16'],
    ['werset 28 z 8 rozdziału Listu do Rzymian', 'Romans 8:28'],
    ['rozdział 53 Księgi Izajasza', 'Isaiah 53 held'],
    ['rozdział 8 Listu do Rzymian', 'Romans 8 held'],
    ['dwudziesty trzeci psalm', 'Psalms 23 held'],
    ['Ewangelia według Jana, rozdział 3, werset 16', 'John 3:16'],
    ['rozdział 13 Pierwszego Listu do Koryntian', '1 Corinthians 13 held']
  ],
  ro: [
    ['versetul șapte din psalmul șaptezeci și opt', 'Psalms 78:7'],
    ['versetul 28 din Romani 8', 'Romans 8:28'],
    ['al treilea capitol din Ioan', 'John 3 held'],
    ['capitolul al treilea din Evanghelia după Ioan, versetul 16', 'John 3:16'],
    ['capitolul 3 din evanghelia după Ioan', 'John 3 held'],
    ['Evanghelia după Ioan, capitolul 3, versetul 16', 'John 3:16'],
    ['capitolul 53 din cartea profetului Isaia', 'Isaiah 53 held'],
    ['capitolul 8 din epistola către Romani', 'Romans 8 held'],
    ['capitolul 13 din prima epistolă către Corinteni', '1 Corinthians 13 held'],
    ['al 5-lea capitol din Matei', 'Matthew 5 held']
  ],
  ru: [
    ['третья глава Евангелия от Иоанна', 'John 3 held'],
    ['16 стих 3 главы Евангелия от Иоанна', 'John 3:16'],
    ['шестнадцатый стих третьей главы Иоанна', 'John 3:16'],
    ['7 стих 78 псалма', 'Psalms 78:7'],
    ['седьмой стих семьдесят восьмого псалма', 'Psalms 78:7'],
    ['двадцать второй псалом', 'Psalms 22 held'],
    ['22-й псалом', 'Psalms 22 held'],
    ['в 22 псалме', 'Psalms 22 held'],
    ['двадцать второй псалом, четвертый стих', 'Psalms 22:4'],
    ['53 глава книги пророка Исаии', 'Isaiah 53 held'],
    ['8 глава послания к Римлянам', 'Romans 8 held'],
    ['Евангелие от Иоанна, 3 глава, 16 стих', 'John 3:16'],
    ['Евангелие от Иоанна, 3-я глава, 16-й стих', 'John 3:16'],
    ['Послание к Римлянам, восьмая глава, двадцать восьмой стих', 'Romans 8:28']
  ],
  vi: [
    ['câu 7 Thi Thiên 78', 'Psalms 78:7'],
    ['câu bảy của Thi Thiên bảy mươi tám', 'Psalms 78:7'],
    ['câu 28 trong Rô-ma 8', 'Romans 8:28'],
    ['đoạn 3 sách Giăng', 'John 3 held'],
    ['đoạn 3 của sách Giăng, câu 16', 'John 3:16'],
    ['câu 16 đoạn 3 sách Giăng', 'John 3:16'],
    ['đoạn thứ ba của Phúc Âm Giăng', 'John 3 held'],
    ['Phúc Âm theo Giăng đoạn 3 câu 16', 'John 3:16'],
    ['đoạn 53 sách tiên tri Ê-sai', 'Isaiah 53 held'],
    ['đoạn 8 thư Rô-ma', 'Romans 8 held'],
    ['chương 13 thư I Cô-rinh-tô', '1 Corinthians 13 held']
  ],
  id: [
    ['ayat 7 Mazmur 78', 'Psalms 78:7'],
    ['ayat tujuh dari Mazmur tujuh puluh delapan', 'Psalms 78:7'],
    ['ayat 28 dari Roma 8', 'Romans 8:28'],
    ['pasal ketiga Injil Yohanes', 'John 3 held'],
    ['pasal 3 dari Injil Yohanes, ayat 16', 'John 3:16'],
    ['ayat 16 pasal 3 Injil Yohanes', 'John 3:16'],
    ['pasal ke-3 Injil Yohanes', 'John 3 held'],
    ['pasal 53 kitab nabi Yesaya', 'Isaiah 53 held'],
    ['pasal 8 surat Roma', 'Romans 8 held'],
    ['Injil Yohanes pasal yang ketiga ayat yang keenam belas', 'John 3:16']
  ],
  tl: [
    ['talata 7 ng Awit 78', 'Psalms 78:7'],
    ['talata 28 ng Roma 8', 'Romans 8:28'],
    ['ikatlong kabanata ng Juan', 'John 3 held'],
    ['sa ikatlong kabanata ng ebanghelyo ni Juan, talata 16', 'John 3:16'],
    ['ika-3 kabanata ng Juan', 'John 3 held'],
    ['ikaapat na kabanata ng Juan', 'John 4 held'],
    ['kabanata 53 ng aklat ni Isaias', 'Isaiah 53 held'],
    ['kabanata 8 ng sulat sa mga taga-Roma', 'Romans 8 held'],
    ['ang ebanghelyo ayon kay Juan, kabanata 3, talata 16', 'John 3:16']
  ],
  sw: [
    ['mstari wa 7 wa Zaburi 78', 'Psalms 78:7'],
    ['mstari wa saba wa Zaburi sabini na nane', 'Psalms 78:7'],
    ['mstari wa 28 wa Warumi 8', 'Romans 8:28'],
    ['sura ya tatu ya injili ya Yohana', 'John 3 held'],
    ['sura ya tatu ya Yohana mstari wa kumi na sita', 'John 3:16'],
    ['Injili ya Yohana sura ya tatu mstari wa kumi na sita', 'John 3:16'],
    ['sura ya 53 ya kitabu cha Isaya', 'Isaiah 53 held'],
    ['sura ya 8 ya waraka kwa Warumi', 'Romans 8 held'],
    ['sura ya 13 ya waraka wa kwanza kwa Wakorintho', '1 Corinthians 13 held']
  ],
  ko: [['3장 16절 요한복음', 'John 3:16'], ['로마서 8장 28절 말씀', 'Romans 8:28'], ['시편 23편', 'Psalms 23 held']],
  zh: [['在约翰福音的第三章', 'John 3 held'], ['诗篇第二十三篇第四节', 'Psalms 23:4']],
  ja: [['ヨハネの福音書第三章十六節', 'John 3:16'], ['詩篇23篇4節', 'Psalms 23:4']]
}

/** Ordinals that name no chapter or verse, with John 3:1 being read. */
const NOTHING: Record<string, string[]> = {
  en: ['the first chapter of my life', 'the third day of Christmas', 'read the first two chapters', 'the second psalm we are going to sing', 'the third chapter of our story'],
  es: ['Juan 3, segundo punto', 'el segundo capítulo de mi vida', 'cantemos el segundo verso de este himno', 'por primera vez', 'la tercera cosa que quiero decir', 'los primeros capítulos'],
  pt: ['João 3, segundo ponto', 'o segundo capítulo da minha vida', 'segundo João nos conta', 'segundo o apóstolo Paulo', 'pela primeira vez'],
  fr: ['Jean 3, deuxième point', 'le deuxième chapitre de ma vie', 'la première fois', 'les premiers chapitres'],
  de: ['Johannes 3, zweiter Punkt', 'das zweite Kapitel meines Lebens', 'die ersten beiden Kapitel'],
  it: ['Giovanni 3, secondo punto', 'secondo Giovanni è così', 'secondo me è importante', 'il secondo capitolo della mia vita', 'per la prima volta'],
  nl: ['Johannes 3, tweede punt', 'het tweede hoofdstuk van mijn leven', 'de eerste hoofdstukken', 'de eerste keer'],
  pl: ['Jana 3, drugi punkt', 'drugi rozdział mojego życia', 'pierwszy raz'],
  ro: ['Ioan 3, al doilea punct', 'al doilea capitol al vieții mele', 'prima dată'],
  ru: ['Иоанна 3, второе: мы должны верить', 'вторая глава моей жизни', 'два псалма', 'спели 2 псалма', 'первый раз'],
  vi: ['Giăng 3, thứ hai, chúng ta phải tin', 'thứ ba tuần này', 'thứ nhất là đức tin'],
  id: ['Yohanes 3, yang kedua adalah iman', 'ketiga pasal ini', 'kedua, kita harus percaya'],
  tl: ['Juan 3, ikalawang punto', 'ang ikalawang awit natin', 'ang ikatlong araw'],
  sw: ['Yohana 3, jambo la pili', 'mara ya kwanza', 'siku ya tatu']
}

const heard = (language: string, said: string): string => {
  setHeardLanguage(language)
  const read = language === 'en' ? said : spaced(plainStops(heardInEnglish(said)))
  const found = detectionsOf((d, wait) => {
    d.onProvisionalLine(read)
    wait(900)
    d.onFinalLine(read)
    wait(3000)
  })
  return [...new Set(found.map((d) => (d.chapterOpening ? `${d.ref.replace(/:1$/, '')} held` : d.ref)))].join(', ')
}

afterAll(() => setHeardLanguage('en'))

describe('a reference said from the small end', () => {
  for (const [language, list] of Object.entries(SAID)) it.each(list)(`${language}: %s`, (said, ref) => expect(heard(language, said)).toBe(ref))
})

describe('an ordinal that is no chapter or verse', () => {
  for (const [language, list] of Object.entries(NOTHING))
    it.each(list)(`${language}: %s`, (said) => {
      const verses = heard(language, said).split(', ').filter((ref) => ref && !ref.endsWith('held'))
      expect(verses).toEqual([])
    })
})
