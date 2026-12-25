/**
 * Scripture references in other languages, put into the English form the
 * parser and the verse detector read.
 *
 * "Juan capítulo tres, versículo dieciséis" becomes "John chapter 3, verse
 * 16"; "요한복음 3장 16절" becomes "John chapter 3 verse 16". Only the
 * reference changes: the words around it are left alone, because the detector
 * matches those against the Bible's own text.
 *
 * So everything the detector has learnt about English references (a verse that
 * follows its chapter a breath later, a range, a correction) holds for every
 * language, and English itself never comes through here.
 */
import { setServiceWords } from '@shared/words'
import { BOOKS, aliasKeys } from './books'
import { NAMED_LANGUAGES, namedLanguage, namesIn } from './names'

/* ------------------------------------------------------------- numbers */

type Numbers = (n: number) => string[]

const HIGHEST = 176

/** Numbers made of a word up to nineteen, a tens word, and a rule for joining them. */
const counted = (rule: {
  low: string[]
  tens: string[]
  join: (tens: string, unit: string, t: number, u: number) => string
  hundred: string
  over: (rest: string) => string
}): Numbers => {
  const small = (n: number): string[] => {
    const listed = rule.low[n - 1]
    if (listed) return listed.split('/')
    const t = Math.floor(n / 10)
    const u = n % 10
    const tens = rule.tens[t - 2] ?? ''
    return u === 0 ? tens.split('/') : (rule.low[u - 1] ?? '').split('/').map((unit) => rule.join(tens.split('/')[0]!, unit, t, u))
  }
  return (n) => (n < 100 ? small(n) : n === 100 ? rule.hundred.split('/') : small(n - 100).map(rule.over))
}

const FRENCH: Numbers = (n) => {
  const low = 'un|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|dix-sept|dix-huit|dix-neuf'.split('|')
  const small = (m: number): string[] => {
    if (m < 20) return [low[m - 1]!]
    const t = Math.floor(m / 10)
    const u = m % 10
    if (t < 7) {
      const tens = ['vingt', 'trente', 'quarante', 'cinquante', 'soixante'][t - 2]!
      return [u === 0 ? tens : u === 1 ? `${tens} et un` : `${tens}-${low[u - 1]}`]
    }
    // Seventy and ninety both ways: France's, and Belgium's and Switzerland's.
    if (t === 7) {
      const swiss = u === 0 ? 'septante' : u === 1 ? 'septante et un' : `septante-${low[u - 1]}`
      return [u === 1 ? 'soixante et onze' : `soixante-${low[9 + u]}`, swiss]
    }
    if (t === 8) return u === 0 ? ['quatre-vingts', 'quatre-vingt'] : [`quatre-vingt-${low[u - 1]}`]
    return [`quatre-vingt-${low[9 + u]}`, u === 0 ? 'nonante' : u === 1 ? 'nonante et un' : `nonante-${low[u - 1]}`]
  }
  return n < 100 ? small(n) : n === 100 ? ['cent'] : small(n - 100).map((rest) => `cent ${rest}`)
}

const ITALIAN: Numbers = (n) => {
  const low = 'uno|due|tre|quattro|cinque|sei|sette|otto|nove|dieci|undici|dodici|tredici|quattordici|quindici|sedici|diciassette|diciotto|diciannove'.split('|')
  const small = (m: number): string => {
    if (m < 20) return low[m - 1]!
    const tens = ['venti', 'trenta', 'quaranta', 'cinquanta', 'sessanta', 'settanta', 'ottanta', 'novanta'][Math.floor(m / 10) - 2]!
    const u = m % 10
    // "ventuno", "ventotto": the tens lose their last vowel before one and eight.
    return u === 0 ? tens : `${u === 1 || u === 8 ? tens.slice(0, -1) : tens}${low[u - 1]}`
  }
  return n < 100 ? [small(n)] : n === 100 ? ['cento'] : [`cento${small(n - 100)}`, `cento ${small(n - 100)}`]
}

/** Numbers written in characters: 二十三, 이십삼. */
const inCharacters = (digits: string, ten: string, hundred: string): Numbers => {
  const small = (m: number): string => {
    const t = Math.floor(m / 10)
    const u = m % 10
    return `${t > 1 ? digits[t - 1] : ''}${t > 0 ? ten : ''}${u > 0 ? digits[u - 1] : ''}`
  }
  return (n) => {
    if (n < 100) return [small(n)]
    const rest = n - 100
    if (rest === 0) return [hundred, `${digits[0]}${hundred}`]
    // 一百一十九 in Chinese, 百十九 in Japanese; 一百零三 for the ones.
    const said = [small(rest), rest >= 10 && rest < 20 ? `${digits[0]}${small(rest)}` : '', rest < 10 ? `零${small(rest)}` : ''].filter(Boolean)
    return said.flatMap((tail) => [`${hundred}${tail}`, `${digits[0]}${hundred}${tail}`])
  }
}

/* ------------------------------------------------------------ languages */

interface Spoken {
  chapter: string[]
  verse: string[]
  /** Between the two ends of a range. */
  to: string[]
  and: string[]
  /** Words that may stand between the parts of a reference, and mean nothing in it: "en el", "del". */
  between: string[]
  /** The ways the number of a numbered book is said, by number. */
  ordinals: string[][]
  /** Words between that number and the book: "primera carta a los Corintios". */
  letters?: string[]
  /** Said before a book's name: "San Juan". */
  titles?: string[]
  numbers?: Numbers
  /** The word for chapter or verse may follow its number: "3장", "16 стих". */
  unitAfter?: boolean
  /** Written with no spaces between words. */
  unspaced?: boolean
  /** What asks for the verse, or chapter, either side of the one up. */
  nextVerse?: string[]
  previousVerse?: string[]
  /** The same, for the slide. */
  nextSlide?: string[]
  previousSlide?: string[]
}

const SPOKEN: Record<string, Spoken> = {
  es: {
    chapter: ['capítulo', 'capítulos', 'cap'],
    verse: ['versículo', 'versículos', 'verso', 'versos', 'vers', 'v'],
    to: ['al', 'a', 'hasta', 'hasta el'],
    and: ['y', 'e'],
    between: ['en', 'el', 'del', 'de', 'los', 'la', 'desde'],
    ordinals: [['1ra', '1a', '1era', '1º', '1ª', 'i', 'primera', 'primero', 'primer'], ['2da', '2a', '2º', '2ª', 'ii', 'segunda', 'segundo'], ['3ra', '3a', '3era', '3º', '3ª', 'iii', 'tercera', 'tercero', 'tercer']],
    letters: ['carta', 'epístola', 'libro', 'de', 'del', 'a', 'los', 'las', 'la', 'san', 'pablo', 'apóstol', 'universal'],
    titles: ['san'],
    numbers: counted({
      low: 'uno/un/primero|dos/segundo|tres/tercero|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieciséis|diecisiete|dieciocho|diecinueve|veinte|veintiuno/veintiún|veintidós|veintitrés|veinticuatro|veinticinco|veintiséis|veintisiete|veintiocho|veintinueve'.split('|'),
      tens: ['veinte', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'],
      join: (t, u) => `${t} y ${u}`,
      hundred: 'cien',
      over: (rest) => `ciento ${rest}`
    }),
    nextVerse: ['siguiente versículo', 'próximo versículo', 'versículo siguiente', 'siguiente verso', 'próximo verso'],
    previousVerse: ['versículo anterior', 'anterior versículo', 'verso anterior'],
    nextSlide: ['siguiente diapositiva', 'próxima diapositiva', 'diapositiva siguiente'],
    previousSlide: ['diapositiva anterior', 'anterior diapositiva']
  },
  pt: {
    chapter: ['capítulo', 'capítulos', 'cap'],
    verse: ['versículo', 'versículos', 'verso', 'versos', 'v'],
    to: ['ao', 'a', 'até', 'até o', 'até ao'],
    and: ['e'],
    between: ['no', 'na', 'o', 'do', 'de', 'dos', 'da', 'em', 'os'],
    ordinals: [['1º', '1ª', '1a', 'i', 'primeira', 'primeiro'], ['2º', '2ª', '2a', 'ii', 'segunda', 'segundo'], ['3º', '3ª', '3a', 'iii', 'terceira', 'terceiro']],
    letters: ['carta', 'epístola', 'livro', 'de', 'do', 'da', 'dos', 'aos', 'a', 'são', 'paulo', 'apóstolo'],
    titles: ['são'],
    numbers: counted({
      low: 'um/primeiro|dois/segundo|três/terceiro|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze/catorze|quinze|dezesseis/dezasseis|dezessete/dezassete|dezoito|dezenove/dezanove'.split('|'),
      tens: ['vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'],
      join: (t, u) => `${t} e ${u}`,
      hundred: 'cem',
      over: (rest) => `cento e ${rest}`
    }),
    nextVerse: ['próximo versículo', 'versículo seguinte', 'próximo verso'],
    previousVerse: ['versículo anterior', 'verso anterior'],
    nextSlide: ['próximo slide', 'próxima slide', 'slide seguinte'],
    previousSlide: ['slide anterior']
  },
  fr: {
    chapter: ['chapitre', 'chapitres', 'chap'],
    verse: ['verset', 'versets', 'v'],
    to: ['à', 'au', "jusqu'à", "jusqu'au"],
    and: ['et'],
    between: ['au', 'le', 'les', 'du', 'de', 'des', 'dans', 'aux'],
    ordinals: [['1er', '1ère', '1re', 'i', 'premier', 'première'], ['2e', '2ème', '2nd', '2nde', 'ii', 'deuxième', 'second', 'seconde'], ['3e', '3ème', 'iii', 'troisième']],
    letters: ['lettre', 'épître', 'livre', 'de', 'des', 'du', 'aux', 'à', 'la', 'les', 'saint', 'paul'],
    titles: ['saint', 'st'],
    numbers: FRENCH,
    nextVerse: ['verset suivant', 'prochain verset'],
    previousVerse: ['verset précédent'],
    nextSlide: ['diapositive suivante', 'diapo suivante', 'prochaine diapositive'],
    previousSlide: ['diapositive précédente', 'diapo précédente']
  },
  de: {
    chapter: ['kapitel', 'kap'],
    verse: ['vers', 'verse', 'versen', 'v'],
    to: ['bis', 'bis zu', 'bis zum'],
    and: ['und'],
    between: ['im', 'in', 'der', 'die', 'den', 'dem', 'das', 'ab', 'von', 'vom', 'aus', 'des'],
    ordinals: [['1', 'i', 'erste', 'erster', 'erstes', 'ersten'], ['2', 'ii', 'zweite', 'zweiter', 'zweites', 'zweiten'], ['3', 'iii', 'dritte', 'dritter', 'drittes', 'dritten'], ['4', 'vierte', 'viertes', 'vierten'], ['5', 'fünfte', 'fünftes', 'fünften']],
    letters: ['brief', 'buch', 'des', 'der', 'an', 'die', 'den', 'paulus'],
    numbers: counted({
      low: 'eins/ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|dreizehn|vierzehn|fünfzehn|sechzehn|siebzehn|achtzehn|neunzehn'.split('|'),
      tens: ['zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig'],
      join: (t, u) => `${u}und${t}`,
      hundred: 'hundert/einhundert',
      over: (rest) => `hundert${rest}`
    }),
    unitAfter: true,
    nextVerse: ['nächster vers', 'nächsten vers', 'nächste vers'],
    previousVerse: ['vorheriger vers', 'vorherigen vers', 'voriger vers', 'vorigen vers'],
    nextSlide: ['nächste folie'],
    previousSlide: ['vorherige folie', 'vorige folie']
  },
  it: {
    chapter: ['capitolo', 'capitoli', 'cap'],
    verse: ['versetto', 'versetti', 'verso', 'versi', 'v'],
    to: ['al', 'a', 'fino al', 'fino a'],
    and: ['e'],
    between: ['al', 'il', 'dal', 'del', 'dei', 'di', 'nel', 'i', 'della'],
    ordinals: [['1ª', '1º', '1a', 'i', 'prima', 'primo'], ['2ª', '2º', '2a', 'ii', 'seconda', 'secondo'], ['3ª', '3º', '3a', 'iii', 'terza', 'terzo']],
    letters: ['lettera', 'epistola', 'libro', 'di', 'dei', 'del', 'delle', 'ai', 'a', 'san', 'paolo'],
    titles: ['san'],
    numbers: ITALIAN,
    nextVerse: ['prossimo versetto', 'versetto successivo', 'versetto seguente'],
    previousVerse: ['versetto precedente'],
    nextSlide: ['prossima diapositiva', 'diapositiva successiva', 'prossima slide'],
    previousSlide: ['diapositiva precedente', 'slide precedente']
  },
  nl: {
    chapter: ['hoofdstuk', 'hoofdstukken', 'hfst'],
    verse: ['vers', 'verzen', 'v'],
    to: ['tot', 'tot en met', 't/m', 'tot aan'],
    and: ['en'],
    between: ['in', 'het', 'de', 'van', 'vanaf', 'uit', 'der'],
    ordinals: [['1e', '1ste', 'i', 'eerste'], ['2e', '2de', 'ii', 'tweede'], ['3e', '3de', 'iii', 'derde']],
    letters: ['brief', 'boek', 'van', 'aan', 'de', 'het', 'paulus'],
    numbers: counted({
      low: 'een|twee|drie|vier|vijf|zes|zeven|acht|negen|tien|elf|twaalf|dertien|veertien|vijftien|zestien|zeventien|achttien|negentien'.split('|'),
      tens: ['twintig', 'dertig', 'veertig', 'vijftig', 'zestig', 'zeventig', 'tachtig', 'negentig'],
      join: (t, u) => `${u}en${t}`,
      hundred: 'honderd',
      over: (rest) => `honderd${rest}`
    }),
    nextVerse: ['volgende vers', 'volgend vers'],
    previousVerse: ['vorige vers', 'vorig vers'],
    nextSlide: ['volgende dia', 'volgende slide'],
    previousSlide: ['vorige dia', 'vorige slide']
  },
  id: {
    chapter: ['pasal', 'fasal'],
    verse: ['ayat', 'ayat-ayat'],
    to: ['sampai', 'sampai dengan', 'hingga', 's/d'],
    and: ['dan'],
    between: ['di', 'dalam', 'dari', 'pada', 'yang', 'ke', 'mulai', 'kitab', 'injil', 'surat'],
    ordinals: [['satu', 'pertama', 'i'], ['dua', 'kedua', 'ii'], ['tiga', 'ketiga', 'iii']],
    numbers: counted({
      low: 'satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|dua belas|tiga belas|empat belas|lima belas|enam belas|tujuh belas|delapan belas|sembilan belas'.split('|'),
      tens: ['dua puluh', 'tiga puluh', 'empat puluh', 'lima puluh', 'enam puluh', 'tujuh puluh', 'delapan puluh', 'sembilan puluh'],
      join: (t, u) => `${t} ${u}`,
      hundred: 'seratus',
      over: (rest) => `seratus ${rest}`
    }),
    nextVerse: ['ayat berikutnya', 'ayat selanjutnya'],
    previousVerse: ['ayat sebelumnya'],
    nextSlide: ['slide berikutnya', 'slide selanjutnya'],
    previousSlide: ['slide sebelumnya']
  },
  ro: {
    chapter: ['capitolul', 'capitolele', 'capitol', 'cap'],
    verse: ['versetul', 'versetele', 'verset', 'versete', 'v'],
    to: ['la', 'până la', 'până'],
    and: ['și'],
    between: ['de', 'la', 'din', 'în', 'lui'],
    ordinals: [['i', 'întâi', 'prima'], ['ii', 'a doua'], ['iii', 'a treia']],
    letters: ['epistola', 'scrisoarea', 'către', 'a', 'lui'],
    nextVerse: ['versetul următor', 'următorul verset'],
    previousVerse: ['versetul anterior', 'versetul precedent'],
    nextSlide: ['diapozitivul următor', 'următorul diapozitiv', 'următorul slide'],
    previousSlide: ['diapozitivul anterior', 'slide-ul anterior']
  },
  pl: {
    chapter: ['rozdział', 'rozdziale', 'rozdziału', 'rozdz'],
    verse: ['werset', 'wersety', 'wersecie', 'wiersz', 'wersetu', 'w'],
    to: ['do'],
    and: ['i'],
    between: ['w', 'od'],
    ordinals: [['i', 'pierwszy', 'pierwsza', 'pierwszego'], ['ii', 'drugi', 'druga', 'drugiego'], ['iii', 'trzeci', 'trzecia', 'trzeciego'], ['iv', 'czwarta'], ['v', 'piąta']],
    letters: ['list', 'listu', 'księga', 'do', 'św', 'świętego'],
    unitAfter: true,
    nextVerse: ['następny werset', 'kolejny werset'],
    previousVerse: ['poprzedni werset'],
    nextSlide: ['następny slajd', 'kolejny slajd'],
    previousSlide: ['poprzedni slajd']
  },
  ru: {
    chapter: ['глава', 'главы', 'главе', 'главу', 'гл'],
    verse: ['стих', 'стихи', 'стиха', 'стихе', 'стихов', 'ст'],
    to: ['по', 'до'],
    and: ['и'],
    between: ['в', 'с', 'со', 'из'],
    ordinals: [['1-е', '1-я', 'первое', 'первая', 'первого'], ['2-е', '2-я', 'второе', 'вторая', 'второго'], ['3-е', '3-я', 'третье', 'третья', 'третьего'], ['4-я', 'четвертая', 'четвертой']],
    letters: ['послание', 'послания', 'книга', 'к', 'апостола', 'павла', 'святого'],
    unitAfter: true,
    nextVerse: ['следующий стих'],
    previousVerse: ['предыдущий стих'],
    nextSlide: ['следующий слайд'],
    previousSlide: ['предыдущий слайд']
  },
  vi: {
    chapter: ['chương', 'đoạn'],
    verse: ['câu'],
    to: ['đến', 'tới'],
    and: ['và'],
    between: ['ở', 'từ', 'của'],
    ordinals: [['i', 'nhất'], ['ii', 'nhì'], ['iii', 'ba']],
    nextVerse: ['câu tiếp theo', 'câu kế tiếp'],
    previousVerse: ['câu trước'],
    nextSlide: ['slide tiếp theo', 'trang tiếp theo'],
    previousSlide: ['slide trước', 'trang trước']
  },
  tl: {
    chapter: ['kabanata', 'kapitulo'],
    verse: ['talata', 'bersikulo', 'berso'],
    to: ['hanggang'],
    and: ['at'],
    between: ['sa', 'ng', 'mula'],
    ordinals: [['unang', 'una', 'i'], ['ikalawang', 'ikalawa', 'ii'], ['ikatlong', 'ikatlo', 'iii']],
    nextVerse: ['susunod na talata'],
    previousVerse: ['nakaraang talata'],
    nextSlide: ['susunod na slide'],
    previousSlide: ['nakaraang slide']
  },
  sw: {
    chapter: ['sura', 'mlango'],
    verse: ['mstari', 'mistari', 'aya'],
    to: ['hadi', 'mpaka'],
    and: ['na'],
    between: ['ya', 'wa', 'katika', 'kuanzia', 'kutoka'],
    ordinals: [['kwanza', 'wa kwanza', 'i'], ['pili', 'wa pili', 'ii'], ['tatu', 'wa tatu', 'iii']],
    nextVerse: ['mstari unaofuata'],
    previousVerse: ['mstari uliopita'],
    nextSlide: ['slaidi inayofuata'],
    previousSlide: ['slaidi iliyopita']
  },
  ko: {
    chapter: ['장', '편'],
    verse: ['절'],
    to: ['부터', '에서', '~'],
    and: ['과', '와'],
    between: ['제', '의', '말씀', '까지', '을', '를', '은', '는'],
    ordinals: [],
    numbers: inCharacters('일이삼사오육칠팔구', '십', '백'),
    unitAfter: true,
    unspaced: true,
    nextVerse: ['다음 절', '다음 구절'],
    previousVerse: ['이전 절', '이전 구절'],
    nextSlide: ['다음 슬라이드'],
    previousSlide: ['이전 슬라이드']
  },
  zh: {
    chapter: ['章', '篇'],
    verse: ['节', '節'],
    to: ['到', '至', '~'],
    and: ['和'],
    between: ['第', '的', '，', '从', '從'],
    ordinals: [],
    numbers: inCharacters('一二三四五六七八九', '十', '百'),
    unitAfter: true,
    unspaced: true,
    nextVerse: ['下一节', '下一節'],
    previousVerse: ['上一节', '上一節'],
    nextSlide: ['下一张幻灯片', '下一張投影片', '下一页', '下一頁'],
    previousSlide: ['上一张幻灯片', '上一張投影片', '上一页', '上一頁']
  },
  ja: {
    chapter: ['章', '篇', '編'],
    verse: ['節'],
    to: ['から', '〜', '~'],
    and: ['と'],
    between: ['第', 'の', '、', 'まで'],
    ordinals: [],
    numbers: inCharacters('一二三四五六七八九', '十', '百'),
    unitAfter: true,
    unspaced: true,
    nextVerse: ['次の節'],
    previousVerse: ['前の節'],
    nextSlide: ['次のスライド'],
    previousSlide: ['前のスライド']
  }
}

/* ------------------------------------------------------------- matching */

const PLAIN: Record<string, string> = { đ: 'd', ł: 'l', ё: 'е', ø: 'o', '’': "'", '：': ':', '～': '~', '–': '-', '—': '-', 'º': 'º', 'ª': 'ª' }

/** Lower case with the accents off, a character for a character, so a place in one is the same place in the other. */
const plain = (text: string): string => {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const raw = text[i]!
    if (raw < '\u0080') {
      out += raw.toLowerCase()
      continue
    }
    const low = raw.toLowerCase()
    const one = low.length === 1 ? low : raw
    const mapped = PLAIN[one]
    if (mapped !== undefined) out += mapped
    // Latin letters only: a Korean syllable taken apart is several characters.
    else if (one < '\u0250' || (one >= '\u1e00' && one <= '\u1eff')) out += one.normalize('NFD')[0]!
    else out += one
  }
  return out
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/** Words of a list as one alternation, longest first; a space or hyphen in one is either, or both. */
const anyOf = (words: readonly string[]): string =>
  [...new Set(words.map(plain))]
    .sort((a, b) => b.length - a.length)
    .map((w) => escapeRe(w).replace(/[ -]+/g, '[\\s-]+'))
    .join('|')

interface Matcher {
  book: RegExp
  books: Map<string, number>
  chapter: RegExp
  verse: RegExp
  number: RegExp
  numbers: Map<string, number>
  to: RegExp
  and: RegExp
  between: RegExp
  unitAfter: boolean
  unspaced: boolean
  /** Where a reference might begin: a book, or the words for chapter and verse, or a number before them. */
  start: RegExp
  asks: Array<[RegExp, string]>
}

const NEVER = /(?!)/y
const key = (text: string): string => plain(text).replace(/[\s.-]+/g, ' ').trim()

const buildMatcher = (language: string): Matcher | null => {
  const base = language === 'zh-hant' ? 'zh' : language
  const words = SPOKEN[base]
  if (!words) return null
  const lists = base === 'zh' ? [namesIn('zh'), namesIn('zh-hant')] : [namesIn(language)]
  const front = words.unspaced ? '' : '(?<![\\p{L}\\p{N}])'
  const back = words.unspaced ? '' : '(?![\\p{L}\\p{N}])'

  const books = new Map<string, number>()
  const patterns: Array<{ source: string; length: number }> = []
  for (const names of lists) {
    names.forEach((forms, i) => {
      for (const form of forms) {
        const numbered = /^([1-5])\.?\s+(.+)$/.exec(form)
        if (!numbered) {
          books.set(key(form), i + 1)
          const titled = words.titles?.length ? `(?:(?:${anyOf(words.titles)})\\.?\\s+)?` : ''
          patterns.push({ source: `${titled}(?<b${patterns.length}_${i + 1}>${anyOf([form])})`, length: form.length })
          continue
        }
        const n = Number(numbered[1])
        const said = anyOf([numbered[1]!, ...(words.ordinals[n - 1] ?? [])])
        const letters = words.letters?.length ? `(?:(?:${anyOf(words.letters)})\\.?\\s+){0,6}` : ''
        // A numbered book is always the longer reading: "1 Juan" is never "Juan" with a 1 before it.
        patterns.push({ source: `(?:${said})\\.?[\\s-]*${letters}(?<b${patterns.length}_${i + 1}>${anyOf([numbered[2]!])})`, length: 100 + form.length })
      }
    })
  }
  const book = patterns.sort((a, b) => b.length - a.length).map((p) => p.source).join('|')

  const numbers = new Map<string, number>()
  if (words.numbers) {
    for (let n = HIGHEST; n >= 1; n--) for (const said of words.numbers(n)) numbers.set(key(said), n)
  }
  const wordsForNumbers = numbers.size ? `|(?:${anyOf([...numbers.keys()])})${back}` : ''
  const number = `(?:\\d{1,3}(?!\\d)${wordsForNumbers})`
  const unit = (list: string[]): string => `(?:${anyOf(list)})${back}\\.?`
  const chapter = unit(words.chapter)
  const verse = unit(words.verse)
  const u = (source: string, flags = 'yu'): RegExp => new RegExp(source, flags)
  const leading = words.unspaced ? `${number}\\s*(?:${chapter}|${verse})` : words.unitAfter ? `${number}\\.?\\s*(?:${chapter}|${verse})|${chapter}|${verse}` : `${chapter}|${verse}`
  return {
    book: u(`(?:${book})${back}`),
    books,
    chapter: u(chapter),
    verse: u(verse),
    number: u(number),
    numbers,
    to: u(`(?:(?:${anyOf(words.to)})${back}|-)`),
    and: u(`(?:${anyOf(words.and)})${back}`),
    between: words.between.length ? u(`(?:${anyOf(words.between)})${back}`) : NEVER,
    unitAfter: words.unitAfter === true,
    unspaced: words.unspaced === true,
    start: u(`${front}(?:(?:${book})${back}|${leading})`, 'gu'),
    asks: [
      [u(`${front}(?:${anyOf(words.nextVerse ?? [])})${back}`, 'gu'), 'next verse'],
      [u(`${front}(?:${anyOf(words.previousVerse ?? [])})${back}`, 'gu'), 'previous verse'],
      [u(`${front}(?:${anyOf(words.nextSlide ?? [])})${back}`, 'gu'), 'next slide'],
      [u(`${front}(?:${anyOf(words.previousSlide ?? [])})${back}`, 'gu'), 'previous slide']
    ]
  }
}

const matchers = new Map<string, Matcher | null>()
const matcherFor = (language: string): Matcher | null => {
  if (!matchers.has(language)) matchers.set(language, buildMatcher(language))
  return matchers.get(language) ?? null
}

const at = (re: RegExp, s: string, pos: number): number => {
  re.lastIndex = pos
  return re.exec(s) ? re.lastIndex : -1
}

const bookAt = (m: Matcher, s: string, pos: number): { index: number; end: number } | null => {
  m.book.lastIndex = pos
  const hit = m.book.exec(s)
  if (!hit) return null
  const group = Object.entries(hit.groups ?? {}).find(([, v]) => v !== undefined)
  return group ? { index: Number(group[0].split('_')[1]), end: m.book.lastIndex } : null
}

const numberAt = (m: Matcher, s: string, pos: number): { value: number; end: number; word: boolean } | null => {
  m.number.lastIndex = pos
  const hit = m.number.exec(s)
  if (!hit) return null
  const word = !/^\d/.test(hit[0])
  const value = word ? m.numbers.get(key(hit[0])) : Number(hit[0])
  return value === undefined ? null : { value, end: m.number.lastIndex, word }
}

const GAP = /[\s,.:;，。、：]*/y

type Part = 'chapter' | 'verse'

/**
 * One reference from `from`, in English; null when there is none there. `book`
 * is the one it opened with, if it did.
 */
const readReference = (m: Matcher, s: string, from: number, book: { index: number; end: number } | null): { text: string; end: number } | null => {
  let i = book ? book.end : from
  let out = book ? BOOKS[book.index - 1]!.name : ''
  let end = -1
  let good = ''
  let pending: Part | null = null
  let seen = 0
  let wordAlone = false
  let chapter = 0
  let verse = 0
  let link = ''
  const keep = (): void => {
    good = out
    end = i
  }
  for (;;) {
    const gapEnd = at(GAP, s, i)
    const gap = s.slice(i, gapEnd)
    // "3:16", "3,16" and "3, 16" are all chapter and verse, as each language writes them.
    const between = seen === 0 ? (/[,.]/.test(gap) && gap.trim() ? `${gap.trim()[0]} ` : ' ') : gap
    let pos = gapEnd

    // Never the number of the next book's name: "Juan 3:16, 1 Juan 4:8". But "capítulo 3 de Juan" is a chapter of John.
    if (seen > 0 && !pending && bookAt(m, s, pos)) break

    const chapterWord = at(m.chapter, s, pos)
    const verseWord = chapterWord >= 0 ? -1 : at(m.verse, s, pos)
    if (!pending && (chapterWord >= 0 || verseWord >= 0) && !m.unspaced) {
      pending = chapterWord >= 0 ? 'chapter' : 'verse'
      i = chapterWord >= 0 ? chapterWord : verseWord
      out += `${out ? (/[,.]/.test(gap) ? `${gap.trim()[0]} ` : ' ') : ''}${link ? `${link} ` : ''}${pending}`
      link = ''
      // The word with nothing after it yet, which the next words may finish.
      if (book) keep()
      continue
    }

    const number = numberAt(m, s, pos)
    if (number) {
      let part = pending
      let after = number.end
      if (!part && m.unitAfter) {
        const gapUnit = at(/\.?\s*/y, s, number.end)
        const c = at(m.chapter, s, gapUnit)
        const v = c >= 0 ? -1 : at(m.verse, s, gapUnit)
        if (c >= 0) [part, after] = ['chapter', c]
        // "Psalm 23 Vers 4": the word belongs to the number after it.
        else if (v >= 0 && (m.unspaced || seen > 0 || !book)) [part, after] = ['verse', v]
      }
      if (link) {
        out += link === 'and' ? ` and ${part && !pending ? `${part} ` : ''}` : pending ? ' ' : part === 'chapter' ? ' to chapter ' : ' to '
      } else if (pending) out += ' '
      else if (part) out += `${out ? (/,/.test(gap) ? ', ' : ' ') : ''}${part} `
      else if (seen === 0) out += out ? between : ''
      else if (chapter && !verse) out += /[,.:：，]/.test(gap) ? ':' : ' '
      else if (gap === '.' || /^,\s*$/.test(gap) || /^，$/.test(gap)) out += ','
      // A number after the verse with only a space, or a sentence's end, before it is not part of the reference.
      else break
      out += String(number.value)
      if (part === 'verse' || (!part && chapter && !verse)) verse = verse || number.value
      else if (!link) chapter = number.value
      wordAlone = seen === 0 && number.word && !part
      if (seen > 0) wordAlone = false
      seen += 1
      pending = null
      link = ''
      i = after
      keep()
      continue
    }
    if (pending && !m.unspaced) {
      const skip = at(m.between, s, pos)
      if (skip < 0) break
      i = skip
      continue
    }

    if (seen > 0 && !link) {
      const to = at(m.to, s, pos)
      const and = to >= 0 ? -1 : at(m.and, s, pos)
      if (to >= 0 || and >= 0) {
        link = to >= 0 ? 'to' : 'and'
        i = to >= 0 ? to : and
        continue
      }
    }
    const skip = at(m.between, s, pos)
    if (skip < 0) break
    i = skip
  }
  if (end < 0 || (seen === 0 && !book)) return null

  // "versículo 16 del capítulo 3 de Juan", "capítulo 3 de Juan": the book said last goes first.
  if (!book) {
    let pos = at(/\s*/y, s, end)
    for (let words = 0; words < 5; words++) {
      const named = bookAt(m, s, pos)
      if (named) {
        const next = at(GAP, s, named.end)
        if (chapter && !numberAt(m, s, next) && at(m.chapter, s, next) < 0) {
          const name = BOOKS[named.index - 1]!.name
          return { text: `${name} chapter ${chapter}${verse ? ` verse ${/verse (\d+(?: to \d+)?)/.exec(good)?.[1] ?? verse}` : ''}`, end: named.end }
        }
        break
      }
      const word = /[\p{L}]+\s+/uy
      word.lastIndex = pos
      if (at(m.between, s, pos) < 0 && !/^(?:libro|evangelio|livro|evangelho|livre|evangile|vangelo|epistola|carta)\s/.test(s.slice(pos))) break
      if (!word.exec(s)) break
      pos = word.lastIndex
    }
  }
  // "Juan dos veces": a number in words after a name, with nothing more, is not a chapter.
  return wordAlone ? null : { text: good, end }
}

/* --------------------------------------------- what English would misread */

/** An invisible join, put in a short word that is an English book's abbreviation, so it is not read as one. */
const JOIN = '\u2060'
const SHORT_ALIASES = aliasKeys().filter((a) => /^[a-z]{2,4}$/.test(a))
const MISREAD = new RegExp(`(?<![\\p{L}\\p{N}])(${SHORT_ALIASES.join('|')})(?=\\.?[\\s,]+(?:\\d|one\\b|six\\b|chapter\\b|verse\\b))`, 'giu')

/** The words between the references: "le 3 mars" is not Leviticus 3. */
const guarded = (text: string): string => text.replace(MISREAD, (word: string) => `${word[0]}${JOIN}${word.slice(1)}`)

/** Text the invisible joins are taken back out of, to be shown. */
export const withoutJoins = (text: string): string => (text.includes(JOIN) ? text.split(JOIN).join('') : text)

/**
 * `text` in `language` with its references in English. Unchanged for English,
 * and for a language with no names here.
 */
export const referencesInEnglish = (text: string, language: string | undefined): string => {
  const named = namedLanguage(language)
  const m = named && text ? matcherFor(named) : null
  if (!m) return text
  const s = plain(text)
  let out = ''
  let last = 0
  m.start.lastIndex = 0
  for (;;) {
    const hit = m.start.exec(s)
    if (!hit) break
    const book = bookAt(m, s, hit.index)
    const read = readReference(m, s, hit.index, book)
    if (!read) {
      m.start.lastIndex = hit.index + 1
      continue
    }
    const before = guarded(text.slice(last, hit.index))
    out += before
    if (m.unspaced && before && !/\s$/.test(before)) out += ' '
    out += read.text
    if (m.unspaced && read.end < text.length && !/^[\s.,;:!?]/.test(text.slice(read.end))) out += ' '
    last = read.end
    m.start.lastIndex = read.end
  }
  out += guarded(text.slice(last))
  for (const [ask, english] of m.asks) {
    const seen = plain(out)
    let turned = ''
    let from = 0
    for (const hit of seen.matchAll(ask)) {
      turned += out.slice(from, hit.index) + english
      from = hit.index + hit[0].length
    }
    out = turned + out.slice(from)
  }
  return out
}

/** A typed reference put into English from whichever language it is in, tried one at a time; null when it is in none. */
export const typedInEnglish = (text: string, reads: (english: string) => boolean): string | null => {
  for (const language of NAMED_LANGUAGES) {
    const english = referencesInEnglish(text.trim(), language)
    if (english !== text.trim() && reads(english)) return english
  }
  return null
}

/** A book by its name in any language, as a Bible's file gives it: its place in the canon, or 0. */
export const bookInAnyLanguage = (name: string): { index: number; language: string } | null => {
  const wanted = key(name)
  if (!wanted) return null
  for (const language of NAMED_LANGUAGES) {
    const index = namesIn(language).findIndex((forms) => forms.some((form) => key(form) === wanted))
    if (index >= 0) return { index: index + 1, language }
  }
  return null
}

/* ----------------------------------------------------- the service's own */

let heard: string | undefined
/** The language the service is preached in (Settings → Transcription): its references, and its common words. */
export const setHeardLanguage = (language: string | undefined): void => {
  if (language === heard) return
  heard = language
  const named = namedLanguage(language)
  const numbers = named ? SPOKEN[named]?.numbers : undefined
  setServiceWords(named, numbers ? Array.from({ length: 100 }, (_, i) => numbers(i + 1)).flat() : [])
}
/** `text` heard in the service, or written on its slides, with its references in English. */
export const heardInEnglish = (text: string): string => referencesInEnglish(text, heard)
