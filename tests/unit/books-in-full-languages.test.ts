/**
 * Books by the names a reading is announced with, "the first letter of Paul to
 * the Corinthians", "the Revelation of John", in every language: the letter's
 * number, and never the person whose name is in the title (26 Dec: "the first
 * epistle of John, chapter 4, verse 8" was John 4:8).
 */
import { afterAll, describe, expect, it } from 'vitest'
import { heardInEnglish, setHeardLanguage } from '../../src/main/services/bible/spoken'
import { plainStops, spaced } from '../../src/shared/words'
import { detectionsOf } from './detector-harness'

/** Said before "chapter N, verse M" in each language. */
const AT: Record<string, (chapter: number, verse: number) => string> = {
  en: (c, v) => `, chapter ${c}, verse ${v}`,
  es: (c, v) => `, capítulo ${c}, versículo ${v}`,
  pt: (c, v) => `, capítulo ${c}, versículo ${v}`,
  fr: (c, v) => `, chapitre ${c}, verset ${v}`,
  de: (c, v) => `, Kapitel ${c}, Vers ${v}`,
  it: (c, v) => `, capitolo ${c}, versetto ${v}`,
  nl: (c, v) => `, hoofdstuk ${c}, vers ${v}`,
  pl: (c, v) => `, rozdział ${c}, werset ${v}`,
  ro: (c, v) => `, capitolul ${c}, versetul ${v}`,
  ru: (c, v) => `, ${c} глава, ${v} стих`,
  vi: (c, v) => ` đoạn ${c} câu ${v}`,
  id: (c, v) => ` pasal ${c} ayat ${v}`,
  tl: (c, v) => `, kabanata ${c}, talata ${v}`,
  sw: (c, v) => `, sura ya ${c}, mstari wa ${v}`,
  ko: (c, v) => ` ${c}장 ${v}절`,
  zh: (c, v) => `第${c}章第${v}节`,
  ja: (c, v) => `${c}章${v}節`
}

type Book = '1 Samuel' | '2 Kings' | '1 Corinthians' | '2 Timothy' | '1 Peter' | '1 John' | 'Revelation' | 'Acts' | 'Hebrews' | 'James' | 'Exodus' | 'John' | 'Matthew'
const PLACE: Record<Book, [number, number]> = {
  '1 Samuel': [17, 45], '2 Kings': [7, 1], '1 Corinthians': [13, 4], '2 Timothy': [1, 7], '1 Peter': [5, 7], '1 John': [4, 8], Revelation: [3, 20],
  Acts: [2, 38], Hebrews: [11, 6], James: [1, 5], Exodus: [20, 3], John: [3, 16], Matthew: [5, 14]
}

const NAMES: Record<string, Partial<Record<Book, string[]>>> = {
  en: {
    '1 Samuel': ['the first book of Samuel'], '2 Kings': ['the second book of Kings', 'the second book of the Kings'],
    '1 Corinthians': ["Paul's first letter to the Corinthians", 'the first letter of Paul to the Corinthians', 'the first epistle to the Corinthians'],
    '2 Timothy': ['the second letter to Timothy', "Paul's second letter to Timothy"], '1 Peter': ["Peter's first letter", 'the first letter of Peter', 'the first epistle of Saint Peter'],
    '1 John': ['the first epistle of John', "John's first letter", 'the first letter of John'], Revelation: ['the Revelation of John', 'the book of Revelation', 'the Revelation to John'],
    Acts: ['the Acts of the Apostles'], Hebrews: ['the letter to the Hebrews'], James: ['the letter of James'], John: ['the Gospel according to John', "Saint John's Gospel", 'the Gospel of John'], Matthew: ['the Gospel according to Saint Matthew', 'the Gospel of Matthew']
  },
  es: {
    '1 Samuel': ['primer libro de Samuel', 'el primer libro de Samuel', 'primero de Samuel'], '2 Kings': ['segundo libro de los Reyes', 'segunda de Reyes'],
    '1 Corinthians': ['la primera carta de Pablo a los Corintios', 'la primera carta del apóstol San Pablo a los Corintios', 'primera a los Corintios', 'primera de Corintios'],
    '2 Timothy': ['la segunda carta a Timoteo', 'segunda de Timoteo'], '1 Peter': ['la primera carta de Pedro', 'la primera epístola del apóstol Pedro'],
    '1 John': ['la primera carta de Juan', 'la primera epístola de San Juan', 'primera de Juan'], Revelation: ['el Apocalipsis de Juan', 'el Apocalipsis de San Juan', 'el libro de Apocalipsis'],
    Acts: ['los Hechos de los Apóstoles', 'el libro de los Hechos'], Hebrews: ['la carta a los Hebreos'], James: ['la carta de Santiago', 'la epístola del apóstol Santiago'], John: ['el evangelio de Juan', 'el evangelio según San Juan', 'el santo evangelio según San Juan'], Exodus: ['el libro del Éxodo']
  },
  pt: {
    '1 Samuel': ['o primeiro livro de Samuel', 'primeiro Samuel'], '2 Kings': ['o segundo livro dos Reis', 'segundo Reis'],
    '1 Corinthians': ['a primeira carta de Paulo aos Coríntios', 'a primeira epístola aos Coríntios', 'primeira Coríntios', 'primeira aos Coríntios'],
    '2 Timothy': ['a segunda carta a Timóteo', 'segunda Timóteo'], '1 Peter': ['a primeira carta de Pedro', 'primeira de Pedro'],
    '1 John': ['a primeira carta de João', 'a primeira epístola de São João', 'primeira João'], Revelation: ['o Apocalipse de João', 'o livro do Apocalipse', 'o livro de Apocalipse'],
    Acts: ['os Atos dos Apóstolos', 'o livro de Atos'], Hebrews: ['a carta aos Hebreus'], James: ['a carta de Tiago'], John: ['o evangelho de João', 'o evangelho segundo João', 'o evangelho segundo escreveu João', 'o evangelho segundo São João'], Matthew: ['o evangelho segundo Mateus'], Exodus: ['o livro do Êxodo', 'o livro de Êxodo']
  },
  fr: {
    '1 Samuel': ['le premier livre de Samuel'], '2 Kings': ['le deuxième livre des Rois', 'le second livre des Rois'],
    '1 Corinthians': ['la première lettre de Paul aux Corinthiens', 'la première épître aux Corinthiens', 'la première lettre de saint Paul apôtre aux Corinthiens'],
    '2 Timothy': ['la deuxième lettre à Timothée', 'la seconde épître à Timothée'], '1 Peter': ['la première lettre de Pierre', "la première épître de l'apôtre Pierre"],
    '1 John': ['la première lettre de Jean', 'la première épître de saint Jean'], Revelation: ["l'Apocalypse de Jean", "le livre de l'Apocalypse", "l'Apocalypse de saint Jean"],
    Acts: ['les Actes des Apôtres', 'le livre des Actes'], Hebrews: ['la lettre aux Hébreux', "l'épître aux Hébreux"], James: ["l'épître de Jacques", 'la lettre de Jacques'], John: ["l'évangile de Jean", "l'évangile selon saint Jean"], Exodus: ["le livre de l'Exode"]
  },
  de: {
    '1 Samuel': ['das erste Buch Samuel', 'erstes Samuel'], '2 Kings': ['das zweite Buch der Könige', 'zweites Könige'],
    '1 Corinthians': ['der erste Brief des Paulus an die Korinther', 'der erste Korintherbrief', 'im ersten Brief an die Korinther'],
    '2 Timothy': ['der zweite Timotheusbrief', 'der zweite Brief an Timotheus'], '1 Peter': ['der erste Petrusbrief', 'der erste Brief des Petrus'],
    '1 John': ['der erste Johannesbrief', 'der erste Brief des Johannes'], Revelation: ['die Offenbarung des Johannes', 'das Buch der Offenbarung', 'in der Offenbarung'],
    Acts: ['die Apostelgeschichte'], Hebrews: ['der Hebräerbrief', 'der Brief an die Hebräer'], James: ['der Jakobusbrief', 'der Brief des Jakobus'], John: ['das Johannesevangelium', 'das Evangelium nach Johannes', 'das Evangelium des Johannes'], Exodus: ['das zweite Buch Mose', 'im zweiten Buch Mose']
  },
  it: {
    '1 Samuel': ['il primo libro di Samuele'], '2 Kings': ['il secondo libro dei Re'],
    '1 Corinthians': ['la prima lettera di Paolo ai Corinzi', 'la prima lettera di san Paolo apostolo ai Corinzi', 'prima Corinzi'],
    '2 Timothy': ['la seconda lettera a Timoteo', 'seconda Timoteo'], '1 Peter': ['la prima lettera di Pietro'],
    '1 John': ['la prima lettera di Giovanni', 'la prima lettera di san Giovanni apostolo', 'prima Giovanni'], Revelation: ["l'Apocalisse di Giovanni", "il libro dell'Apocalisse", "l'Apocalisse di san Giovanni"],
    Acts: ['gli Atti degli Apostoli'], Hebrews: ['la lettera agli Ebrei'], James: ['la lettera di Giacomo'], John: ['il vangelo di Giovanni', 'il vangelo secondo Giovanni', 'il vangelo secondo san Giovanni'], Exodus: ["il libro dell'Esodo"]
  },
  nl: {
    '1 Samuel': ['het eerste boek Samuël', 'het eerste boek van Samuël'], '2 Kings': ['het tweede boek Koningen', 'het tweede boek van de Koningen'],
    '1 Corinthians': ['de eerste brief van Paulus aan de Korinthiërs', 'de eerste brief aan de Korintiërs'],
    '2 Timothy': ['de tweede brief aan Timotheüs'], '1 Peter': ['de eerste brief van Petrus'],
    '1 John': ['de eerste brief van Johannes', 'de eerste Johannesbrief'], Revelation: ['de Openbaring van Johannes', 'het boek Openbaring'],
    Acts: ['de Handelingen van de Apostelen', 'het boek Handelingen'], Hebrews: ['de brief aan de Hebreeën'], James: ['de brief van Jakobus'], John: ['het evangelie van Johannes', 'het evangelie naar Johannes', 'het Johannesevangelie'], Exodus: ['het boek Exodus']
  },
  pl: {
    '1 Samuel': ['Pierwsza Księga Samuela'], '2 Kings': ['Druga Księga Królewska'],
    '1 Corinthians': ['Pierwszy List do Koryntian', 'Pierwszy List świętego Pawła do Koryntian'],
    '2 Timothy': ['Drugi List do Tymoteusza'], '1 Peter': ['Pierwszy List Piotra', 'Pierwszy List świętego Piotra'],
    '1 John': ['Pierwszy List Jana', 'Pierwszy List świętego Jana', 'Pierwszy List świętego Jana Apostoła'], Revelation: ['Apokalipsa świętego Jana', 'Księga Objawienia', 'Objawienie Jana', 'Apokalipsa Jana'],
    Acts: ['Dzieje Apostolskie'], Hebrews: ['List do Hebrajczyków'], James: ['List Jakuba', 'List świętego Jakuba'], John: ['Ewangelia Jana', 'Ewangelia według świętego Jana', 'Ewangelia świętego Jana'], Exodus: ['Księga Wyjścia', 'Druga Księga Mojżeszowa']
  },
  ro: {
    '1 Samuel': ['prima carte a lui Samuel', 'cartea întâi a lui Samuel'], '2 Kings': ['a doua carte a Împăraților', 'cartea a doua a Împăraților', 'doi Împărați'],
    '1 Corinthians': ['prima epistolă a lui Pavel către Corinteni', 'epistola întâi către Corinteni', 'întâi Corinteni', 'prima scrisoare către Corinteni'],
    '2 Timothy': ['a doua epistolă către Timotei', 'epistola a doua către Timotei', 'doi Timotei'], '1 Peter': ['prima epistolă a lui Petru', 'întâi Petru'],
    '1 John': ['prima epistolă a lui Ioan', 'epistola întâi a lui Ioan', 'întâi Ioan'], Revelation: ['Apocalipsa lui Ioan', 'cartea Apocalipsei', 'Apocalipsa'],
    Acts: ['Faptele Apostolilor', 'cartea Faptele Apostolilor'], Hebrews: ['epistola către Evrei'], James: ['epistola lui Iacov'], John: ['evanghelia după Ioan', 'evanghelia lui Ioan', 'evanghelia după sfântul Ioan'], Exodus: ['cartea Exodului', 'cartea Exod']
  },
  ru: {
    '1 Samuel': ['Первая книга Царств', 'Первая Царств'], '2 Kings': ['Четвертая книга Царств', 'Четвертая Царств'],
    '1 Corinthians': ['Первое послание к Коринфянам', 'Первое послание апостола Павла к Коринфянам', 'Первое Коринфянам'],
    '2 Timothy': ['Второе послание к Тимофею', 'Второе Тимофею'], '1 Peter': ['Первое послание Петра', 'Первое послание апостола Петра', 'Первое Петра'],
    '1 John': ['Первое послание Иоанна', 'Первое послание апостола Иоанна', 'Первое Иоанна'], Revelation: ['Откровение Иоанна Богослова', 'Откровение Иоанна', 'книга Откровение', 'Откровение святого Иоанна Богослова'],
    Acts: ['Деяния апостолов', 'Деяния святых апостолов', 'книга Деяний'], Hebrews: ['Послание к Евреям'], James: ['Послание Иакова'], John: ['Евангелие от Иоанна', 'Евангелие от святого Иоанна'], Exodus: ['книга Исход', 'книге Исход']
  },
  vi: {
    '1 Samuel': ['sách I Sa-mu-ên', 'sách 1 Sa-mu-ên', 'sách Sa-mu-ên thứ nhất', 'nhất Sa-mu-ên'], '2 Kings': ['sách II Các Vua', 'nhì Các Vua'],
    '1 Corinthians': ['thư I Cô-rinh-tô', 'thư thứ nhất gửi cho người Cô-rinh-tô', 'nhất Cô-rinh-tô', 'thư Cô-rinh-tô thứ nhất'],
    '2 Timothy': ['thư II Ti-mô-thê', 'nhì Ti-mô-thê'], '1 Peter': ['thư I Phi-e-rơ', 'nhất Phi-e-rơ'],
    '1 John': ['thư I Giăng', 'thư Giăng thứ nhất', 'nhất Giăng'], Revelation: ['sách Khải Huyền', 'Khải Huyền của Giăng'],
    Acts: ['sách Công Vụ Các Sứ Đồ', 'Công Vụ'], Hebrews: ['thư Hê-bơ-rơ'], James: ['thư Gia-cơ'], John: ['Tin Lành Giăng', 'Phúc Âm Giăng', 'Tin Lành theo thánh Giăng'], Exodus: ['sách Xuất Ê-díp-tô Ký']
  },
  id: {
    '1 Samuel': ['kitab 1 Samuel', 'kitab Samuel yang pertama', 'satu Samuel'], '2 Kings': ['kitab 2 Raja-raja', 'dua Raja-raja'],
    '1 Corinthians': ['surat 1 Korintus', 'surat Paulus yang pertama kepada jemaat di Korintus', 'satu Korintus', 'Korintus yang pertama'],
    '2 Timothy': ['surat 2 Timotius', 'dua Timotius'], '1 Peter': ['surat 1 Petrus', 'surat Petrus yang pertama'],
    '1 John': ['surat 1 Yohanes', 'surat Yohanes yang pertama', 'satu Yohanes'], Revelation: ['kitab Wahyu', 'Wahyu kepada Yohanes'],
    Acts: ['Kisah Para Rasul', 'kitab Kisah Para Rasul'], Hebrews: ['surat Ibrani', 'surat kepada orang Ibrani'], James: ['surat Yakobus'], John: ['Injil Yohanes', 'Injil menurut Yohanes'], Exodus: ['kitab Keluaran']
  },
  tl: {
    '1 Samuel': ['unang aklat ni Samuel', 'unang Samuel'], '2 Kings': ['ikalawang aklat ng mga Hari'],
    '1 Corinthians': ['unang sulat ni Pablo sa mga taga-Corinto', 'unang Corinto', 'unang mga taga-Corinto'],
    '2 Timothy': ['ikalawang sulat kay Timoteo', 'ikalawang Timoteo'], '1 Peter': ['unang sulat ni Pedro', 'unang Pedro'],
    '1 John': ['unang sulat ni Juan', 'unang Juan'], Revelation: ['Pahayag kay Juan', 'aklat ng Pahayag', 'Apocalipsis'],
    Acts: ['mga Gawa ng mga Apostol', 'aklat ng mga Gawa'], Hebrews: ['sulat sa mga Hebreo'], James: ['sulat ni Santiago'], John: ['ebanghelyo ni Juan', 'ebanghelyo ayon kay Juan', 'mabuting balita ayon kay Juan'], Exodus: ['aklat ng Exodo']
  },
  sw: {
    '1 Samuel': ['kitabu cha kwanza cha Samweli', 'Samweli wa kwanza'], '2 Kings': ['kitabu cha pili cha Wafalme', 'Wafalme wa pili'],
    '1 Corinthians': ['waraka wa kwanza wa Paulo kwa Wakorintho', 'Wakorintho wa kwanza', 'waraka wa kwanza kwa Wakorintho'],
    '2 Timothy': ['waraka wa pili kwa Timotheo', 'Timotheo wa pili'], '1 Peter': ['waraka wa kwanza wa Petro', 'Petro wa kwanza'],
    '1 John': ['waraka wa kwanza wa Yohana', 'Yohana wa kwanza'], Revelation: ['Ufunuo wa Yohana', 'kitabu cha Ufunuo'],
    Acts: ['Matendo ya Mitume', 'kitabu cha Matendo ya Mitume'], Hebrews: ['waraka kwa Waebrania'], James: ['waraka wa Yakobo'], John: ['Injili ya Yohana', 'Injili kama ilivyoandikwa na Yohana'], Exodus: ['kitabu cha Kutoka']
  },
  ko: {
    '1 Samuel': ['사무엘상'], '2 Kings': ['열왕기하'], '1 Corinthians': ['고린도전서', '고린도 전서'], '2 Timothy': ['디모데후서', '디모데 후서'], '1 Peter': ['베드로전서', '베드로 전서'], '1 John': ['요한일서', '요한 1서', '요한1서'],
    Revelation: ['요한계시록', '계시록', '요한 계시록'], Acts: ['사도행전'], Hebrews: ['히브리서'], James: ['야고보서'], John: ['요한복음', '요한 복음'], Exodus: ['출애굽기']
  },
  zh: {
    '1 Samuel': ['撒母耳记上'], '2 Kings': ['列王纪下'], '1 Corinthians': ['哥林多前书', '林前'], '2 Timothy': ['提摩太后书'], '1 Peter': ['彼得前书'], '1 John': ['约翰一书', '约翰壹书'],
    Revelation: ['启示录', '约翰启示录'], Acts: ['使徒行传'], Hebrews: ['希伯来书'], James: ['雅各书'], John: ['约翰福音'], Exodus: ['出埃及记']
  },
  ja: {
    '1 Samuel': ['サムエル記上', 'サムエル記第一', '第一サムエル記'], '2 Kings': ['列王記下', '列王記第二'], '1 Corinthians': ['コリント人への第一の手紙', 'コリントの信徒への手紙一', '第一コリント', 'コリント人への手紙第一'],
    '2 Timothy': ['テモテへの第二の手紙', 'テモテへの手紙二', '第二テモテ'], '1 Peter': ['ペテロの第一の手紙', 'ペトロの手紙一', '第一ペテロ'], '1 John': ['ヨハネの第一の手紙', 'ヨハネの手紙一', '第一ヨハネ', 'ヨハネの手紙第一'],
    Revelation: ['ヨハネの黙示録', '黙示録'], Acts: ['使徒の働き', '使徒言行録', '使徒行伝'], Hebrews: ['ヘブル人への手紙', 'ヘブライ人への手紙'], James: ['ヤコブの手紙'], John: ['ヨハネの福音書', 'ヨハネによる福音書'], Exodus: ['出エジプト記']
  }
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
  return [...new Set(found.map((d) => d.ref))].join(', ')
}

afterAll(() => setHeardLanguage('en'))

describe('a book by its full name', () => {
  for (const [language, books] of Object.entries(NAMES)) {
    const all = Object.entries(books).flatMap(([book, names]) => names.map((name): [string, string] => [name, book]))
    it.each(all)(`${language}: %s is %s`, (name, book) => {
      const [chapter, verse] = PLACE[book as Book]
      expect(heard(language, `${name}${AT[language]!(chapter, verse)}`)).toBe(`${book} ${chapter}:${verse}`)
    })
  }
})
